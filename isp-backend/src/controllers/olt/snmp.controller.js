// src/controllers/olt/snmp.controller.js
// Endpoints de monitoreo SNMP (solo lectura). Nunca devuelve la comunidad ni la contraseña.

const prisma  = require('../../utils/prisma');
const service = require('./snmp.service');
const { familiaDeModelo } = require('./snmp.perfiles');
const OC = require('./olt.compartidas');
const { sedesVisibles, puedeVer, filtroSede } = require('../../utils/sectores');

// Carga la OLT respetando la sede del ADMIN (igual que ctrl.listar). Devuelve la OLT CANÓNICA de su grupo físico:
// la misma OLT registrada en varias sedes comparte caché, lectura y datos guardados.
const cargarOlt = async (req, res) => {
  const { rol, sedeId } = req.usuario;
  const olt = await prisma.olt.findUnique({ where: { id: req.params.id }, include: { modelo: true } });
  if (!olt || (rol === 'ADMIN' && olt.sedeId !== sedeId) || !puedeVer(await sedesVisibles(req), olt.sedeId)) {
    res.status(404).json({ error: 'OLT no encontrada' });
    return null;
  }
  return OC.canonicaDe(olt);
};

const responderError = (err, res, next) => {
  if (err && err.codigo) return res.status(err.status || 500).json({ error: err.message, codigo: err.codigo });
  next(err);
};

// GET /api/olt/snmp/olts
const listarOlts = async (req, res, next) => {
  try {
    const { rol, sedeId } = req.usuario;
    const olts = await prisma.olt.findMany({
      // NOC con sectores asignados: solo las OLT de las sedes de sus sectores
      where:   { activo: true, ...(rol === 'ADMIN' ? { sedeId } : {}), ...filtroSede(await sedesVisibles(req)) },
      // sede.sector deja al front agrupar por sector
      include: { modelo: true, sede: { select: { id: true, nombre: true, sector: { select: { id: true, nombre: true, orden: true } } } } },
      orderBy: { nombre: 'asc' },
    });
    // Cada sede ve su registro; canonicaId y sedesCompartidas dejan al front agrupar la OLT física
    const info = await Promise.all(olts.map(o => OC.resolver(o.id)));
    res.json(olts.map((o, i) => ({
      id: o.id, nombre: o.nombre, modelo: o.modelo?.nombre || null,
      familia: familiaDeModelo(o.modelo?.nombre), sede: o.sede,
      canonicaId: info[i].canonicaId, sedesCompartidas: info[i].sedes,
    })));
  } catch (err) { next(err); }
};

// GET /api/olt/:id/snmp/test
const probar = async (req, res, next) => {
  try {
    const olt = await cargarOlt(req, res); if (!olt) return;
    res.json(await service.probar(olt));
  } catch (err) { responderError(err, res, next); }
};

// GET /api/olt/:id/snmp/arbol?refrescar=1
const arbol = async (req, res, next) => {
  try {
    const olt = await cargarOlt(req, res); if (!olt) return;
    // Responde al instante con lo que haya (caché o último estado guardado) y lee la OLT en segundo plano
    res.json(await service.arbolRapido(olt, { refrescar: req.query.refrescar === '1' }));
  } catch (err) { responderError(err, res, next); }
};

// GET /api/olt/:id/snmp/puerto/:slot/:puerto?refrescar=1  → lee solo ese puerto
const puerto = async (req, res, next) => {
  try {
    const olt = await cargarOlt(req, res); if (!olt) return;
    res.json(await service.leerPuerto(olt, req.params.slot, req.params.puerto, { refrescar: req.query.refrescar === '1' }));
  } catch (err) { responderError(err, res, next); }
};

// POST /api/olt/:id/snmp/potencias  → lanza la lectura de Rx/Tx de toda la OLT (ZXAN); es solo lectura SNMP
const potencias = async (req, res, next) => {
  try {
    const olt = await cargarOlt(req, res); if (!olt) return;
    res.json(await service.pedirPotencias(olt));
  } catch (err) { responderError(err, res, next); }
};

// GET /api/olt/:id/snmp/onu/:slot/:puerto/:onuId
const detalleOnu = async (req, res, next) => {
  try {
    const olt = await cargarOlt(req, res); if (!olt) return;
    const { slot, puerto, onuId } = req.params;
    const d = await service.detalleOnu(olt, slot, puerto, onuId, { refrescar: req.query.refrescar === '1' });
    if (!d) return res.status(404).json({ error: 'ONU no encontrada' });
    res.json(d);
  } catch (err) { responderError(err, res, next); }
};

module.exports = { listarOlts, probar, arbol, puerto, potencias, detalleOnu };
