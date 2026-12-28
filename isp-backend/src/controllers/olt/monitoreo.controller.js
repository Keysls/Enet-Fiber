// src/controllers/olt/monitoreo.controller.js
// API del monitoreo de caídas de ONUs (alertas, eventos, historial, gráficos). Solo lectura sobre las OLT.

const { Prisma } = require('@prisma/client');
const prisma  = require('../../utils/prisma');
const svc     = require('./monitoreo.service');
const L       = require('./monitoreo.logica');
const C       = require('./monitoreo.caidas');
const OC      = require('./olt.compartidas');
const WA      = require('../../utils/whatsapp');
const { sedesVisibles, puedeVer } = require('../../utils/sectores');
const snmp    = require('./snmp.service');
const { fechaDelPanel, inicioDiaPeru, finDiaPeru } = require('../../utils/fechaPeru');

const DIA = 24 * 3600 * 1000;
const TIPOS = ['CAJA', 'PUERTO', 'TARJETA', 'CORTE_LUZ', 'OLT_SIN_RESPUESTA'];

const entero = (v, def, min, max) => { const n = parseInt(v, 10); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def; };
const fecha = (v, fin = false) => { if (!v) return null; const d = fin ? finDiaPeru(v) : inicioDiaPeru(v); return d && !Number.isNaN(d.getTime()) ? d : null; };
const nombreUsuario = (u) => [u.nombre, u.apellido].filter(Boolean).join(' ') || u.email || u.id;

// Carga la OLT respetando la sede del ADMIN (igual que snmp.controller). Devuelve la OLT CANÓNICA del grupo
// físico: los datos de monitoreo (estados, eventos, alertas) se guardan una sola vez bajo ella.
const cargarOlt = async (req, res) => {
  const { rol, sedeId } = req.usuario;
  const olt = await prisma.olt.findUnique({ where: { id: req.params.id }, include: { modelo: true, sede: { select: { id: true, nombre: true } } } });
  if (!olt || (rol === 'ADMIN' && olt.sedeId !== sedeId) || !puedeVer(await sedesVisibles(req), olt.sedeId)) { res.status(404).json({ error: 'OLT no encontrada' }); return null; }
  return OC.canonicaDe(olt);
};

// Filtro de OLTs permitidas (ADMIN: las de su sede; NOC con sectores: las de las sedes de sus sectores; y en
// ambos casos todas las hermanas de la misma OLT física, porque los datos viven bajo la canónica aunque esté
// registrada en otra sede)
const filtroOlts = async (req) => {
  const visibles = await sedesVisibles(req);
  if (req.usuario.rol !== 'ADMIN' && visibles === null) return null;
  const sedeWhere = req.usuario.rol === 'ADMIN' ? { sedeId: req.usuario.sedeId } : { sedeId: { in: visibles } };
  const olts = await prisma.olt.findMany({ where: sedeWhere, select: { id: true } });
  const grupos = await Promise.all(olts.map(o => OC.resolver(o.id)));
  return [...new Set([...olts.map(o => o.id), ...grupos.flatMap(g => g.ids)])];
};

// Todos los ids de la misma OLT física (para filtrar por un oltId pedido)
const idsDelGrupo = async (oltId) => (await OC.resolver(oltId)).ids;

const formatearAlerta = (a, olts, sedes = []) => {
  const o = olts.get(a.oltId);
  return {
    id: a.id, oltId: a.oltId, oltNombre: o?.nombre || null, sedeId: o?.sedeId || null,
    sedeNombre: sedes.length > 1 ? sedes.map(s => s.nombre).join(', ') : (o?.sede?.nombre || null), sedes,
    tipo: a.tipo, slot: a.slot, puerto: a.puerto, cantidad: a.cantidad, detalle: a.detalle, mensaje: a.mensaje,
    creadaEn: a.creadaEn, resueltaEn: a.resueltaEn, activa: !a.resueltaEn, vistaPor: a.vistaPor, vistaEn: a.vistaEn,
  };
};

const mapaOlts = async (ids) => new Map((await prisma.olt.findMany({
  where: { id: { in: [...new Set(ids)] } }, select: { id: true, nombre: true, sedeId: true, sede: { select: { nombre: true } } },
})).map(o => [o.id, o]));

// ── Configuración ─────────────────────────────────────────────
// GET /api/olt/monitoreo/config
const obtenerConfig = async (req, res, next) => {
  try { res.json(await svc.leerConfig({ fresco: true })); } catch (err) { next(err); }
};
// PUT /api/olt/monitoreo/config (SUPERADMIN)
const guardarConfig = async (req, res, next) => {
  try {
    const v = L.validarConfig(req.body, await svc.leerConfig({ fresco: true }));
    if (!v.ok) return res.status(400).json({ error: v.error });
    res.json(await svc.guardarConfig(v.valor, req.usuario.email || req.usuario.id));
  } catch (err) { next(err); }
};

// ── WhatsApp (Evolution API, SUPERADMIN) ──────────────────────
// GET /api/olt/monitoreo/whatsapp
const whatsappEstado = (req, res) => res.json(WA.estado());
// POST /api/olt/monitoreo/whatsapp/probar
const whatsappProbar = async (req, res, next) => {
  try {
    if (!WA.configurado()) return res.status(400).json({ error: 'WhatsApp no está configurado en el servidor (EVOLUTION_API_URL, EVOLUTION_API_KEY, EVOLUTION_INSTANCIA, WHATSAPP_DESTINOS)' });
    res.json({ resultados: await WA.enviarWhatsApp('Prueba de alertas Enet-Fiber ✅') });
  } catch (err) { next(err); }
};
// GET /api/olt/monitoreo/whatsapp/grupos
const whatsappGrupos = async (req, res, next) => {
  try { res.json(await WA.listarGrupos()); }
  catch (err) { if (err.status) return res.status(err.status).json({ error: err.message }); next(err); }
};

// ── Alertas ───────────────────────────────────────────────────
// GET /api/olt/monitoreo/alertas?estado=activas|todas&oltId&tipo&desde&hasta&page&pageSize
const listarAlertas = async (req, res, next) => {
  try {
    const { estado = 'activas', oltId, tipo } = req.query;
    const page = entero(req.query.page, 1, 1, 100000);
    const pageSize = entero(req.query.pageSize, 25, 1, 100);
    const permitidas = await filtroOlts(req);
    const desde = fecha(req.query.desde), hasta = fecha(req.query.hasta, true);
    const where = {
      ...(estado !== 'todas' && { resueltaEn: null }),
      ...(oltId && { oltId: { in: await idsDelGrupo(oltId) } }),
      ...(permitidas && { oltId: oltId ? { in: (await idsDelGrupo(oltId)).filter(i => permitidas.includes(i)) } : { in: permitidas } }),
      // Sin tipo: "OLT sin respuesta" queda fuera (tiene su propia pestaña, se pide con tipo=OLT_SIN_RESPUESTA)
      ...(TIPOS.includes(tipo) ? { tipo } : { tipo: { notIn: L.TIPOS_SOLO_CONEXION } }),
      ...((desde || hasta) && { creadaEn: { ...(desde && { gte: desde }), ...(hasta && { lte: hasta }) } }),
    };
    const [total, filas] = await Promise.all([
      prisma.oltAlerta.count({ where }),
      prisma.oltAlerta.findMany({ where, orderBy: { creadaEn: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
    ]);
    const olts = await mapaOlts(filas.map(f => f.oltId));
    const sedes = new Map(await Promise.all([...new Set(filas.map(f => f.oltId))].map(async id => [id, (await OC.resolver(id)).sedes])));
    res.json({ total, page, pageSize, items: filas.map(f => formatearAlerta(f, olts, sedes.get(f.oltId))) });
  } catch (err) { next(err); }
};

// GET /api/olt/monitoreo/alertas/resumen
const resumenAlertas = async (req, res, next) => {
  try {
    const permitidas = await filtroOlts(req);
    const where = { resueltaEn: null, ...(permitidas && { oltId: { in: permitidas } }) };
    const grupos = await prisma.oltAlerta.groupBy({ by: ['tipo'], where, _count: { _all: true } });
    const porTipo = Object.fromEntries(TIPOS.map(t => [t, 0]));
    for (const g of grupos) porTipo[g.tipo] = g._count._all;
    // activas y sinVer (badge y aviso) no cuentan "OLT sin respuesta"; sinRespuesta alimenta la pestaña Conexión SNMP
    const sinVer = await prisma.oltAlerta.count({ where: { ...where, vistaEn: null, tipo: { notIn: L.TIPOS_SOLO_CONEXION } } });
    const activas = Object.entries(porTipo).filter(([t]) => L.generaNotificacion(t)).reduce((a, [, n]) => a + n, 0);
    res.json({ activas, sinVer, porTipo, sinRespuesta: porTipo.OLT_SIN_RESPUESTA });
  } catch (err) { next(err); }
};

const cargarAlerta = async (req, res) => {
  const a = await prisma.oltAlerta.findUnique({ where: { id: req.params.id } });
  if (!a) { res.status(404).json({ error: 'Alerta no encontrada' }); return null; }
  const permitidas = await filtroOlts(req);
  if (permitidas && !permitidas.includes(a.oltId)) { res.status(404).json({ error: 'Alerta no encontrada' }); return null; }
  return a;
};

// PATCH /api/olt/monitoreo/alertas/:id/vista
const marcarVista = async (req, res, next) => {
  try {
    const a = await cargarAlerta(req, res); if (!a) return;
    const act = a.vistaEn ? a : await prisma.oltAlerta.update({ where: { id: a.id }, data: { vistaPor: nombreUsuario(req.usuario), vistaEn: new Date() } });
    res.json(formatearAlerta(act, await mapaOlts([act.oltId]), (await OC.resolver(act.oltId)).sedes));
  } catch (err) { next(err); }
};

// PATCH /api/olt/monitoreo/alertas/:id/resolver
const resolverAlerta = async (req, res, next) => {
  try {
    const a = await cargarAlerta(req, res); if (!a) return;
    const act = a.resueltaEn ? a : await prisma.oltAlerta.update({
      where: { id: a.id },
      data: { resueltaEn: new Date(), ...(a.vistaEn ? {} : { vistaPor: nombreUsuario(req.usuario), vistaEn: new Date() }) },
    });
    res.json(formatearAlerta(act, await mapaOlts([act.oltId]), (await OC.resolver(act.oltId)).sedes));
  } catch (err) { next(err); }
};

// ── Eventos e historial ───────────────────────────────────────
const formatearEvento = (e) => ({
  id: e.id, puerto: e.puerto, onuId: e.onuId, serie: e.serie, nombre: e.nombre,
  estadoAnterior: e.estadoAnterior, estadoNuevo: e.estadoNuevo, ocurridoEn: e.ocurridoEn, origen: e.origen,
});

// GET /api/olt/:id/monitoreo/eventos?puerto=&onuId=&desde=&hasta=&limit=
const eventos = async (req, res, next) => {
  try {
    const olt = await cargarOlt(req, res); if (!olt) return;
    const hasta = fecha(req.query.hasta, true) || new Date();
    const desde = fecha(req.query.desde) || new Date(hasta.getTime() - 7 * DIA);
    const limit = entero(req.query.limit, 500, 1, 2000);
    const where = {
      oltId: olt.id, ocurridoEn: { gte: desde, lte: hasta },
      ...(req.query.puerto && { puerto: String(req.query.puerto) }),
      ...(req.query.onuId !== undefined && req.query.onuId !== '' && { onuId: entero(req.query.onuId, -1, -1, 1e9) }),
    };
    const [total, filas] = await Promise.all([
      prisma.onuEvento.count({ where }),
      prisma.onuEvento.findMany({ where, orderBy: { ocurridoEn: 'desc' }, take: limit }),
    ]);
    res.json({ olt: { id: olt.id, nombre: olt.nombre }, desde, hasta, total, items: filas.map(formatearEvento) });
  } catch (err) { next(err); }
};

// GET /api/olt/:id/monitoreo/onu/:slot/:puerto/:onuId/historial?dias=7
const historialOnu = async (req, res, next) => {
  try {
    const olt = await cargarOlt(req, res); if (!olt) return;
    const slot = entero(req.params.slot, -1, 0, 255), pon = entero(req.params.puerto, -1, 0, 255), onuId = entero(req.params.onuId, -1, 0, 1e9);
    if (slot < 0 || pon < 0 || onuId < 0) return res.status(400).json({ error: 'Slot, puerto u ONU inválidos' });
    const puerto = `1/${slot}/${pon}`;
    const dias = entero(req.query.dias, 7, 1, 365);
    const hasta = new Date();
    const desde = new Date(hasta.getTime() - dias * DIA);
    const [actual, evs] = await Promise.all([
      prisma.onuEstadoActual.findUnique({ where: { oltId_puerto_onuId: { oltId: olt.id, puerto, onuId } } }),
      prisma.onuEvento.findMany({ where: { oltId: olt.id, puerto, onuId, ocurridoEn: { gte: desde, lte: hasta } }, orderBy: { ocurridoEn: 'asc' } }),
    ]);
    if (!actual && !evs.length) return res.status(404).json({ error: 'Sin datos de monitoreo para esta ONU' });
    const ult = evs.at(-1);
    res.json({
      olt: { id: olt.id, nombre: olt.nombre }, puerto, onuId,
      serie: actual?.serie || ult?.serie || null, nombre: actual?.nombre || ult?.nombre || null,
      actual: actual ? { estado: actual.estado, desde: actual.desde, actualizadoEn: actual.actualizadoEn } : null,
      dias, desde, hasta,
      eventos: evs.map(formatearEvento).reverse(),
      segmentos: L.armarSegmentos({ eventos: evs, actual, desde, hasta }),
      caidas: L.contarCaidas(evs),
    });
  } catch (err) { next(err); }
};

// GET /api/olt/:id/monitoreo/estado-actual → desde cuándo está cada ONU en su estado actual
const estadoActual = async (req, res, next) => {
  try {
    const olt = await cargarOlt(req, res); if (!olt) return;
    const filas = await prisma.onuEstadoActual.findMany({ where: { oltId: olt.id }, select: { puerto: true, onuId: true, estado: true, desde: true } });
    res.json({ items: filas });
  } catch (err) { next(err); }
};

// ── Caídas ────────────────────────────────────────────────────
// GET /api/olt/:id/monitoreo/caidas?desde&hasta&horas=24&puerto&tipo=LOS|DyingGasp|OffLine&soloActivas=1
const caidas = async (req, res, next) => {
  try {
    const olt = await cargarOlt(req, res); if (!olt) return;
    const ahora = new Date();
    let hasta = fecha(req.query.hasta, true), desde = fecha(req.query.desde);
    if (!desde && !hasta) {
      hasta = ahora; desde = new Date(ahora.getTime() - entero(req.query.horas, 24, 1, 24 * 90) * 3600 * 1000);
    } else {
      hasta = hasta || ahora; desde = desde || new Date(hasta.getTime() - DIA);
    }
    const puerto = req.query.puerto ? String(req.query.puerto) : null;
    const tipo = ['LOS', 'DyingGasp', 'OffLine'].includes(req.query.tipo) ? req.query.tipo : null;
    const soloActivas = ['1', 'true'].includes(String(req.query.soloActivas));
    const EST_OK = [C.SINCRONIZANDO, 'working'].flat();

    const [filas, recups, actuales, alertas] = await Promise.all([
      prisma.onuEvento.findMany({
        where: {
          oltId: olt.id, ocurridoEn: { gte: desde, lte: hasta },
          estadoAnterior: { in: EST_OK }, estadoNuevo: tipo ? tipo : { notIn: EST_OK },
          ...(puerto && { puerto }),
        },
        orderBy: { ocurridoEn: 'desc' }, take: 5000,
      }),
      prisma.onuEvento.findMany({
        where: { oltId: olt.id, ocurridoEn: { gt: desde }, estadoNuevo: 'working', ...(puerto && { puerto }) },
        select: { puerto: true, onuId: true, ocurridoEn: true },
      }),
      prisma.onuEstadoActual.findMany({ where: { oltId: olt.id, ...(puerto && { puerto }) }, select: { puerto: true, onuId: true, estado: true } }),
      prisma.oltAlerta.findMany({
        where: { oltId: olt.id, creadaEn: { gte: new Date(desde.getTime() - 15 * 60000), lte: new Date(hasta.getTime() + 15 * 60000) }, ...(puerto && { puerto }) },
        select: { id: true, puerto: true, creadaEn: true, detalle: true },
      }),
    ]);
    const lista = filas.filter(C.esCaida);
    const clientes = await snmp.clientesPorSerie(lista.map(f => f.serie));
    const recupera = C.emparejarRecuperaciones(lista, recups);
    const estadoActual = new Map(actuales.map(a => [C.claveOnu(a.puerto, a.onuId), a.estado]));

    let items = lista.map(f => {
      const recuperadaEn = recupera.get(f.id);
      const actual = estadoActual.get(C.claveOnu(f.puerto, f.onuId)) || null;
      const sigueCaida = !recuperadaEn && !!actual && actual !== 'working';
      return {
        id: f.id, ocurridoEn: f.ocurridoEn, puerto: f.puerto, slot: Number(f.puerto.split('/')[1]), onuId: f.onuId,
        serie: f.serie, nombre: f.nombre,
        cliente: f.serie ? (clientes.get(String(f.serie).toUpperCase()) || null) : null,
        estadoAnterior: f.estadoAnterior, estadoNuevo: f.estadoNuevo,
        recuperadaEn: recuperadaEn || null, duracionMin: C.duracionMin(f.ocurridoEn, recuperadaEn, sigueCaida, ahora),
        sigueCaida, estadoActual: actual, origen: f.origen, alertaId: C.buscarAlerta(f, alertas),
      };
    });
    if (soloActivas) items = items.filter(i => i.sigueCaida);
    res.json({
      olt: { id: olt.id, nombre: olt.nombre, sede: olt.sede?.nombre || null }, desde, hasta, total: items.length, items,
      porHora: C.porHora(items, desde, hasta < ahora ? hasta : ahora), grupos: C.agruparPorPuerto(items),
    });
  } catch (err) { next(err); }
};

// ── Gráficos ──────────────────────────────────────────────────
// GET /api/olt/:id/monitoreo/graficos?dias=1|7|30&puerto=
const graficos = async (req, res, next) => {
  try {
    const olt = await cargarOlt(req, res); if (!olt) return;
    const dias = [1, 7, 30].includes(Number(req.query.dias)) ? Number(req.query.dias) : 1;
    const puerto = req.query.puerto ? String(req.query.puerto) : null;
    const desde = new Date(Date.now() - dias * DIA);
    const porHora = dias > 1;

    // Por lectura: suma de los puertos. Si dias > 1, promedio de las lecturas de cada hora.
    const filas = await prisma.$queryRaw`
      SELECT t, ROUND(AVG(total))::int AS total, ROUND(AVG(working))::int AS working, ROUND(AVG(los))::int AS los,
             ROUND(AVG(dying))::int AS "dyingGasp", ROUND(AVG(offline))::int AS offline, ROUND(AVG(otros))::int AS otros
      FROM (
        SELECT ${porHora ? Prisma.sql`date_trunc('hour', leido_en)` : Prisma.sql`leido_en`} AS t, leido_en,
               SUM(total) AS total, SUM(working) AS working, SUM(los) AS los, SUM(dying_gasp) AS dying, SUM(offline) AS offline, SUM(otros) AS otros
        FROM olt_lectura_resumen
        WHERE olt_id = ${olt.id} AND leido_en >= ${desde} AND (${puerto}::text IS NULL OR puerto = ${puerto})
        GROUP BY leido_en
      ) x GROUP BY t ORDER BY t`;
    const caidas = await prisma.$queryRaw`
      SELECT date_trunc('hour', ocurrido_en) AS t, COUNT(*)::int AS cantidad
      FROM onu_eventos
      WHERE olt_id = ${olt.id} AND ocurrido_en >= ${desde} AND estado_anterior = 'working' AND estado_nuevo <> 'working'
        AND (${puerto}::text IS NULL OR puerto = ${puerto})
      GROUP BY 1 ORDER BY 1`;
    res.json({ olt: { id: olt.id, nombre: olt.nombre }, dias, puerto, agrupacion: porHora ? 'hora' : 'lectura', desde, serie: filas, caidas });
  } catch (err) { next(err); }
};

// ── Leer ahora ────────────────────────────────────────────────
// POST /api/olt/:id/monitoreo/leer-ahora
const leerAhora = async (req, res, next) => {
  try {
    const olt = await cargarOlt(req, res); if (!olt) return;
    const r = await svc.leerYProcesar(olt, 'lectura', { limitar: true, contarFallo: false });
    if (r.omitida) return res.status(429).json({ error: r.motivo, codigo: 'demasiado_pronto' });
    res.json(r);
  } catch (err) {
    if (err && err.codigo) return res.status(err.status || 500).json({ error: err.message, codigo: err.codigo });
    next(err);
  }
};

module.exports = { obtenerConfig, guardarConfig, whatsappEstado, whatsappProbar, whatsappGrupos, listarAlertas, resumenAlertas, marcarVista, resolverAlerta, eventos, historialOnu, estadoActual, caidas, graficos, leerAhora };
