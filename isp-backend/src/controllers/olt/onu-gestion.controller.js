// src/controllers/olt/onu-gestion.controller.js
// Panel Monitoreo OLT: cambiar el nombre de una ONU en la OLT (SSH, reutiliza el flujo de autorización)
// y sincronizar (lectura SNMP completa → onu_estado_actual, sin alertas). SNMP sigue siendo solo lectura.

const prisma            = require('../../utils/prisma');
const { decrypt }       = require('./encryption');
const { runComandos }   = require('./ssh.service');
const snmp              = require('./snmp.service');
const OC                = require('./olt.compartidas');
const { sedesVisibles, puedeVer } = require('../../utils/sectores');
const { sanearNombreOnu, buildComandosRenombrar } = require('./zte.commands');
const G                 = require('./onu-gestion.logica');

const MIN_ENTRE_SINCRONIZACIONES_MS = 60 * 1000;
const TIMEOUT_RESPUESTA_SYNC_MS     = 3 * 60 * 1000; // la lectura completa tarda hasta ~90 s, más cola y escritura

const ultimaSync     = new Map(); // oltId canónica → ms
const sincronizando  = new Set(); // oltId canónica
const renombrando    = new Set(); // oltId canónica (un SSH de edición a la vez por OLT)

const cargarOlt = async (req, res) => {
  const { rol, sedeId } = req.usuario;
  const olt = await prisma.olt.findUnique({ where: { id: req.params.id }, include: { modelo: true, sede: { select: { id: true, nombre: true } } } });
  if (!olt || (rol === 'ADMIN' && olt.sedeId !== sedeId) || !puedeVer(await sedesVisibles(req), olt.sedeId)) { res.status(404).json({ error: 'OLT no encontrada' }); return null; }
  return OC.canonicaDe(olt);
};

const trozos = (lista, n) => { const out = []; for (let i = 0; i < lista.length; i += n) out.push(lista.slice(i, i + n)); return out; };

// ── PUT /api/olt/:id/onus/:slot/:puerto/:onuId/nombre  { nombre } ──
const renombrarOnu = async (req, res, next) => {
  let clave = null;
  try {
    const slot = Number(req.params.slot), pon = Number(req.params.puerto), onuId = Number(req.params.onuId);
    if (![slot, pon, onuId].every(n => Number.isInteger(n) && n >= 0 && n <= 255))
      return res.status(400).json({ error: 'Slot, puerto o ID de ONU no válido' });

    const nombre = sanearNombreOnu(req.body?.nombre);
    if (!nombre) return res.status(400).json({ error: 'El nombre no puede quedar vacío (solo letras, números, guion, guion bajo y punto)' });

    const olt = await cargarOlt(req, res); if (!olt) return;
    if (!olt.activo) return res.status(404).json({ error: 'OLT no encontrada o inactiva' });

    const puerto = `1/${slot}/${pon}`;
    const fila = await prisma.onuEstadoActual.findUnique({ where: { oltId_puerto_onuId: { oltId: olt.id, puerto, onuId } } });
    if (!fila) return res.status(404).json({ error: 'No se encontró esa ONU en la OLT. Prueba sincronizar primero.' });

    if (renombrando.has(olt.id)) return res.status(409).json({ error: 'Ya hay un cambio de nombre en curso en esta OLT. Espera unos segundos.' });
    clave = olt.id;
    renombrando.add(clave);

    const comandos = buildComandosRenombrar({ slot, pon, onuId, nombre, modeloOlt: olt.modelo?.nombre });
    let salida;
    try {
      salida = await runComandos({ ...olt, password: decrypt(olt.passwordHash) }, comandos);
    } catch (err) {
      console.error(`[olt-renombrar] ${olt.nombre} ${puerto}:${onuId} — ${err.code || ''} ${err.message}`);
      return res.status(502).json({ error: G.mensajeErrorConexion(err), codigo: 'ssh_error' });
    }
    if (G.salidaRechazada(salida))
      return res.status(502).json({ error: 'La OLT rechazó el comando de cambio de nombre. Revisa que la ONU exista en la OLT.', codigo: 'olt_rechazo' });

    const nombreAnterior = fila.nombre || null;
    await prisma.onuEstadoActual.update({ where: { oltId_puerto_onuId: { oltId: olt.id, puerto, onuId } }, data: { nombre } });
    snmp.renombrarEnCache(olt, slot, pon, onuId, nombre);

    await prisma.logActividad.create({
      data: {
        usuarioId: req.usuario.id, accion: 'OLT_RENOMBRAR_ONU', tabla: 'olts', registroId: olt.id,
        detalles: { oltId: olt.id, oltNombre: olt.nombre, slot, puerto: pon, onuId, serie: fila.serie || null, nombreAnterior, nombreNuevo: nombre, usuario: req.usuario.email || req.usuario.id },
        ip: req.ip,
      },
    });
    res.json({ ok: true, nombre, nombreAnterior });
  } catch (err) { next(err); }
  finally { if (clave) renombrando.delete(clave); }
};

// ── POST /api/olt/:id/sincronizar ──
const sincronizar = async (req, res, next) => {
  let clave = null;
  try {
    const olt = await cargarOlt(req, res); if (!olt) return;
    if (sincronizando.has(olt.id)) return res.status(409).json({ error: 'Ya hay una sincronización en curso en esta OLT', codigo: 'en_curso' });
    const falta = MIN_ENTRE_SINCRONIZACIONES_MS - (Date.now() - (ultimaSync.get(olt.id) || 0));
    if (falta > 0) return res.status(429).json({ error: `Esta OLT se sincronizó hace poco. Espera ${Math.ceil(falta / 1000)} s para volver a sincronizar.`, codigo: 'demasiado_pronto' });
    clave = olt.id;
    sincronizando.add(clave);
    ultimaSync.set(clave, Date.now());
    req.setTimeout(TIMEOUT_RESPUESTA_SYNC_MS); res.setTimeout(TIMEOUT_RESPUESTA_SYNC_MS);

    // Lectura completa ignorando el caché (también deja el caché del árbol con el resultado)
    const arbol = await snmp.leerArbol(olt, { refrescar: true });
    const leidas = [];
    for (const s of arbol.slots) for (const pt of s.puertos) for (const o of pt.onus)
      leidas.push({ puerto: pt.puerto, onuId: o.onuId, serie: o.serie || null, nombre: o.nombre || null, estado: o.estado });

    const filas = await prisma.onuEstadoActual.findMany({ where: { oltId: olt.id } });
    const dif = G.diferenciaSincronizacion(filas, leidas);
    const ahora = new Date();

    for (const lote of trozos(dif.insertar, 1000)) {
      await prisma.onuEstadoActual.createMany({
        data: lote.map(u => ({ oltId: olt.id, puerto: u.puerto, onuId: u.onuId, serie: u.serie, nombre: u.nombre, estado: u.estado, desde: ahora, actualizadoEn: ahora })),
        skipDuplicates: true,
      });
    }
    for (const lote of trozos(dif.actualizar, 200)) {
      await prisma.$transaction(lote.map(u => prisma.onuEstadoActual.update({
        where: { oltId_puerto_onuId: { oltId: olt.id, puerto: u.puerto, onuId: u.onuId } },
        // El estado de las ya existentes lo maneja el monitoreo (asi no se pierden alertas de caidas).
        data: { serie: u.serie, nombre: u.nombre, actualizadoEn: ahora },
      })));
    }
    for (const lote of trozos(dif.eliminar, 200)) {
      await prisma.$transaction(lote.map(b => prisma.onuEstadoActual.deleteMany({ where: { oltId: olt.id, puerto: b.puerto, onuId: b.onuId } })));
    }

    await prisma.logActividad.create({
      data: {
        usuarioId: req.usuario.id, accion: 'OLT_SINCRONIZAR', tabla: 'olts', registroId: olt.id,
        detalles: { oltId: olt.id, oltNombre: olt.nombre, ...dif.resumen, motivosIncompleta: dif.motivos },
        ip: req.ip,
      },
    });
    res.json({ ...dif.resumen, ...(dif.completa ? {} : { aviso: `Lectura incompleta (${dif.motivos.join('; ')}): no se eliminó ninguna ONU.` }) });
  } catch (err) {
    if (err && err.codigo) return res.status(err.status || 500).json({ error: err.message, codigo: err.codigo });
    next(err);
  } finally { if (clave) sincronizando.delete(clave); }
};

module.exports = { renombrarOnu, sincronizar };
