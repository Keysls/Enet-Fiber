// src/utils/sectores.js
// Sectores: la empresa se divide en sectores y cada sede pertenece a uno. Un operador NOC puede tener uno o
// varios sectores y solo ve los datos de las sedes de esos sectores. Sin ningún sector ve todo (como antes).
// SUPERADMIN y GERENTE siempre ven todo. Los demás roles conservan su lógica de sede actual (aquí: sin restricción).

const prisma = require('./prisma');

// Pura (sin BD): devuelve null si no hay restricción, o el arreglo de sedeIds visibles.
//   rol        rol del usuario
//   sectorIds  ids de sector asignados al usuario
//   sedes      [{ id, sectorId }] (las sedes de la empresa)
const calcularSedesVisibles = (rol, sectorIds, sedes) => {
  if (rol !== 'OPERADOR_NOC') return null;
  const mios = new Set(sectorIds || []);
  if (mios.size === 0) return null;
  return (sedes || []).filter(s => s.sectorId && mios.has(s.sectorId)).map(s => s.id);
};

// null = sin restricción; arreglo (posiblemente vacío) = solo esas sedes. Se guarda en req.
const sedesVisibles = async (req) => {
  if (req._sedesVisibles !== undefined) return req._sedesVisibles;
  const u = req.usuario;
  let r = null;
  if (u && u.rol === 'OPERADOR_NOC') {
    const filas = await prisma.usuarioSector.findMany({ where: { usuarioId: u.id }, select: { sectorId: true } });
    const sectorIds = filas.map(f => f.sectorId);
    if (sectorIds.length) {
      const sedes = await prisma.sede.findMany({ where: { sectorId: { in: sectorIds } }, select: { id: true, sectorId: true } });
      r = calcularSedesVisibles(u.rol, sectorIds, sedes);
    }
  }
  req._sedesVisibles = r;
  return r;
};

const esRestringido = async (req) => (await sedesVisibles(req)) !== null;

// ¿Puede ver datos de esta sede? (sedeId null/undefined: solo si no está restringido)
const puedeVer = (visibles, sedeId) => visibles === null || (!!sedeId && visibles.includes(sedeId));
const puedeVerSede = async (req, sedeId) => puedeVer(await sedesVisibles(req), sedeId);

// Fragmento `where` de Prisma para un campo de sede: {} si no hay restricción.
const filtroSede = (visibles, campo = 'sedeId') => (visibles === null ? {} : { [campo]: { in: visibles } });

// Combina un ?sedeId= opcional con las sedes visibles. Devuelve:
//   undefined → sin filtro; arreglo → filtrar por sedeId IN arreglo (vacío = nada).
const sedesEfectivas = (visibles, sedePedida) => {
  if (visibles === null) return sedePedida ? [sedePedida] : undefined;
  if (sedePedida) return visibles.includes(sedePedida) ? [sedePedida] : [];
  return visibles;
};

// Fragmento `where` { sedeId } combinando un ?sedeId= opcional con las sedes visibles (mismo campo que el original:
// sin restricción queda { sedeId } o {}; con restricción { sedeId: { in: [...] } }, vacío si la pedida no es visible).
const filtroSedePedida = (visibles, sedePedida, campo = 'sedeId') => {
  if (visibles === null) return sedePedida ? { [campo]: sedePedida } : {};
  return { [campo]: { in: sedesEfectivas(visibles, sedePedida) } };
};

// Responde 403 y devuelve true si la sede no es visible para el usuario (para endpoints de un solo registro).
const denegarSede = async (req, res, sedeId, mensaje = 'No tienes acceso a este registro') => {
  if (await puedeVerSede(req, sedeId)) return false;
  res.status(403).json({ error: mensaje });
  return true;
};

// select de Prisma para traer los sectores de un usuario, y su aplanado a [{ id, nombre }] ordenado por `orden`
const SELECT_SECTORES = { select: { sector: { select: { id: true, nombre: true, orden: true } } } };
const aplanarSectores = (u) => u && ({
  ...u,
  sectores: (u.sectores || []).map(f => f.sector).sort((a, b) => a.orden - b.orden).map(({ id, nombre }) => ({ id, nombre })),
});

// Valida una lista de ids de sector: arreglo de textos, sin repetidos, todos existentes. → { ids } | { error }
const validarSectorIds = async (sectorIds) => {
  if (!Array.isArray(sectorIds) || sectorIds.some(id => typeof id !== 'string' || !id)) return { error: 'sectorIds debe ser una lista de ids de sector' };
  const ids = [...new Set(sectorIds)];
  if (ids.length) {
    const existentes = await prisma.sector.count({ where: { id: { in: ids } } });
    if (existentes !== ids.length) return { error: 'Alguno de los sectores no existe' };
  }
  return { ids };
};

// Sectores del usuario [{id, nombre}] (para la sesión)
const sectoresDeUsuario = async (usuarioId) => (await prisma.usuarioSector.findMany({
  where: { usuarioId }, select: { sector: { select: { id: true, nombre: true, orden: true } } },
})).map(f => f.sector).sort((a, b) => a.orden - b.orden).map(({ id, nombre }) => ({ id, nombre }));

module.exports = {
  calcularSedesVisibles, sedesVisibles, esRestringido, puedeVer, puedeVerSede, filtroSede, filtroSedePedida, denegarSede, SELECT_SECTORES, aplanarSectores, validarSectorIds, sedesEfectivas, sectoresDeUsuario,
};
