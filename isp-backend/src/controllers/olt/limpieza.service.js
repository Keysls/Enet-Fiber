// src/controllers/olt/limpieza.service.js
// "Limpiar ONUs caídas": borra de la OLT (SSH) las ONUs que llevan más de N horas caídas (LOS / DyingGasp / OffLine).
// - Manual: el usuario ve la vista previa, elige y confirma.
// - Automático: cada X días SOLO genera una propuesta pendiente (aviso); nada se borra hasta que un administrador la autoriza.
// Seguridad: antes de borrar se vuelve a leer la OLT por SNMP (sin caché) y se guarda un respaldo de la configuración
// de cada ONU por SSH; si algo falla, esa ONU no se borra. La lógica pura vive en limpieza.logica.js.
//
// Estrategia SSH (decisión): una sesión de respaldo por ONU; luego UNA sesión de borrado por puerto con todos sus
// "no onu" agrupados; y un único "write" al final de cada OLT (no por ONU).

const prisma          = require('../../utils/prisma');
const { decrypt }     = require('./encryption');
const { runComandos } = require('./ssh.service');
const snmp            = require('./snmp.service');
const OC              = require('./olt.compartidas');
const G               = require('./onu-gestion.logica');
const CL              = require('./consola.logica');
const X               = require('./limpieza.logica');
const mon             = require('./monitoreo.service');
const { sesionesActivas } = require('./consola.controller'); // lock por OLT compartido con consola/MACs

const TIMEOUT_RESPALDO_MS = 30 * 1000;
const TIMEOUT_BORRADO_MS  = 60 * 1000;
const TIMEOUT_GUARDAR_MS  = 60 * 1000;

let enCurso = false; // lock global: una limpieza a la vez
const estaEnCurso = () => enCurso;
const errorCodigo = (msg, codigo, status) => Object.assign(new Error(msg), { codigo, status });

const ssh = (olt, comandos, timeoutMs) => runComandos({ ...olt, password: decrypt(olt.passwordHash) }, comandos, timeoutMs);
const logError = (msg) => (e) => console.error(`[limpieza-onus] ${msg}:`, e.message);

// OLTs canónicas activas con su grupo (ids de las hermanas por sede). oltId opcional (cualquier id del grupo).
// visibles: null = todas; arreglo de sedeIds = solo los grupos con alguna OLT registrada en esas sedes (sectores del NOC).
const cargarGrupos = async (oltId = null, visibles = null) => {
  const olts = await prisma.olt.findMany({ where: { activo: true }, include: { modelo: true, sede: { select: { id: true, nombre: true } } } });
  let grupos = [...(await OC.gruposActivos(olts)).values()].filter(g => g.canonica);
  if (visibles) grupos = grupos.filter(g => g.sedes.some(s => visibles.includes(s.id)));
  return oltId ? grupos.filter(g => g.ids.includes(oltId)) : grupos;
};

// ── Vista previa ──────────────────────────────────────────────
const vistaPrevia = async (oltId, { horasMin = X.HORAS_MIN_PREDETERMINADO, ahora = new Date(), visibles = null } = {}) => {
  const grupos = await cargarGrupos(oltId || null, visibles);
  const out = [];
  for (const g of grupos) {
    const olt = g.canonica;
    const filas = await prisma.onuEstadoActual.findMany({ where: { oltId: olt.id } });
    const cands = X.candidatas(filas, { ahora, horasMin });
    const ev = X.evaluarPuertos(filas, cands);
    const lite = (f, sobreUmbral) => ({
      puerto: f.puerto, onuId: f.onuId, serie: f.serie, nombre: f.nombre, estado: f.estado,
      desde: f.desde, horasCaida: f.horasCaida, sobreUmbral,
    });
    out.push({
      oltId: olt.id, oltNombre: OC.nombreConSedes ? OC.nombreConSedes(olt.nombre, g.sedes) : olt.nombre,
      totalOnus: filas.length, caidas: filas.filter(f => X.esCaida(f.estado)).length,
      candidatas: [...ev.aLimpiar.map(f => lite(f, false)), ...ev.sobreUmbral.map(f => lite(f, true))]
        .sort((a, b) => a.puerto.localeCompare(b.puerto, undefined, { numeric: true }) || a.onuId - b.onuId),
      puertosOmitidos: ev.puertosOmitidos,
    });
  }
  return { horasMin, umbral: X.UMBRAL_PUERTO, tope: X.MAX_SELECCION, olts: out.filter(o => o.candidatas.length || o.caidas) };
};

// ── Ejecución ─────────────────────────────────────────────────
// seleccion: [{ oltId, puerto, onuId }]. Devuelve { borradas, omitidas, errores, detalle }.
const ejecutarLimpieza = async ({ seleccion, automatica = false, usuarioId = null, ip = null, horasMin = X.HORAS_MIN_PREDETERMINADO, visibles = null }) => {
  if (!Array.isArray(seleccion) || !seleccion.length) throw errorCodigo('No hay ONUs seleccionadas', 'sin_seleccion', 400);
  if (enCurso) throw errorCodigo('Ya hay una limpieza en curso. Espera a que termine.', 'en_curso', 409);
  enCurso = true;
  try {
    const grupos = await cargarGrupos(null, visibles); // fuera de los sectores del usuario: 'OLT no encontrada'
    const porId = new Map();
    for (const g of grupos) for (const id of g.ids) porId.set(id, g);
    const porOlt = new Map(); // oltId canónica → { grupo, items }
    const detalle = [];
    for (const s of seleccion) {
      const g = porId.get(s.oltId);
      if (!g) { detalle.push({ oltId: s.oltId, oltNombre: null, puerto: s.puerto, onuId: s.onuId, estado: 'error', motivo: 'OLT no encontrada o inactiva' }); continue; }
      const k = g.canonica.id;
      if (!porOlt.has(k)) porOlt.set(k, { grupo: g, items: [] });
      if (!porOlt.get(k).items.some(i => i.puerto === s.puerto && i.onuId === s.onuId)) porOlt.get(k).items.push({ puerto: s.puerto, onuId: s.onuId });
    }
    for (const { grupo, items } of porOlt.values()) {
      detalle.push(...await procesarOlt(grupo, items, { automatica, usuarioId, ip, horasMin }));
    }
    const cuenta = (e) => detalle.filter(d => d.estado === e).length;
    return { borradas: cuenta('borrada'), omitidas: cuenta('omitida'), errores: cuenta('error'), detalle };
  } finally { enCurso = false; }
};

const procesarOlt = async (grupo, items, ctx) => {
  const olt = grupo.canonica;
  const nombreOlt = OC.nombreConSedes ? OC.nombreConSedes(olt.nombre, grupo.sedes) : olt.nombre;
  const salida = []; // detalle por ONU
  const ahora = new Date();
  const modeloOlt = olt.modelo?.nombre;

  const filas = await prisma.onuEstadoActual.findMany({ where: { oltId: olt.id } });
  const guardadas = new Map(filas.map(f => [G.claveOnu(f.puerto, f.onuId), f]));

  // Registra en onu_limpiezas y en el detalle de la respuesta
  const cerrar = async (it, fila, estado, motivo, respaldo = null) => {
    const base = fila || it;
    const horas = fila?.desde ? Math.max(0, Math.floor((ahora - new Date(fila.desde)) / 3600000)) : 0;
    salida.push({ oltId: olt.id, oltNombre: nombreOlt, puerto: it.puerto, onuId: it.onuId, serie: base.serie || null, nombre: base.nombre || null, estado, motivo: motivo || null });
    await prisma.onuLimpieza.create({
      data: {
        oltId: olt.id, oltNombre: nombreOlt.slice(0, 150), puerto: it.puerto, onuId: it.onuId,
        serie: base.serie ? String(base.serie).slice(0, 40) : null, nombre: base.nombre ? String(base.nombre).slice(0, 200) : null,
        estado: fila?.estado || null, desde: fila?.desde || null, horasCaida: horas, respaldo,
        automatica: ctx.automatica, usuarioId: ctx.usuarioId, ok: estado === 'borrada',
        motivo: estado === 'borrada' ? motivo : (estado === 'omitida' ? `omitida: ${motivo}` : `error: ${motivo}`),
      },
    }).catch(logError('no se pudo registrar el historial'));
  };
  const cerrarTodas = async (lista, estado, motivo) => { for (const it of lista) await cerrar(it, guardadas.get(G.claveOnu(it.puerto, it.onuId)), estado, motivo); };

  const auditar = (extra) => prisma.logActividad.create({
    data: {
      usuarioId: ctx.usuarioId, accion: 'OLT_LIMPIEZA_ONUS', tabla: 'olts', registroId: olt.id,
      detalles: {
        oltId: olt.id, oltNombre: nombreOlt, automatica: ctx.automatica, horasMin: ctx.horasMin,
        borradas: salida.filter(d => d.estado === 'borrada').length, omitidas: salida.filter(d => d.estado === 'omitida').length,
        errores: salida.filter(d => d.estado === 'error').length,
        onus: salida.map(d => ({ puerto: d.puerto, onuId: d.onuId, serie: d.serie, nombre: d.nombre, estado: d.estado, motivo: d.motivo })),
        ...extra,
      },
      ip: ctx.ip,
    },
  }).catch(logError('no se pudo registrar la auditoría'));

  // Lock por OLT (compartido con consola SSH / MACs)
  if (sesionesActivas.has(olt.id)) {
    await cerrarTodas(items, 'omitida', 'la OLT está ocupada con otra consulta, inténtalo en unos minutos');
    await auditar({ guardado: false });
    return salida;
  }
  sesionesActivas.add(olt.id);
  try {
    // a) Lectura SNMP en vivo (sin caché)
    let vivo;
    try { vivo = await snmp.leerEstados(olt); }
    catch (e) {
      await cerrarTodas(items, 'error', `no se pudo leer la OLT por SNMP (${e.message}); no se borró nada`);
      await auditar({ guardado: false });
      return salida;
    }
    if (!vivo.onus.length || (filas.length >= 10 && vivo.onus.length < filas.length * 0.5)) {
      await cerrarTodas(items, 'error', `la lectura SNMP trajo ${vivo.onus.length} ONUs y había ${filas.length} guardadas (sospechosa); no se borró nada`);
      await auditar({ guardado: false });
      return salida;
    }
    const enVivo = new Map(vivo.onus.map(o => [G.claveOnu(o.puerto, o.onuId), o]));
    const corte = ahora.getTime() - ctx.horasMin * 3600000;

    // Validar cada ONU y sacar su respaldo
    const validas = []; // { it, fila, respaldo }
    for (const it of items) {
      const k = G.claveOnu(it.puerto, it.onuId);
      const fila = guardadas.get(k);
      const pp = X.partirPuerto(it.puerto);
      if (!fila || !pp || !X.entero255(it.onuId)) { await cerrar(it, fila, 'omitida', 'ya no está registrada en el monitoreo'); continue; }
      if (!X.esCaida(fila.estado) || new Date(fila.desde).getTime() > corte) { await cerrar(it, fila, 'omitida', `ya no cumple ${ctx.horasMin} h caída`); continue; }
      const v = enVivo.get(k);
      if (!v) { await cerrar(it, fila, 'omitida', 'ya no aparece en la OLT'); continue; }
      if (!X.esCaida(v.estado)) { await cerrar(it, fila, 'omitida', 'volvió a conectarse'); continue; }
      if (!X.mismaSerie(v.serie, fila.serie)) { await cerrar(it, fila, 'omitida', 'otra serie en ese ID'); continue; }
      // b) Respaldo por SSH
      let respaldo;
      try {
        const crudo = await ssh(olt, X.buildComandosRespaldo({ slot: pp.slot, pon: pp.pon, onuId: it.onuId, modeloOlt }), TIMEOUT_RESPALDO_MS);
        respaldo = CL.limpiarSalida(crudo);
        if (!X.respaldoValido(respaldo, G.salidaRechazada(crudo), { slot: pp.slot, pon: pp.pon, onuId: it.onuId, modeloOlt })) {
          await cerrar(it, fila, 'error', 'no se pudo obtener el respaldo de la configuración (salida vacía o rechazada); no se borró'); continue;
        }
      } catch (e) {
        await cerrar(it, fila, 'error', `respaldo falló: ${G.mensajeErrorConexion(e)} No se borró`); continue;
      }
      validas.push({ it, fila, respaldo, pp });
    }

    // c) Borrar: una sesión por puerto
    const porPuerto = new Map();
    for (const v of validas) { if (!porPuerto.has(v.it.puerto)) porPuerto.set(v.it.puerto, []); porPuerto.get(v.it.puerto).push(v); }
    const borradas = [];
    for (const [, lista] of porPuerto) {
      const { slot, pon } = lista[0].pp;
      try {
        const out = await ssh(olt, X.buildComandosBorrarPuerto({ slot, pon, onuIds: lista.map(v => v.it.onuId), modeloOlt }), TIMEOUT_BORRADO_MS);
        if (G.salidaRechazada(out)) {
          for (const v of lista) await cerrar(v.it, v.fila, 'error', 'la OLT rechazó el comando de borrado; revisa la OLT (puede haberse borrado parcialmente)', v.respaldo);
          continue;
        }
        borradas.push(...lista);
      } catch (e) {
        for (const v of lista) await cerrar(v.it, v.fila, 'error', `borrado falló: ${G.mensajeErrorConexion(e)}`, v.respaldo);
      }
    }

    // write UNA vez por OLT
    let guardado = null;
    if (borradas.length) {
      try { guardado = !G.salidaRechazada(await ssh(olt, X.buildComandoGuardar(), TIMEOUT_GUARDAR_MS)); }
      catch (e) { console.error(`[limpieza-onus] ${olt.nombre}: write falló:`, e.message); guardado = false; }
    }

    // d) Limpiar BD y caché; registrar
    for (const v of borradas) {
      await prisma.onuEstadoActual.deleteMany({ where: { oltId: olt.id, puerto: v.it.puerto, onuId: v.it.onuId } }).catch(logError('no se pudo quitar el estado'));
      await cerrar(v.it, v.fila, 'borrada', guardado === false ? 'borrada, pero no se pudo guardar la configuración en la OLT (write); guárdala a mano' : null, v.respaldo);
    }
    const porPto = new Map();
    for (const v of borradas) { const k = `${v.pp.slot}/${v.pp.pon}`; if (!porPto.has(k)) porPto.set(k, { pp: v.pp, ids: [] }); porPto.get(k).ids.push(v.it.onuId); }
    for (const { pp, ids } of porPto.values()) snmp.quitarDeCache(olt, pp.slot, pp.pon, ids);

    await auditar({ guardado });
    return salida;
  } finally { sesionesActivas.delete(olt.id); }
};

// ── Historial ─────────────────────────────────────────────────
const historial = async ({ oltId = null, page = 1, limit = 50, visibles = null }) => {
  let where = oltId ? { oltId } : {};
  if (visibles) {
    const ids = (await cargarGrupos(null, visibles)).flatMap(g => g.ids);
    where = { oltId: oltId ? (ids.includes(oltId) ? oltId : { in: [] }) : { in: ids } };
  }
  const [total, filas] = await Promise.all([
    prisma.onuLimpieza.count({ where }),
    prisma.onuLimpieza.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * limit, take: limit }),
  ]);
  const ids = [...new Set(filas.map(f => f.usuarioId).filter(Boolean))];
  const us = ids.length ? await prisma.usuario.findMany({ where: { id: { in: ids } }, select: { id: true, nombre: true, apellido: true } }) : [];
  const nombres = new Map(us.map(u => [u.id, `${u.nombre} ${u.apellido}`.trim()]));
  return { total, page, limit, items: filas.map(f => ({ ...f, usuario: f.usuarioId ? (nombres.get(f.usuarioId) || null) : null })) };
};

// ── Propuestas (aviso automático) ─────────────────────────────
// Genera la propuesta con lo que hay en la BD (la re-verificación en vivo ocurre al autorizar). No borra nada.
const generarPropuesta = async ({ ahora = new Date() } = {}) => {
  const cfg = await mon.leerConfig({ fresco: true });
  const grupos = await cargarGrupos();
  const datos = [];
  for (const g of grupos) {
    const filas = await prisma.onuEstadoActual.findMany({ where: { oltId: g.canonica.id } });
    datos.push({ oltId: g.canonica.id, oltNombre: OC.nombreConSedes ? OC.nombreConSedes(g.canonica.nombre, g.sedes) : g.canonica.nombre, filas });
  }
  const p = X.armarPropuesta(datos, { ahora, horasMin: cfg.limpiezaHorasMin, max: cfg.limpiezaMax });
  const pendientes = await prisma.onuLimpiezaPropuesta.findMany({ where: { estado: 'PENDIENTE' }, select: { id: true } });
  const d = X.decidirPropuesta({ items: p.items, pendientes });
  if (!d.crear) return { creada: false, motivo: 'sin ONUs candidatas' };

  const propuesta = await prisma.$transaction(async (tx) => {
    if (d.vencer.length) await tx.onuLimpiezaPropuesta.updateMany({ where: { id: { in: d.vencer }, estado: 'PENDIENTE' }, data: { estado: 'VENCIDA', resueltaEn: ahora } });
    return tx.onuLimpiezaPropuesta.create({ data: { horasMin: cfg.limpiezaHorasMin, items: p.items, puertosOmitidos: p.puertosOmitidos } });
  });
  const olts = new Set(p.items.map(i => i.oltId)).size;
  const texto = X.textoAvisoTelegram({ total: p.items.length, olts, horasMin: cfg.limpiezaHorasMin });
  await prisma.notificacion.create({
    data: { tipo: 'OLT_ALERTA', titulo: 'Limpieza de ONUs pendiente de autorización', detalle: texto, link: '/monitoreo-olt', sedeId: null },
  }).catch(logError('no se pudo crear la notificación'));
  await mon.enviarTelegram(texto).catch(() => {});
  return { creada: true, id: propuesta.id, items: p.items.length, olts };
};

const propuestaPendiente = async () => prisma.onuLimpiezaPropuesta.findFirst({ where: { estado: 'PENDIENTE' }, orderBy: { createdAt: 'desc' } });

const auditarPropuesta = (accion, p, usuarioId, ip, extra) => prisma.logActividad.create({
  data: { usuarioId, accion, tabla: 'onu_limpieza_propuestas', registroId: p.id, detalles: { items: (p.items || []).length, ...extra }, ip },
}).catch(logError('no se pudo registrar la auditoría'));

// seleccion: subconjunto de los items de la propuesta [{ oltId, puerto, onuId }]
const autorizarPropuesta = async (id, { seleccion, usuarioId, ip }) => {
  const p = await prisma.onuLimpiezaPropuesta.findUnique({ where: { id } });
  if (!p) throw errorCodigo('Propuesta no encontrada', 'no_existe', 404);
  if (p.estado !== 'PENDIENTE') throw errorCodigo(`Esta propuesta ya está ${p.estado.toLowerCase()}`, 'resuelta', 409);
  const permitidas = new Set((p.items || []).map(i => `${i.oltId}|${i.puerto}|${i.onuId}`));
  if (!Array.isArray(seleccion) || !seleccion.length) throw errorCodigo('Selecciona al menos una ONU', 'sin_seleccion', 400);
  if (seleccion.length > X.MAX_SELECCION) throw errorCodigo(`Máximo ${X.MAX_SELECCION} ONUs por limpieza`, 'demasiadas', 400);
  if (seleccion.some(s => !permitidas.has(`${s.oltId}|${s.puerto}|${s.onuId}`))) throw errorCodigo('La selección incluye ONUs que no están en la propuesta', 'fuera_de_propuesta', 400);
  if (enCurso) throw errorCodigo('Ya hay una limpieza en curso. Espera a que termine.', 'en_curso', 409);

  // Reclamo atómico: solo uno autoriza
  const claim = await prisma.onuLimpiezaPropuesta.updateMany({ where: { id, estado: 'PENDIENTE' }, data: { estado: 'AUTORIZADA', resueltaPor: usuarioId, resueltaEn: new Date() } });
  if (!claim.count) throw errorCodigo('Esta propuesta ya fue resuelta', 'resuelta', 409);
  let resultado;
  try {
    resultado = await ejecutarLimpieza({ seleccion, automatica: false, usuarioId, ip, horasMin: p.horasMin });
  } catch (e) {
    await prisma.onuLimpiezaPropuesta.updateMany({ where: { id, estado: 'AUTORIZADA' }, data: { estado: 'PENDIENTE', resueltaPor: null, resueltaEn: null } }).catch(() => {});
    throw e;
  }
  await prisma.onuLimpiezaPropuesta.update({ where: { id }, data: { resultado } });
  await auditarPropuesta('OLT_LIMPIEZA_AUTORIZADA', p, usuarioId, ip, { seleccionadas: seleccion.length, borradas: resultado.borradas, omitidas: resultado.omitidas, errores: resultado.errores });
  return resultado;
};

const rechazarPropuesta = async (id, { usuarioId, ip }) => {
  const p = await prisma.onuLimpiezaPropuesta.findUnique({ where: { id } });
  if (!p) throw errorCodigo('Propuesta no encontrada', 'no_existe', 404);
  const r = await prisma.onuLimpiezaPropuesta.updateMany({ where: { id, estado: 'PENDIENTE' }, data: { estado: 'RECHAZADA', resueltaPor: usuarioId, resueltaEn: new Date() } });
  if (!r.count) throw errorCodigo('Esta propuesta ya fue resuelta', 'resuelta', 409);
  await auditarPropuesta('OLT_LIMPIEZA_RECHAZADA', p, usuarioId, ip, {});
  return { ok: true };
};

module.exports = { vistaPrevia, ejecutarLimpieza, historial, generarPropuesta, propuestaPendiente, autorizarPropuesta, rechazarPropuesta, estaEnCurso };
