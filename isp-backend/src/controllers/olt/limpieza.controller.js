// src/controllers/olt/limpieza.controller.js
// Panel Monitoreo OLT: limpiar ONUs caídas (vista previa, ejecución, historial y propuestas del aviso automático).
// Todas las rutas son para SUPERADMIN y OPERADOR_NOC (ver olt.routes.js).

const svc = require('./limpieza.service');
const mon = require('./monitoreo.service');
const X   = require('./limpieza.logica');
const { sedesVisibles } = require('../../utils/sectores');

const TIMEOUT_EJECUCION_MS = 40 * 60 * 1000; // puede tardar (una sesión SSH por ONU)

const horasDe = (v, def) => {
  if (v === undefined || v === '' || v === null) return def;
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 && n <= 8760 ? n : null;
};

// Valida y limpia [{oltId, puerto, onuId}]
const validarSeleccion = (sel) => {
  if (!Array.isArray(sel) || !sel.length) return { error: 'Selecciona al menos una ONU' };
  if (sel.length > X.MAX_SELECCION) return { error: `Máximo ${X.MAX_SELECCION} ONUs por limpieza` };
  const lista = [];
  for (const s of sel) {
    if (!s || typeof s.oltId !== 'string' || !s.oltId || !X.partirPuerto(s.puerto) || !X.entero255(s.onuId))
      return { error: 'La selección contiene ONUs no válidas' };
    lista.push({ oltId: s.oltId, puerto: s.puerto, onuId: s.onuId });
  }
  return { lista };
};

const responderError = (err, res, next) => {
  if (err?.codigo && err.status) return res.status(err.status).json({ error: err.message, codigo: err.codigo });
  next(err);
};

// GET /api/olt/limpieza/vista-previa?oltId=&horas=
const vistaPrevia = async (req, res, next) => {
  try {
    const cfg = await mon.leerConfig();
    const horasMin = horasDe(req.query.horas, cfg.limpiezaHorasMin);
    if (horasMin == null) return res.status(400).json({ error: 'Las horas deben ser un entero entre 1 y 8760' });
    res.json(await svc.vistaPrevia(req.query.oltId ? String(req.query.oltId) : null, { horasMin, visibles: await sedesVisibles(req) }));
  } catch (err) { next(err); }
};

// POST /api/olt/limpieza/ejecutar { seleccion, horas }
const ejecutar = async (req, res, next) => {
  try {
    const v = validarSeleccion(req.body?.seleccion);
    if (v.error) return res.status(400).json({ error: v.error });
    const cfg = await mon.leerConfig();
    const horasMin = horasDe(req.body?.horas, cfg.limpiezaHorasMin);
    if (horasMin == null) return res.status(400).json({ error: 'Las horas deben ser un entero entre 1 y 8760' });
    req.setTimeout?.(TIMEOUT_EJECUCION_MS); res.setTimeout?.(TIMEOUT_EJECUCION_MS);
    res.json(await svc.ejecutarLimpieza({ seleccion: v.lista, automatica: false, usuarioId: req.usuario.id, ip: req.ip, horasMin, visibles: await sedesVisibles(req) }));
  } catch (err) { responderError(err, res, next); }
};

// GET /api/olt/limpieza/historial?oltId=&page=
const historial = async (req, res, next) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    res.json(await svc.historial({ oltId: req.query.oltId ? String(req.query.oltId) : null, page, visibles: await sedesVisibles(req) }));
  } catch (err) { next(err); }
};

// GET /api/olt/limpieza/propuesta  → { propuesta | null, enCurso }
// La propuesta automática es de toda la empresa: un NOC con sectores asignados no la ve (ni la resuelve).
const propuesta = async (req, res, next) => {
  try {
    if (await sedesVisibles(req)) return res.json({ propuesta: null, enCurso: svc.estaEnCurso() });
    res.json({ propuesta: await svc.propuestaPendiente(), enCurso: svc.estaEnCurso() });
  } catch (err) { next(err); }
};

// POST /api/olt/limpieza/propuesta/:id/autorizar { seleccion }
const autorizar = async (req, res, next) => {
  try {
    if (await sedesVisibles(req)) return res.status(403).json({ error: 'Solo un operador sin sectores asignados puede autorizar la propuesta general' });
    const v = validarSeleccion(req.body?.seleccion);
    if (v.error) return res.status(400).json({ error: v.error });
    req.setTimeout?.(TIMEOUT_EJECUCION_MS); res.setTimeout?.(TIMEOUT_EJECUCION_MS);
    res.json(await svc.autorizarPropuesta(req.params.id, { seleccion: v.lista, usuarioId: req.usuario.id, ip: req.ip }));
  } catch (err) { responderError(err, res, next); }
};

// POST /api/olt/limpieza/propuesta/:id/rechazar
const rechazar = async (req, res, next) => {
  try {
    if (await sedesVisibles(req)) return res.status(403).json({ error: 'Solo un operador sin sectores asignados puede rechazar la propuesta general' });
    res.json(await svc.rechazarPropuesta(req.params.id, { usuarioId: req.usuario.id, ip: req.ip }));
  } catch (err) { responderError(err, res, next); }
};

module.exports = { vistaPrevia, ejecutar, historial, propuesta, autorizar, rechazar };
