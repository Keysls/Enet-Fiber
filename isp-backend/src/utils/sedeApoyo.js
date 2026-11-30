const prisma = require('./prisma');

// Si la tabla sedes_apoyo aún no existe (código desplegado antes de correr
// prisma/sql/20261027_sede_apoyo.sql), se trata como "sin vínculos" para que
// el sistema siga funcionando igual que antes en vez de fallar.
const tablaNoExiste = (err) => err?.code === 'P2021' || /sedes_apoyo/.test(err?.message || '') && /does not exist|no existe/i.test(err?.message || '');

async function sinTabla(promesa, porDefecto) {
  try {
    return await promesa;
  } catch (err) {
    if (tablaNoExiste(err)) return porDefecto;
    throw err;
  }
}

// Sedes cuyas órdenes pueden atender los técnicos de `sedeId`:
// la propia primero y luego las que apoya (ej. Nueva Cajamarca → Naranjillo, Soritor).
// El apoyo no es transitivo ni obligatoriamente recíproco: A→B no implica B→A
// (pueden apoyarse mutuamente si se configuran los dos), ni A→C si B→C.
async function sedesQueAtiende(sedeId) {
  if (!sedeId) return [];
  const apoyos = await sinTabla(prisma.sedeApoyo.findMany({
    where:   { sedeId },
    select:  { sedeApoyadaId: true },
    orderBy: { createdAt: 'asc' },
  }), []);
  return [sedeId, ...apoyos.map(a => a.sedeApoyadaId)];
}

// Filtro Prisma por sede para listados. Sin sedes apoyadas devuelve `sedeId` tal cual,
// para que las sedes sin vínculo (o un usuario sin sede) filtren exactamente como antes.
async function filtroSedes(sedeId) {
  const sedes = await sedesQueAtiende(sedeId);
  return sedes.length > 1 ? { in: sedes } : sedeId;
}

// ¿Un técnico (o admin) de `sedeUsuarioId` puede atender una orden de `sedeOrdenId`?
// Misma regla de siempre (sedes iguales) más las sedes apoyadas.
async function puedeAtender(sedeUsuarioId, sedeOrdenId) {
  if (sedeUsuarioId === sedeOrdenId) return true;
  if (!sedeUsuarioId || !sedeOrdenId) return false;
  const apoyo = await sinTabla(prisma.sedeApoyo.findUnique({
    where:  { sedeId_sedeApoyadaId: { sedeId: sedeUsuarioId, sedeApoyadaId: sedeOrdenId } },
    select: { sedeId: true },
  }), null);
  return !!apoyo;
}

// Sedes que apoya cada una de `sedeIds`: { [sedeId]: [{ id, nombre }] }
async function apoyosDeSedes(sedeIds) {
  const apoyos = await sinTabla(prisma.sedeApoyo.findMany({
    where:   { sedeId: { in: sedeIds } },
    select:  { sedeId: true, sedeApoyada: { select: { id: true, nombre: true } } },
    orderBy: { createdAt: 'asc' },
  }), []);
  const porSede = Object.fromEntries(sedeIds.map(id => [id, []]));
  for (const a of apoyos) porSede[a.sedeId].push(a.sedeApoyada);
  return porSede;
}

// ── Técnico que también trabaja en otras sedes (prisma/sql/20261201_tecnico_multisede.sql) ──
// La sede base sigue siendo usuarios.sedeId (= tecnicos.sedeId). Las sedes extra NO son
// transitivas: el técnico atiende su base + lo que su base apoya + sus sedes extra, pero no lo
// que apoyan las sedes extra.
//
// La tabla se revisa con to_regclass ANTES de leer (como utils/traspasos.js): dentro de una
// transacción un "tabla no existe" la aborta. Sin tabla, nadie tiene sedes extra.
let existeExtra = null;
let revisadaExtra = 0;

async function tablaSedesExtra() {
  if (existeExtra === true) return true;
  if (existeExtra === false && Date.now() - revisadaExtra < 60_000) return false;
  try {
    const [r] = await prisma.$queryRaw`SELECT to_regclass('public.tecnico_sedes_extra') IS NOT NULL AS ok`;
    existeExtra = !!r?.ok;
  } catch {
    existeExtra = false;
  }
  revisadaExtra = Date.now();
  return existeExtra;
}

// Sede base de un técnico: { id, sedeId, usuario?: { sedeId } }
const sedeBaseDe = (t) => t?.usuario?.sedeId ?? t?.sedeId ?? null;

// Sedes extra ACTIVAS de un técnico (ids), en orden de alta. [] si no hay tabla.
async function sedesExtraDe(tecnicoId, db = prisma) {
  if (!tecnicoId || !(await tablaSedesExtra())) return [];
  const filas = await db.tecnicoSedeExtra.findMany({
    where:   { tecnicoId, sede: { activo: true } },
    select:  { sedeId: true },
    orderBy: { createdAt: 'asc' },
  });
  return filas.map(f => f.sedeId);
}

// Sedes extra de varios técnicos: { [tecnicoId]: [{ id, nombre }] }
async function sedesExtraDeVarios(tecnicoIds, db = prisma) {
  const porTec = {};
  if (!tecnicoIds?.length || !(await tablaSedesExtra())) return porTec;
  const filas = await db.tecnicoSedeExtra.findMany({
    where:   { tecnicoId: { in: tecnicoIds }, sede: { activo: true } },
    select:  { tecnicoId: true, sede: { select: { id: true, nombre: true } } },
    orderBy: { createdAt: 'asc' },
  });
  for (const f of filas) (porTec[f.tecnicoId] ||= []).push(f.sede);
  return porTec;
}

// [base, ...extra] sin duplicados
async function sedesDelTecnico(tecnico, db = prisma) {
  const extra = await sedesExtraDe(tecnico.id, db);
  return [...new Set([sedeBaseDe(tecnico), ...extra].filter(Boolean))];
}

// ¿Trabaja en esa sede como propia o extra? (asignarle material, importar Excel, planta externa)
async function tecnicoTrabajaEn(tecnico, sedeId, db = prisma) {
  if (!sedeId) return false;
  if (sedeBaseDe(tecnico) === sedeId) return true;
  return (await sedesExtraDe(tecnico.id, db)).includes(sedeId);
}

// ¿Puede atender una orden de esa sede? base + apoyadas por su base + extra (no transitivo).
async function tecnicoPuedeAtender(tecnico, sedeOrdenId, db = prisma) {
  if (await puedeAtender(sedeBaseDe(tecnico), sedeOrdenId)) return true;
  return (await sedesExtraDe(tecnico.id, db)).includes(sedeOrdenId);
}

// Sedes cuyas órdenes libres ve el técnico: sedesQueAtiende(base) ∪ extra
async function sedesPoolTecnico(tecnico) {
  const [atiende, extra] = await Promise.all([sedesQueAtiende(sedeBaseDe(tecnico)), sedesExtraDe(tecnico.id)]);
  return [...new Set([...atiende, ...extra])];
}

// Todas las sedes que atiende el técnico (para el panel): igual que el pool
const sedesAtiendeTecnico = sedesPoolTecnico;

// Técnicos de OTRA sede que el panel de `sedeId` también ve:
//  - sede extra activa → { soloMaterial: false }
//  - ya no es sede extra pero todavía tiene material de esta sede → { soloMaterial: true }
// Devuelve Map<tecnicoId, { soloMaterial }>
async function visitantesDeSede(sedeId) {
  const mapa = new Map();
  if (!sedeId) return mapa;
  if (await tablaSedesExtra()) {
    const extra = await prisma.tecnicoSedeExtra.findMany({
      where:  { sedeId, tecnico: { activo: true, usuario: { sedeId: { not: sedeId } } } },
      select: { tecnicoId: true },
    });
    for (const e of extra) mapa.set(e.tecnicoId, { soloMaterial: false });
  }
  // Con material de esta sede en mano (para poder recibir su devolución)
  const { tecnicosConMaterialDeSede } = require('./inventarioSedes');
  for (const id of await tecnicosConMaterialDeSede(sedeId)) {
    if (!mapa.has(id)) mapa.set(id, { soloMaterial: true });
  }
  return mapa;
}

// ¿Puede este usuario del panel (ADMIN/SUPERVISOR/SECRETARIA de una sede) ver al técnico?
// Los roles sin sede propia (SUPERADMIN, OPERADOR_NOC, GERENTE) siempre pueden.
async function puedeVerTecnico(usuario, tecnico) {
  if (!['ADMIN', 'SECRETARIA', 'SUPERVISOR'].includes(usuario.rol)) return true;
  if (sedeBaseDe(tecnico) === usuario.sedeId) return true;
  return (await visitantesDeSede(usuario.sedeId)).has(tecnico.id);
}

module.exports = {
  sedesQueAtiende, filtroSedes, puedeAtender, apoyosDeSedes, tablaNoExiste,
  tablaSedesExtra, sedeBaseDe, sedesExtraDe, sedesExtraDeVarios, sedesDelTecnico,
  tecnicoTrabajaEn, tecnicoPuedeAtender, sedesPoolTecnico, sedesAtiendeTecnico,
  visitantesDeSede, puedeVerTecnico,
};
