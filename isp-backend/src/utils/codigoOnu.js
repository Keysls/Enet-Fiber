const prisma = require('./prisma');
const core = require('./codigoOnuReglas');

// Reglas de formato del código PON: lectura de la BD con caché, búsqueda tolerante y avisos.
// Si la tabla todavía no existe (código desplegado antes de correr prisma/sql/20261202_onu_reglas_codigo.sql)
// se usa la semilla en código y todo sigue funcionando.
const TTL = 60_000; // PM2 corre en cluster: un cambio tarda hasta 60 s en verse en los otros procesos
let cache = null;
let cacheEn = 0;
let avisado = false;

async function obtenerReglas() {
  if (cache && Date.now() - cacheEn < TTL) return cache;
  try {
    const filas = await prisma.onuReglaCodigo.findMany({ include: { productos: true }, orderBy: { id: 'asc' } });
    cache = filas.map(f => ({
      id: f.id, nombre: f.nombre, prefijo: f.prefijo, largoTotal: f.largoTotal, caracteres: f.caracteres,
      ejemplo: f.ejemplo, convertirHex16: f.convertirHex16, activo: f.activo,
      productoIds: f.productos.map(p => p.productoId),
    }));
  } catch (err) {
    if (!avisado) { console.warn('[codigoOnu] sin tabla onu_reglas_codigo, se usa la semilla:', err.code || err.message); avisado = true; }
    cache = core.REGLAS_SEMILLA;
  }
  cacheEn = Date.now();
  return cache;
}

function invalidarReglas() { cache = null; cacheEn = 0; }

async function validarCodigoOnu(entrada, { productoId = null } = {}) {
  return core.validarCodigoOnu(entrada, await obtenerReglas(), { productoId });
}

// Busca la ONU por cualquier forma del código (mayúsculas/minúsculas, separadores, 16 hex).
// Devuelve la fila tal como está guardada; no reescribe nada.
async function buscarOnuPorCodigo(db, entrada, { preferirTecnicoId = null } = {}) {
  const reglas = await obtenerReglas();
  const candidatos = core.candidatosBusqueda(entrada, reglas);
  if (!candidatos.length) return null;

  let filas = await db.onu.findMany({ where: { codigoPon: { in: candidatos, mode: 'insensitive' } }, take: 3 });
  if (!filas.length) {
    const sinSep = [...new Set(candidatos.map(c => c.replace(/[\s\-:.]/g, '')))];
    const ids = await db.$queryRaw`
      SELECT id FROM onus
      WHERE codigo_pon IS NOT NULL
        AND regexp_replace(upper(codigo_pon), '[[:space:].:-]', '', 'g') = ANY(${sinSep})
      LIMIT 3`;
    if (ids.length) filas = await db.onu.findMany({ where: { id: { in: ids.map(r => r.id) } } });
  }
  if (!filas.length) return null;
  if (filas.length === 1) return filas[0];
  const crudo = String(entrada ?? '').trim().toUpperCase();
  return filas.find(f => preferirTecnicoId && f.tecnicoId === preferirTecnicoId)
    || filas.find(f => f.codigoPon === crudo)
    || filas[0];
}

// → { codigo, existente, validacion }. codigo = el guardado si la ONU existe; si no, el normalizado.
async function resolverCodigoOnu(db, entrada, { tecnicoId = null, productoId = null } = {}) {
  const existente = await buscarOnuPorCodigo(db, entrada, { preferirTecnicoId: tecnicoId });
  const validacion = await validarCodigoOnu(entrada, { productoId: productoId ?? existente?.productoId ?? null });
  return { codigo: existente?.codigoPon ?? validacion.normalizado, existente, validacion };
}

// Modo tolerante: la app (rol TECNICO) nunca recibe un 400 por el formato del código
const esModoTolerante = (req) => req.usuario?.rol === 'TECNICO';

function errorCodigo(res, v) {
  return res.status(400).json({
    error: v.error,
    codigo: 'CODIGO_ONU_INVALIDO',
    sugerencia: v.sugerencia ?? null,
    marcaCercana: v.marcaCercana ?? null,
  });
}

// Deja registro para "Códigos por revisar". No espera ni rompe nada si falla.
function anotarFueraDeFormato(req, { origen, entrada, guardado, validacion, ordenId = null, productoId = null }) {
  prisma.logActividad.create({
    data: {
      usuarioId: req.usuario?.id || null,
      accion: 'CODIGO_ONU_FUERA_FORMATO',
      tabla: origen,
      registroId: ordenId ? String(ordenId) : null,
      detalles: { origen, entrada: String(entrada ?? ''), guardado, motivo: validacion?.error || null, sugerencia: validacion?.sugerencia || null, ordenId, productoId: productoId ? Number(productoId) : null },
      ip: req.ip,
    },
  }).catch(() => {});
}

module.exports = {
  obtenerReglas, invalidarReglas, validarCodigoOnu, buscarOnuPorCodigo, resolverCodigoOnu,
  esModoTolerante, errorCodigo, anotarFueraDeFormato,
  normalizarCodigoOnu: core.normalizarCodigoOnu,
  candidatosBusqueda: core.candidatosBusqueda,
};
