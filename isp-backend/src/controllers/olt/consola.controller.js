// src/controllers/olt/consola.controller.js
// Panel Monitoreo OLT: consola SSH (solo SUPERADMIN), MACs de una ONU y búsqueda por MAC.

const prisma          = require('../../utils/prisma');
const { decrypt }     = require('./encryption');
const { runComandos } = require('./ssh.service');
const OC              = require('./olt.compartidas');
const { sedesVisibles, puedeVer } = require('../../utils/sectores');
const G               = require('./onu-gestion.logica');
const L               = require('./consola.logica');
const { esC600Plus }  = require('./zte.commands');

const TIMEOUT_CONSOLA_MS = 60 * 1000;  // inactividad
const TIMEOUT_MACS_MS    = 30 * 1000;
const CONCURRENCIA_BUSQUEDA = 3;

const sesionesActivas = new Set(); // oltId canónica: una sesión SSH de consola/MACs a la vez por OLT

const cargarOlt = async (req, res) => {
  const { rol, sedeId } = req.usuario;
  const olt = await prisma.olt.findUnique({ where: { id: req.params.id }, include: { modelo: true, sede: { select: { id: true, nombre: true } } } });
  if (!olt || (rol === 'ADMIN' && olt.sedeId !== sedeId) || !puedeVer(await sedesVisibles(req), olt.sedeId)) { res.status(404).json({ error: 'OLT no encontrada' }); return null; }
  return OC.canonicaDe(olt);
};

const ejecutar = (olt, comandos, timeoutMs) => runComandos({ ...olt, password: decrypt(olt.passwordHash) }, comandos, timeoutMs);

const sinEspacios = (s) => String(s || '').replace(/\s+/g, '').toLowerCase();

// ── POST /api/olt/:id/consola  { comandos, confirmado? } (solo SUPERADMIN) ──
const ejecutarConsola = async (req, res, next) => {
  let clave = null;
  const t0 = Date.now();
  let olt = null, lineas = [], peligrosos = [];
  const confirmado = req.body?.confirmado === true;
  const auditar = (ok, error) => prisma.logActividad.create({
    data: {
      usuarioId: req.usuario.id, accion: 'OLT_CONSOLA', tabla: 'olts', registroId: olt?.id || req.params.id,
      detalles: {
        oltId: olt?.id || req.params.id, oltNombre: olt?.nombre || null, comandos: lineas, peligrosos, confirmado, ok,
        ...(error ? { error } : {}), duracionMs: Date.now() - t0, usuario: req.usuario.email || req.usuario.id,
      },
      ip: req.ip,
    },
  }).catch((e) => console.error('[olt-consola] no se pudo registrar la auditoría:', e.message));

  try {
    const r = L.dividirComandos(req.body?.comandos);
    if (r.error) return res.status(400).json({ error: r.error });
    lineas = r.lineas;
    peligrosos = L.comandosPeligrosos(lineas);
    if (peligrosos.length && !confirmado) return res.status(409).json({ codigo: 'confirmar', error: 'Hay comandos que pueden cambiar la OLT. Confirma para ejecutarlos.', peligrosos });

    olt = await cargarOlt(req, res); if (!olt) return;
    if (!olt.activo) return res.status(404).json({ error: 'OLT no encontrada o inactiva' });

    if (sesionesActivas.has(olt.id)) return res.status(409).json({ codigo: 'en_curso', error: 'Ya hay una consulta en curso en esta OLT. Espera unos segundos.' });
    clave = olt.id;
    sesionesActivas.add(clave);

    let salida;
    try {
      salida = await ejecutar(olt, lineas, TIMEOUT_CONSOLA_MS);
    } catch (err) {
      console.error(`[olt-consola] ${olt.nombre} — ${err.code || ''} ${err.message}`);
      const msg = G.mensajeErrorConexion(err);
      await auditar(false, msg);
      return res.status(502).json({ error: msg, codigo: 'ssh_error' });
    }
    await auditar(true);
    res.json({ ok: true, salida: L.limpiarSalida(salida), duracionMs: Date.now() - t0, olt: { id: olt.id, nombre: olt.nombre } });
  } catch (err) {
    await auditar(false, err.message);
    next(err);
  } finally { if (clave) sesionesActivas.delete(clave); }
};

// ── GET /api/olt/:id/onus/:slot/:puerto/:onuId/macs ──
const macsOnu = async (req, res, next) => {
  let clave = null;
  try {
    const slot = Number(req.params.slot), pon = Number(req.params.puerto), onuId = Number(req.params.onuId);
    if (![slot, pon, onuId].every(n => Number.isInteger(n) && n >= 0 && n <= 255))
      return res.status(400).json({ error: 'Slot, puerto o ID de ONU no válido' });

    const olt = await cargarOlt(req, res); if (!olt) return;
    if (!olt.activo) return res.status(404).json({ error: 'OLT no encontrada o inactiva' });

    const puerto = `1/${slot}/${pon}`;
    const fila = await prisma.onuEstadoActual.findUnique({ where: { oltId_puerto_onuId: { oltId: olt.id, puerto, onuId } } });
    if (!fila) return res.status(404).json({ error: 'No se encontró esa ONU en la OLT. Prueba sincronizar primero.' });

    // MAC registrada en la instalación (ConfigOnu más reciente con el mismo número de serie)
    let registrada = null;
    const serie = sinEspacios(fila.serie);
    if (serie) {
      const cands = await prisma.configOnu.findMany({
        where: { serialNumber: { equals: fila.serie.trim(), mode: 'insensitive' }, mac: { not: null } },
        select: { mac: true, serialNumber: true, updatedAt: true }, orderBy: { updatedAt: 'desc' }, take: 20,
      });
      const c = cands.find(x => sinEspacios(x.serialNumber) === serie && L.normalizarMac(x.mac));
      if (c) registrada = L.macLegible(L.normalizarMac(c.mac));
    }

    if (sesionesActivas.has(olt.id)) return res.status(409).json({ error: 'Ya hay una consulta en curso en esta OLT. Espera unos segundos.', codigo: 'en_curso' });
    clave = olt.id;
    sesionesActivas.add(clave);

    const params = { slot, pon, onuId, modeloOlt: olt.modelo?.nombre };
    let crudoClientes;
    try {
      crudoClientes = await ejecutar(olt, L.buildComandoMacsOnu(params), TIMEOUT_MACS_MS);
    } catch (err) {
      console.error(`[olt-macs] ${olt.nombre} ${puerto}:${onuId} — ${err.code || ''} ${err.message}`);
      return res.status(502).json({ error: G.mensajeErrorConexion(err), codigo: 'ssh_error' });
    }
    // Segundo comando (MAC propia de la ONU): si falla no tumba la respuesta
    let crudoOnu = '', macOlt = null;
    try {
      crudoOnu = await ejecutar(olt, L.buildComandoMacOnuPropia(params), TIMEOUT_MACS_MS);
      const m = L.extraerMacs(L.limpiarSalida(crudoOnu))[0];
      macOlt = m ? L.macLegible(m.mac) : null;
    } catch (err) {
      console.error(`[olt-macs] ${olt.nombre} ${puerto}:${onuId} (MAC propia) — ${err.code || ''} ${err.message}`);
      crudoOnu = `No se pudo leer: ${G.mensajeErrorConexion(err)}`;
    }

    let limpioClientes = L.limpiarSalida(crudoClientes);
    let listaMacs = L.extraerMacs(limpioClientes);
    // C600+: si 'show mac interface' no trae MACs (o da error), se lee la tabla completa y se filtra por esta ONU
    if (esC600Plus(params.modeloOlt) && listaMacs.length === 0) {
      try {
        const tabla = L.limpiarSalida(await ejecutar(olt, [L.CMD_BUSCAR_MAC], TIMEOUT_MACS_MS));
        const lineas = L.filtrarLineasDeOnu(tabla, params);
        listaMacs = L.filtrarMacsDeOnu(tabla, params);
        const cabecera = tabla.split('\n').filter(l => /^\s*Mac address\b/i.test(l) || /^-{10,}\s*$/.test(l.trim()));
        limpioClientes = [...cabecera, ...lineas].join('\n');
      } catch (err) {
        console.error(`[olt-macs] ${olt.nombre} ${puerto}:${onuId} (tabla completa) — ${err.code || ''} ${err.message}`);
      }
    }
    const macsClientes = listaMacs.map(m => ({ mac: m.mac, macLegible: L.macLegible(m.mac), vlan: m.vlan }));
    res.json({
      macOnu: { registrada, olt: macOlt },
      macsClientes,
      salidaCruda: { clientes: limpioClientes, onu: L.limpiarSalida(crudoOnu) },
    });
  } catch (err) { next(err); }
  finally { if (clave) sesionesActivas.delete(clave); }
};

// Completa nombre/serie/estado desde onu_estado_actual
const filaOnu = (oltId, oltNombre, fuente, fila, slot, pon, onuId) => ({
  fuente, oltId, oltNombre, puerto: fila?.puerto || `1/${slot}/${pon}`, onuId,
  nombre: fila?.nombre || null, serie: fila?.serie || null, estado: fila?.estado || null,
});

// ── GET /api/olt/buscar-mac?mac=...&vivo=1 ──
const buscarMac = async (req, res, next) => {
  try {
    const mac12 = L.normalizarMac(req.query.mac);
    if (!mac12) return res.status(400).json({ error: 'MAC no válida. Usa formatos como AA:BB:CC:DD:EE:FF, aabb.ccdd.eeff o aabbccddeeff.' });
    const vivo = req.query.vivo === '1' || req.query.vivo === 'true';

    // NOC con sectores asignados: solo OLTs (físicas) con alguna sede de sus sectores
    const visibles = await sedesVisibles(req);
    const olts = await prisma.olt.findMany({ where: { activo: true }, include: { modelo: true, sede: { select: { id: true, nombre: true } } } });
    let grupos = [...(await OC.gruposActivos(olts)).values()].filter(g => g.canonica);
    if (visibles) grupos = grupos.filter(g => g.sedes.some(s => visibles.includes(s.id)));
    const idsPermitidos = visibles ? new Set(grupos.flatMap(g => g.ids)) : null;

    const resultados = [], errores = [];
    const nombresOlt = new Map();
    const nombreDe = async (ids) => {
      const faltan = ids.filter(id => !nombresOlt.has(id));
      if (faltan.length) (await prisma.olt.findMany({ where: { id: { in: faltan } }, select: { id: true, nombre: true } })).forEach(o => nombresOlt.set(o.id, o.nombre));
    };

    // 1) Registros: ConfigOnu con esa MAC → onu_estado_actual por serie
    const configs = await prisma.configOnu.findMany({ where: { mac: { not: null }, serialNumber: { not: null } }, select: { mac: true, serialNumber: true } });
    const seriales = [...new Set(configs.filter(c => L.normalizarMac(c.mac) === mac12).map(c => sinEspacios(c.serialNumber)).filter(Boolean))];
    if (seriales.length) {
      const filas = (await prisma.onuEstadoActual.findMany({ where: { OR: seriales.map(s => ({ serie: { equals: s, mode: 'insensitive' } })) } }))
        .filter(f => !idsPermitidos || idsPermitidos.has(f.oltId));
      await nombreDe([...new Set(filas.map(f => f.oltId))]);
      for (const f of filas) {
        const [, slot, pon] = f.puerto.split('/');
        resultados.push(filaOnu(f.oltId, nombresOlt.get(f.oltId) || null, 'registrada', f, slot, pon, f.onuId));
      }
    }

    // 2) En vivo: tabla de MACs de cada OLT física (canónica)
    if (vivo) {
      const canonicas = grupos.map(g => g.canonica);
      let idx = 0;
      const trabajador = async () => {
        while (idx < canonicas.length) {
          const olt = canonicas[idx++];
          if (sesionesActivas.has(olt.id)) { errores.push({ oltNombre: olt.nombre, error: 'Hay otra consulta en curso en esta OLT' }); continue; }
          sesionesActivas.add(olt.id);
          try {
            const salida = L.limpiarSalida(await ejecutar(olt, L.buildComandoBuscarMac({ mac12, modeloOlt: olt.modelo?.nombre }), TIMEOUT_MACS_MS));
            const puertos = L.extraerPuertosOnu(salida);
            if (!puertos.length) continue;
            const filas = await prisma.onuEstadoActual.findMany({
              where: { oltId: olt.id, OR: puertos.map(p => ({ puerto: `1/${p.slot}/${p.pon}`, onuId: p.onuId })) },
            });
            for (const p of puertos) {
              const f = filas.find(x => x.puerto === `1/${p.slot}/${p.pon}` && x.onuId === p.onuId);
              resultados.push(filaOnu(olt.id, olt.nombre, 'olt', f, p.slot, p.pon, p.onuId));
            }
          } catch (err) {
            console.error(`[olt-buscar-mac] ${olt.nombre} — ${err.code || ''} ${err.message}`);
            errores.push({ oltNombre: olt.nombre, error: G.mensajeErrorConexion(err) });
          } finally { sesionesActivas.delete(olt.id); }
        }
      };
      await Promise.all(Array.from({ length: Math.min(CONCURRENCIA_BUSQUEDA, canonicas.length) }, trabajador));
    }

    res.json({ mac: L.macLegible(mac12), resultados, errores });
  } catch (err) { next(err); }
};

module.exports = { ejecutarConsola, macsOnu, buscarMac, sesionesActivas };
