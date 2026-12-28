// src/controllers/sectores.controller.js
// Sectores de la empresa (La Libertad, Nororiente, Alto Mayo, Huallaga) y las sedes de cada uno.

const prisma = require('../utils/prisma');
const { sedesVisibles } = require('../utils/sectores');

// GET /api/sectores — sectores por orden con sus sedes (por nombre).
// Un NOC con sectores asignados solo recibe los suyos (y solo sus sedes).
const listar = async (req, res, next) => {
  try {
    const visibles = await sedesVisibles(req);
    const sectores = await prisma.sector.findMany({
      orderBy: [{ orden: 'asc' }, { nombre: 'asc' }],
      include: { sedes: { select: { id: true, nombre: true }, orderBy: { nombre: 'asc' } } },
    });
    // visibles ya está acotado a las sedes de sus sectores: se queda con los sectores que conservan alguna sede
    // (o con los asignados aunque no tengan sedes)
    let mios = null;
    if (visibles) mios = new Set((await prisma.usuarioSector.findMany({ where: { usuarioId: req.usuario.id }, select: { sectorId: true } })).map(f => f.sectorId));
    res.json(sectores
      .filter(s => !mios || mios.has(s.id))
      .map(s => ({ id: s.id, nombre: s.nombre, orden: s.orden, sedes: s.sedes })));
  } catch (err) { next(err); }
};

// PATCH /api/sectores/:id — solo SUPERADMIN. Body { nombre?, orden? }
const actualizar = async (req, res, next) => {
  try {
    const { nombre, orden } = req.body || {};
    const data = {};
    if (nombre !== undefined) {
      if (typeof nombre !== 'string' || !nombre.trim()) return res.status(400).json({ error: 'El nombre no puede quedar vacío' });
      data.nombre = nombre.trim();
    }
    if (orden !== undefined) {
      if (!Number.isInteger(orden) || orden < 0 || orden > 1000) return res.status(400).json({ error: 'El orden debe ser un entero entre 0 y 1000' });
      data.orden = orden;
    }
    if (!Object.keys(data).length) return res.status(400).json({ error: 'Nada que actualizar' });

    const actual = await prisma.sector.findUnique({ where: { id: req.params.id } });
    if (!actual) return res.status(404).json({ error: 'Sector no encontrado' });
    if (data.nombre && data.nombre !== actual.nombre && await prisma.sector.findUnique({ where: { nombre: data.nombre }, select: { id: true } }))
      return res.status(409).json({ error: 'Ya existe un sector con ese nombre' });

    const act = await prisma.sector.update({ where: { id: actual.id }, data });
    await prisma.logActividad.create({
      data: {
        usuarioId: req.usuario.id, accion: 'ACTUALIZAR_SECTOR', tabla: 'sectores', registroId: actual.id,
        detalles: { antes: { nombre: actual.nombre, orden: actual.orden }, despues: { nombre: act.nombre, orden: act.orden } }, ip: req.ip,
      },
    });
    res.json({ id: act.id, nombre: act.nombre, orden: act.orden });
  } catch (err) { next(err); }
};

module.exports = { listar, actualizar };
