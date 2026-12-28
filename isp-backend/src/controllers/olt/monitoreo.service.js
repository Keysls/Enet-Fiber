// src/controllers/olt/monitoreo.service.js
// Monitoreo de caídas de ONUs: guarda el estado, los cambios y las alertas (todo SNMP es de solo lectura).
// La lógica de detección vive en monitoreo.logica.js (pura). Aquí solo hay BD, notificaciones y Telegram.

const prisma  = require('../../utils/prisma');
const snmp    = require('./snmp.service');
const L       = require('./monitoreo.logica');
const OC      = require('./olt.compartidas');
const WA      = require('../../utils/whatsapp');

const MIN_ENTRE_LECTURAS_MS = 60 * 1000;
const TIPOS_TEXTO = {
  CAJA: 'Caja/splitter caído', PUERTO: 'Puerto caído', TARJETA: 'Tarjeta caída',
  CORTE_LUZ: 'Corte de luz', OLT_SIN_RESPUESTA: 'OLT sin respuesta',
};
// Texto para WhatsApp (la alerta CAJA cuenta clientes de un mismo puerto, no la CTO)
const TEXTO_WA = { ...TIPOS_TEXTO, CAJA: 'Varios clientes caídos de golpe en un puerto' };

// ── Configuración (config_sistema, clave 'monitoreo_olt') ─────
let cacheCfg = { valor: null, hasta: 0 };
const CACHE_CFG_MS = 30 * 1000;

const leerConfig = async ({ fresco = false } = {}) => {
  if (!fresco && cacheCfg.valor && Date.now() < cacheCfg.hasta) return cacheCfg.valor;
  let raw = null;
  try {
    raw = (await prisma.configSistema.findUnique({ where: { clave: 'monitoreo_olt' } }))?.valor;
  } catch { /* tabla inexistente: valores por defecto */ }
  cacheCfg = { valor: L.normalizarConfig(raw), hasta: Date.now() + CACHE_CFG_MS };
  return cacheCfg.valor;
};

const guardarConfig = async (valor, quien) => {
  await prisma.configSistema.upsert({
    where:  { clave: 'monitoreo_olt' },
    create: { clave: 'monitoreo_olt', valor, actualizadoPor: quien },
    update: { valor, actualizadoPor: quien },
  });
  cacheCfg = { valor, hasta: Date.now() + CACHE_CFG_MS };
  return valor;
};

// Fecha de la última revisión del aviso automático de limpieza (solo la fija el servidor)
const marcarLimpiezaUltima = async (fecha = new Date()) => {
  const actual = await leerConfig({ fresco: true });
  return guardarConfig({ ...actual, limpiezaUltima: fecha.toISOString() }, 'sistema');
};

// ── Telegram (opcional) ───────────────────────────────────────
const horaPeru = (fecha = new Date()) =>
  new Intl.DateTimeFormat('es-PE', { timeZone: 'America/Lima', dateStyle: 'short', timeStyle: 'short' }).format(fecha);

const enviarTelegram = async (texto) => {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chat  = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chat) return false;
  try {
    const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chat, text: texto }),
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) console.error(`[monitoreo-olt] Telegram respondió ${r.status}`);
    return r.ok;
  } catch (e) {
    console.error('[monitoreo-olt] Telegram falló:', String(e.message).split(token).join('***'));
    return false;
  }
};

const textoTelegram = (alerta, olt, sedeNombre) => {
  const onus = (alerta.detalle?.onus || []).slice(0, 10);
  const lineas = [
    `ALERTA: ${TIPOS_TEXTO[alerta.tipo] || alerta.tipo}`,
    `OLT: ${olt.nombre}${sedeNombre ? ` (sede ${sedeNombre})` : ''}`,
    alerta.puerto ? `Puerto: ${alerta.puerto}` : (alerta.slot != null ? `Slot: ${alerta.slot}` : null),
    `Afectados: ${alerta.cantidad}`,
    `Hora: ${horaPeru()} (Perú)`,
    alerta.mensaje,
  ].filter(Boolean);
  if (onus.length) {
    lineas.push('', 'Clientes:');
    for (const o of onus) lineas.push(`- ${o.nombre || 'sin nombre'} (${o.puerto}/${o.onuId}${o.serie ? ', ' + o.serie : ''}) ${o.estado}`);
    if ((alerta.detalle?.onus || []).length > 10) lineas.push(`... y ${alerta.detalle.onus.length - 10} más`);
  }
  return lineas.join('\n');
};

// ── Notificaciones ────────────────────────────────────────────
// La campana del NOC lee la tabla notificaciones (visible para SUPERADMIN y OPERADOR_NOC; el resto de roles excluye OLT_ALERTA).
const notificarAlerta = async (alerta, olt) => {
  if (!L.generaNotificacion(alerta.tipo)) return; // "OLT sin respuesta" solo queda como alerta (pestaña Conexión SNMP)
  try {
    // OLT compartida entre sedes: una sola alerta, con el nombre de todas las sedes donde está registrada
    const g = await OC.resolver(olt.id);
    const sedeNombre = g.compartida ? g.sedes.map(x => x.nombre).filter(Boolean).join(', ')
      : (olt.sede?.nombre || (await prisma.sede.findUnique({ where: { id: olt.sedeId }, select: { nombre: true } }))?.nombre || '');
    const nombre = g.compartida ? OC.nombreConSedes(olt.nombre, g.sedes) : olt.nombre;
    await prisma.notificacion.create({
      data: {
        tipo:    'OLT_ALERTA',
        titulo:  `${TIPOS_TEXTO[alerta.tipo] || alerta.tipo} - ${nombre}${alerta.puerto ? ' ' + alerta.puerto : ''}`,
        detalle: alerta.mensaje,
        link:    '/monitoreo-olt',
        // Sede de la OLT: el NOC con sectores asignados solo ve las alertas de sus sedes (sin restricción ve todas)
        sedeId:  olt.sedeId || null,
      },
    });
    await Promise.all([
      enviarTelegram(textoTelegram(alerta, olt, sedeNombre)),
      L.vaPorWhatsApp(alerta.tipo) && WA.enviarWhatsApp(WA.textoAlerta({
        tipoTexto: TEXTO_WA[alerta.tipo] || alerta.tipo, olt: olt.nombre, sede: sedeNombre,
        puerto: alerta.puerto, slot: alerta.slot, cantidad: alerta.cantidad, mensaje: alerta.mensaje,
        onus: alerta.detalle?.onus || [], hora: horaPeru(),
      })),
    ]);
  } catch (e) {
    console.error('[monitoreo-olt] Error notificando alerta:', e.message);
  }
};

// "OLT X (Sede A, Sede B)" si la OLT está registrada en varias sedes; si no, solo el nombre
const nombreOlt = async (olt) => {
  const g = await OC.resolver(olt.id);
  return g.compartida ? OC.nombreConSedes(olt.nombre, g.sedes) : olt.nombre;
};

const notificarResuelta = async (alerta, olt, motivo) => {
  if (!L.generaNotificacion(alerta.tipo)) return;
  try {
    const nombre = await nombreOlt(olt);
    const texto = `Resuelta: ${TIPOS_TEXTO[alerta.tipo] || alerta.tipo} en ${nombre}${alerta.puerto ? ' ' + alerta.puerto : ''} (${motivo})`;
    await prisma.notificacion.create({
      data: { tipo: 'OLT_ALERTA', titulo: `Resuelta - ${nombre}${alerta.puerto ? ' ' + alerta.puerto : ''}`, detalle: texto, link: '/monitoreo-olt', sedeId: olt.sedeId || null },
    });
    await Promise.all([
      enviarTelegram(`${texto}\nHora: ${horaPeru()} (Perú)`),
      L.vaPorWhatsApp(alerta.tipo) && WA.enviarWhatsApp(WA.textoResuelta({ tipoTexto: TEXTO_WA[alerta.tipo] || alerta.tipo, olt: nombre, puerto: alerta.puerto, motivo, hora: horaPeru() })),
    ]);
  } catch (e) {
    console.error('[monitoreo-olt] Error notificando resolución:', e.message);
  }
};

// ── Exclusión mutua por OLT (job + trap + lectura manual) ─────
const colas = new Map();
const enSerie = (oltId, fn) => {
  const previa = colas.get(oltId) || Promise.resolve();
  const p = previa.catch(() => {}).then(fn);
  colas.set(oltId, p);
  p.finally(() => { if (colas.get(oltId) === p) colas.delete(oltId); }).catch(() => {});
  return p;
};

const fallos = new Map(); // oltId → lecturas de respaldo seguidas sin respuesta

const trozos = (arr, n) => { const o = []; for (let i = 0; i < arr.length; i += n) o.push(arr.slice(i, i + n)); return o; };

// ── Procesar una lectura ──────────────────────────────────────
// olt: con modelo y sede. lectura: salida de snmp.leerEstados. origen: 'trap' | 'lectura'.
// Todo se guarda bajo la OLT canónica del grupo físico (una OLT en varias sedes se procesa una sola vez).
const procesarLectura = async (oltEntrada, lectura, origen = 'lectura', { ahora = new Date() } = {}) => {
  const olt = await OC.canonicaDe(oltEntrada);
  return enSerie(olt.id, () => procesarCanonica(olt, lectura, origen, ahora));
};

const procesarCanonica = async (olt, lectura, origen, ahora) => {
  const cfg = await leerConfig();
  const resultado = { oltId: olt.id, baseline: false, eventos: 0, alertasNuevas: 0, alertasResueltas: 0, onus: lectura.onus.length };

  const filas = await prisma.onuEstadoActual.findMany({ where: { oltId: olt.id } });
  if (!lectura.onus.length && filas.length) {
    console.warn(`[monitoreo-olt] ${olt.nombre}: lectura sin ONUs, se ignora`);
    resultado.ignorada = true;
    return resultado;
  }
  const primeraVez = filas.length === 0;
  resultado.baseline = primeraVez;
  const previo = new Map(filas.map(f => [L.claveOnu(f.puerto, f.onuId), { ...f }]));
  const cmp = L.compararEstados(previo, lectura.onus, { primeraVez });
  resultado.eventos = cmp.eventos.length;

  // Estado actual
  const nuevos = cmp.upserts.filter(u => !previo.has(L.claveOnu(u.puerto, u.onuId)));
  const cambiados = cmp.upserts.filter(u => previo.has(L.claveOnu(u.puerto, u.onuId)));
  for (const lote of trozos(nuevos, 1000)) {
    await prisma.onuEstadoActual.createMany({
      data: lote.map(u => ({ oltId: olt.id, puerto: u.puerto, onuId: u.onuId, serie: u.serie, nombre: u.nombre, estado: u.estado, desde: ahora, actualizadoEn: ahora })),
      skipDuplicates: true,
    });
  }
  for (const lote of trozos(cambiados, 200)) {
    await prisma.$transaction(lote.map(u => prisma.onuEstadoActual.update({
      where: { oltId_puerto_onuId: { oltId: olt.id, puerto: u.puerto, onuId: u.onuId } },
      data: { serie: u.serie, nombre: u.nombre, estado: u.estado, actualizadoEn: ahora, ...(u.desde ? { desde: ahora } : {}) },
    })));
  }
  for (const lote of trozos(cmp.borrar, 200)) {
    await prisma.$transaction(lote.map(b => prisma.onuEstadoActual.deleteMany({ where: { oltId: olt.id, puerto: b.puerto, onuId: b.onuId } })));
  }
  if (cmp.eventos.length) {
    await prisma.onuEvento.createMany({
      data: cmp.eventos.map(e => ({
        oltId: olt.id, puerto: e.puerto, onuId: e.onuId, serie: e.serie, nombre: e.nombre,
        estadoAnterior: e.estadoAnterior, estadoNuevo: e.estadoNuevo, ocurridoEn: ahora, origen,
      })),
    });
  }

  // Resumen por puerto (una fila por puerto por lectura)
  const resumen = L.resumenPorPuerto(lectura.onus, lectura.puertos);
  if (resumen.length) {
    await prisma.oltLecturaResumen.createMany({
      data: resumen.map(r => ({ oltId: olt.id, puerto: r.puerto, leidoEn: ahora, total: r.total, working: r.working, los: r.los, dyingGasp: r.dyingGasp, offline: r.offline, otros: r.otros })),
    });
  }

  // La OLT respondió: se cierra una alerta de "sin respuesta" si la había
  if (origen === 'lectura') fallos.set(olt.id, 0);
  const abiertasTodas = await prisma.oltAlerta.findMany({ where: { oltId: olt.id, resueltaEn: null } });
  for (const a of abiertasTodas.filter(x => x.tipo === 'OLT_SIN_RESPUESTA')) {
    await prisma.oltAlerta.update({ where: { id: a.id }, data: { resueltaEn: ahora } });
    resultado.alertasResueltas += 1;
    await notificarResuelta(a, olt, 'la OLT volvió a responder');
  }

  // Alertas
  if (!primeraVez) {
    const desde = new Date(ahora.getTime() - L.VENTANA_MIN * 60 * 1000);
    const recientes = await prisma.onuEvento.findMany({
      where: { oltId: olt.id, ocurridoEn: { gte: desde, lt: ahora }, estadoAnterior: L.WORKING },
      select: { puerto: true, onuId: true, estadoAnterior: true, estadoNuevo: true, ocurridoEn: true },
    });
    const abiertas = abiertasTodas.filter(x => x.tipo !== 'OLT_SIN_RESPUESTA');
    const r = L.detectarAlertas({ oltNombre: await nombreOlt(olt), lectura, eventos: cmp.eventos, recientes, abiertas, cfg, primeraVez, ahora });
    for (const c of r.crear) {
      const alerta = await prisma.oltAlerta.create({
        data: { oltId: olt.id, tipo: c.tipo, slot: c.slot, puerto: c.puerto, cantidad: c.cantidad, detalle: c.detalle, mensaje: c.mensaje, creadaEn: ahora },
      });
      resultado.alertasNuevas += 1;
      await notificarAlerta(alerta, olt);
    }
    for (const a of r.actualizar) {
      await prisma.oltAlerta.update({ where: { id: a.id }, data: { cantidad: a.cantidad, detalle: a.detalle, mensaje: a.mensaje } });
    }
    for (const a of r.resolver) {
      const alerta = await prisma.oltAlerta.update({ where: { id: a.id }, data: { resueltaEn: ahora } });
      resultado.alertasResueltas += 1;
      await notificarResuelta(alerta, olt, a.motivo);
    }
  }
  return resultado;
};

// Una lectura fallida (timeout / sin respuesta). Solo las lecturas de respaldo cuentan para "OLT sin respuesta".
const registrarFallo = async (oltEntrada, origen, ahora = new Date()) => {
  const olt = await OC.canonicaDe(oltEntrada);
  return enSerie(olt.id, () => registrarFalloCanonica(olt, origen, ahora));
};

const registrarFalloCanonica = async (olt, origen, ahora) => {
  if (origen !== 'lectura') return { alerta: false };
  const n = (fallos.get(olt.id) || 0) + 1;
  fallos.set(olt.id, n);
  const abierta = await prisma.oltAlerta.findFirst({ where: { oltId: olt.id, tipo: 'OLT_SIN_RESPUESTA', resueltaEn: null } });
  if (L.evaluarFalloOlt({ fallosConsecutivos: n, abierta }) !== 'crear') return { alerta: false, fallos: n };
  const alerta = await prisma.oltAlerta.create({
    data: {
      oltId: olt.id, tipo: 'OLT_SIN_RESPUESTA', cantidad: 0, creadaEn: ahora,
      detalle: { fallosConsecutivos: n },
      mensaje: `La OLT ${await nombreOlt(olt)} no responde por SNMP (${n} lecturas seguidas sin respuesta)`,
    },
  });
  await notificarAlerta(alerta, olt);
  return { alerta: true, fallos: n };
};

// ── Leer + procesar (con límite de 1 lectura por minuto y OLT si se pide) ──
const ultimaLectura = new Map(); // oltId → ms

const leerYProcesar = async (oltEntrada, origen, { limitar = false, contarFallo = origen === 'lectura' } = {}) => {
  const olt = await OC.canonicaDe(oltEntrada); // una sola lectura por OLT física, aunque esté en varias sedes
  const ahoraMs = Date.now();
  if (limitar && ahoraMs - (ultimaLectura.get(olt.id) || 0) < MIN_ENTRE_LECTURAS_MS) {
    return { omitida: true, motivo: 'Se leyó esta OLT hace menos de 1 minuto' };
  }
  ultimaLectura.set(olt.id, ahoraMs);
  let lectura;
  try {
    lectura = await snmp.leerEstados(olt);
  } catch (e) {
    if (contarFallo && (e.codigo === 'timeout' || e.codigo === 'sin_respuesta')) await registrarFallo(olt, 'lectura');
    throw e;
  }
  const r = await procesarLectura(olt, lectura, origen);
  return { omitida: false, duracionMs: lectura.duracionMs, ...r };
};

// OLTs activas con perfil SNMP validado
const oltsMonitoreables = async () => {
  const P = require('./snmp.perfiles');
  const olts = await prisma.olt.findMany({ where: { activo: true }, include: { modelo: true, sede: { select: { id: true, nombre: true } } }, orderBy: { nombre: 'asc' } });
  // Una sola entrada por OLT física (la canónica del grupo): se lee y procesa una vez aunque esté en varias sedes
  const canonicas = [...OC.agrupar(olts).values()].map(OC.oltCanonica).filter(Boolean)
    .sort((a, b) => a.nombre.localeCompare(b.nombre));
  return canonicas.filter(o => { const f = P.familiaDeModelo(o.modelo?.nombre); return f && P.PERFILES[f].validado; });
};

// ── Retención ─────────────────────────────────────────────────
const limpiarRetencion = async () => {
  const cfg = await leerConfig({ fresco: true });
  const dia = 24 * 3600 * 1000;
  const ahora = Date.now();
  const e = await prisma.onuEvento.deleteMany({ where: { ocurridoEn: { lt: new Date(ahora - cfg.retencionEventosDias * dia) } } });
  const r = await prisma.oltLecturaResumen.deleteMany({ where: { leidoEn: { lt: new Date(ahora - cfg.retencionResumenDias * dia) } } });
  const t = await prisma.oltTrap.deleteMany({ where: { recibidoEn: { lt: new Date(ahora - 7 * dia) } } });
  return { eventos: e.count, resumen: r.count, traps: t.count };
};

module.exports = {
  leerConfig, guardarConfig, marcarLimpiezaUltima, procesarLectura, registrarFallo, leerYProcesar, oltsMonitoreables, limpiarRetencion,
  horaPeru, enviarTelegram, textoTelegram, notificarAlerta, notificarResuelta, MIN_ENTRE_LECTURAS_MS,
};
