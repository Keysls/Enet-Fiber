// src/controllers/olt/olt.compartidas.js
// Una misma OLT física puede estar registrada en varias sedes (apoyo entre sedes). Para el monitoreo SNMP
// es UNA sola: se identifica por (IP, puerto SNMP). Aquí viven la clave física, la OLT canónica del grupo
// (el registro activo más antiguo) y el mapa en memoria con las sedes donde está registrada.
// Todo el monitoreo (lecturas, caché, estados, eventos, alertas) se guarda bajo el id de la canónica.

const prisma = require('../../utils/prisma');

const CACHE_MAPA_MS = 10 * 1000;

const claveFisica = (olt) => `${String(olt.direccionIp || '').trim().toLowerCase()}:${olt.puertoSnmp || 161}`;

// Orden estable: el más antiguo primero; a igual fecha, por id
const porAntiguedad = (a, b) => (new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()) || String(a.id).localeCompare(String(b.id));

// El registro ACTIVO más antiguo del grupo
const oltCanonica = (grupo) => [...grupo].filter(o => o.activo !== false).sort(porAntiguedad)[0] || null;

// Agrupa OLT (solo activas) por clave física → Map(clave → [olts ordenadas por antigüedad])
const agrupar = (olts) => {
  const m = new Map();
  for (const o of olts) {
    if (o.activo === false) continue;
    const k = claveFisica(o);
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(o);
  }
  for (const g of m.values()) g.sort(porAntiguedad);
  return m;
};

// Sedes (sin repetir, en orden) donde está registrado el grupo
const sedesDelGrupo = (grupo) => {
  const vistas = new Set(), out = [];
  for (const o of grupo) {
    const id = o.sedeId ?? o.sede?.id;
    if (vistas.has(id)) continue;
    vistas.add(id);
    out.push({ id, nombre: o.sede?.nombre || '' });
  }
  return out;
};

// "OLT X (Sede A, Sede B)"; sin sedes o con una sola sede sin nombre → solo el nombre
const nombreConSedes = (nombre, sedes) => {
  const nombres = (sedes || []).map(s => s.nombre).filter(Boolean);
  return nombres.length ? `${nombre} (${nombres.join(', ')})` : nombre;
};

// ── Mapa en memoria (caché corta; invalidar() al crear/editar/eliminar) ──
let mapa = { hasta: 0, porId: new Map(), grupos: new Map(), cargando: null };

const cargarMapa = async () => {
  if (Date.now() < mapa.hasta) return mapa;
  if (mapa.cargando) return mapa.cargando;
  mapa.cargando = (async () => {
    const olts = await prisma.olt.findMany({
      where: { activo: true },
      select: { id: true, nombre: true, direccionIp: true, puertoSnmp: true, sedeId: true, activo: true, createdAt: true, sede: { select: { id: true, nombre: true } } },
    });
    const grupos = agrupar(olts);
    const porId = new Map();
    for (const g of grupos.values()) {
      const canonica = oltCanonica(g);
      const info = { canonica, grupo: g, ids: g.map(o => o.id), sedes: sedesDelGrupo(g) };
      for (const o of g) porId.set(o.id, info);
    }
    mapa = { hasta: Date.now() + CACHE_MAPA_MS, porId, grupos, cargando: null };
    return mapa;
  })().catch((e) => { mapa.cargando = null; throw e; });
  return mapa.cargando;
};

const invalidar = () => { mapa = { hasta: 0, porId: new Map(), grupos: new Map(), cargando: null }; };

// Dado un oltId: { canonicaId, ids (todos los hermanos activos), sedes, nombre }. Si la OLT no está activa
// (o no existe en el mapa) se trata como grupo de un solo registro.
const resolver = async (oltId) => {
  const m = await cargarMapa();
  const info = m.porId.get(oltId);
  if (!info) return { canonicaId: oltId, ids: [oltId], sedes: [], nombre: null, compartida: false };
  return { canonicaId: info.canonica.id, ids: info.ids, sedes: info.sedes, nombre: info.canonica.nombre, compartida: info.ids.length > 1 };
};

// Devuelve el registro completo (con modelo y sede) de la canónica de `olt`. Si ya es la canónica, la misma.
const canonicaDe = async (olt) => {
  const { canonicaId } = await resolver(olt.id);
  if (canonicaId === olt.id) return olt;
  const c = await prisma.olt.findUnique({ where: { id: canonicaId }, include: { modelo: true, sede: { select: { id: true, nombre: true } } } });
  return c || olt;
};

// Ids de la canónica de cada oltId pedido (para filtros de varias OLT)
const canonicasDe = async (oltIds) => {
  const m = await cargarMapa();
  return new Map(oltIds.map(id => [id, m.porId.get(id)?.canonica.id || id]));
};

// Grupos de OLT activas con perfil: [{ canonica (completa con modelo/sede), sedes, ids }]
const gruposActivos = async (oltsCompletas) => {
  const m = new Map();
  for (const [k, g] of agrupar(oltsCompletas)) {
    m.set(k, { canonica: oltCanonica(g), ids: g.map(o => o.id), sedes: sedesDelGrupo(g) });
  }
  return m;
};

module.exports = {
  claveFisica, oltCanonica, agrupar, sedesDelGrupo, nombreConSedes, porAntiguedad,
  invalidar, resolver, canonicaDe, canonicasDe, gruposActivos, cargarMapa,
};
