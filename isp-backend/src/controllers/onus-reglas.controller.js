const prisma = require('../utils/prisma');
const { obtenerReglas, invalidarReglas } = require('../utils/codigoOnu');
const core = require('../utils/codigoOnuReglas');

// Reglas de formato del código PON por modelo (tablas onu_reglas_codigo y onu_regla_productos).
// Lectura para cualquier usuario autenticado; crear/editar solo SUPERADMIN.

const isOnuProduct = (p) => /\b(onu|ont)\b/i.test(`${p.categoria || ''} ${p.nombre || ''} ${p.codigo || ''}`);

const publica = (r) => ({
  id: r.id, nombre: r.nombre, prefijo: r.prefijo, largoTotal: r.largoTotal, caracteres: r.caracteres,
  ejemplo: r.ejemplo, convertirHex16: r.convertirHex16, activo: r.activo, productoIds: r.productoIds || [],
});

// Cuántas ONUs cumplen cada regla y cuáles quedan fuera (se valida en JS: son pocos miles de filas)
async function analizarOnus(reglas, { sedeId = null } = {}) {
  const onus = await prisma.onu.findMany({
    where: { codigoPon: { not: null }, ...(sedeId && { sedeId }) },
    select: { id: true, codigoPon: true, productoId: true, sedeId: true, tecnicoId: true, cliente: true, producto: { select: { nombre: true } }, sede: { select: { nombre: true } } },
  });
  const uso = new Map();
  const fuera = [];
  for (const o of onus) {
    const v = core.validarCodigoOnu(o.codigoPon, reglas, { productoId: o.productoId });
    if (v.valido) { if (v.regla) uso.set(v.regla.id, (uso.get(v.regla.id) || 0) + 1); }
    else fuera.push({ onu: o, v });
  }
  return { total: onus.length, uso, fuera };
}

const listar = async (req, res, next) => {
  try {
    const reglas = await obtenerReglas();
    const todas = req.query.todas === '1' && req.usuario.rol === 'SUPERADMIN';
    let lista = (todas ? reglas : reglas.filter(r => r.activo)).map(publica);
    if (todas) {
      const { uso } = await analizarOnus(reglas);
      lista = lista.map(r => ({ ...r, usoActual: uso.get(r.id) || 0 }));
    }
    res.json(lista);
  } catch (err) { next(err); }
};

const productosOnu = async (req, res, next) => {
  try {
    const productos = await prisma.producto.findMany({ where: { estado: true }, select: { id: true, nombre: true, categoria: true, codigo: true }, orderBy: { nombre: 'asc' } });
    res.json(productos.filter(isOnuProduct).map(p => ({ id: p.id, nombre: p.nombre })));
  } catch (err) { next(err); }
};

function leerRegla(body, previa = {}) {
  return {
    nombre: String(body.nombre ?? previa.nombre ?? '').trim(),
    prefijo: String(body.prefijo ?? previa.prefijo ?? '').trim().toUpperCase(),
    largoTotal: Number(body.largoTotal ?? body.largo_total ?? previa.largoTotal),
    caracteres: String(body.caracteres ?? previa.caracteres ?? 'HEX').toUpperCase(),
    ejemplo: core.normalizarCodigoOnu(body.ejemplo ?? previa.ejemplo),
    convertirHex16: !!(body.convertirHex16 ?? previa.convertirHex16 ?? false),
    activo: body.activo === undefined ? (previa.activo ?? true) : !!body.activo,
  };
}

async function idsProductosValidos(ids) {
  const nums = [...new Set((Array.isArray(ids) ? ids : []).map(Number).filter(Number.isInteger))];
  if (!nums.length) return [];
  const filas = await prisma.producto.findMany({ where: { id: { in: nums } }, select: { id: true } });
  return filas.map(f => f.id);
}

const crear = async (req, res, next) => {
  try {
    const d = leerRegla(req.body);
    const error = core.validarRegla(d);
    if (error) return res.status(400).json({ error });
    const dup = await prisma.onuReglaCodigo.findUnique({ where: { prefijo_largoTotal: { prefijo: d.prefijo, largoTotal: d.largoTotal } } });
    if (dup) return res.status(409).json({ error: `Ya existe la regla "${dup.nombre}" con el mismo prefijo y largo` });
    const productoIds = await idsProductosValidos(req.body.productoIds);

    const creada = await prisma.onuReglaCodigo.create({
      data: { ...d, creadoPor: req.usuario.id, productos: { create: productoIds.map(productoId => ({ productoId })) } },
      include: { productos: true },
    });
    invalidarReglas();
    await prisma.logActividad.create({ data: { usuarioId: req.usuario.id, accion: 'ONU_REGLA_CREAR', tabla: 'onu_reglas_codigo', registroId: String(creada.id), detalles: { ...d, productoIds }, ip: req.ip } }).catch(() => {});
    res.status(201).json(publica({ ...creada, productoIds }));
  } catch (err) { next(err); }
};

const editar = async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const previa = await prisma.onuReglaCodigo.findUnique({ where: { id }, include: { productos: true } });
    if (!previa) return res.status(404).json({ error: 'Regla no encontrada' });

    const d = leerRegla(req.body, previa);
    const error = core.validarRegla(d);
    if (error) return res.status(400).json({ error });
    const dup = await prisma.onuReglaCodigo.findFirst({ where: { prefijo: d.prefijo, largoTotal: d.largoTotal, id: { not: id } } });
    if (dup) return res.status(409).json({ error: `Ya existe la regla "${dup.nombre}" con el mismo prefijo y largo` });
    const productoIds = req.body.productoIds === undefined ? null : await idsProductosValidos(req.body.productoIds);

    const actualizada = await prisma.$transaction(async (tx) => {
      if (productoIds) {
        await tx.onuReglaProducto.deleteMany({ where: { reglaId: id } });
        if (productoIds.length) await tx.onuReglaProducto.createMany({ data: productoIds.map(productoId => ({ reglaId: id, productoId })) });
      }
      return tx.onuReglaCodigo.update({ where: { id }, data: d, include: { productos: true } });
    });
    invalidarReglas();
    await prisma.logActividad.create({
      data: { usuarioId: req.usuario.id, accion: 'ONU_REGLA_EDITAR', tabla: 'onu_reglas_codigo', registroId: String(id),
        detalles: { antes: { ...publica({ ...previa, productoIds: previa.productos.map(p => p.productoId) }) }, despues: { ...d, productoIds: actualizada.productos.map(p => p.productoId) } }, ip: req.ip },
    }).catch(() => {});
    res.json(publica({ ...actualizada, productoIds: actualizada.productos.map(p => p.productoId) }));
  } catch (err) { next(err); }
};

// POST /api/onus/reglas/probar  { codigo, productoId?, regla? }
// regla = borrador (con id si es una edición): se prueba como si ya estuviera guardada y se cuenta el impacto.
const probar = async (req, res, next) => {
  try {
    const { codigo, productoId, regla } = req.body || {};
    let reglas = await obtenerReglas();
    let impacto = null;
    if (regla) {
      const borrador = { ...leerRegla(regla), id: Number(regla.id) || -999, productoIds: (regla.productoIds || []).map(Number) };
      const err = core.validarRegla(borrador);
      if (err) return res.status(400).json({ error: err });
      const conRegla = [...reglas.filter(r => r.id !== borrador.id), borrador];
      const antes = await analizarOnus(reglas);
      const despues = await analizarOnus(conRegla);
      impacto = { totalOnus: despues.total, fueraAntes: antes.fuera.length, fueraDespues: despues.fuera.length };
      reglas = conRegla;
    }
    const v = core.validarCodigoOnu(codigo, reglas, { productoId: productoId ? Number(productoId) : null });
    res.json({ ...v, impacto });
  } catch (err) { next(err); }
};

// GET /api/onus/codigos-por-revisar
// ONUs cuyo modelo tiene reglas activas vinculadas y su código no las cumple + lo que la app guardó fuera de formato (log) con esa misma condición.
const porRevisar = async (req, res, next) => {
  try {
    const reglas = await obtenerReglas();
    const sedeId = req.usuario.rol === 'ADMIN' ? req.usuario.sedeId : (req.query.sede_id || null);
    const { total, fuera } = await analizarOnus(reglas, { sedeId });

    const logs = await prisma.logActividad.findMany({
      where: { accion: 'CODIGO_ONU_FUERA_FORMATO' }, orderBy: { createdAt: 'desc' }, take: 300,
    }).catch(() => []);
    const deApp = new Map();
    for (const l of logs) {
      const g = String(l.detalles?.guardado || '').toUpperCase();
      if (g && !deApp.has(g)) deApp.set(g, l);
    }

    const onus = fuera.slice(0, 1000).map(({ onu, v }) => ({
      id: onu.id, codigoPon: onu.codigoPon, producto: onu.producto?.nombre || null, sede: onu.sede?.nombre || null,
      motivo: v.error, sugerencia: v.sugerencia || (v.normalizado !== onu.codigoPon && v.normalizado ? v.normalizado : null),
      registradoPorApp: deApp.has(String(onu.codigoPon).toUpperCase()),
    }));

    // Lo de la app que no es una ONU del inventario (p. ej. el SN de config-onu)
    const guardadosApp = [...deApp.keys()];
    const enInventario = guardadosApp.length
      ? await prisma.onu.findMany({ where: { codigoPon: { in: guardadosApp, mode: 'insensitive' } }, select: { codigoPon: true } })
      : [];
    const codigosOnus = new Set(enInventario.map(o => String(o.codigoPon).toUpperCase()));
    // Solo si el producto (guardado en el log) tiene reglas activas vinculadas y el código no las cumple; los logs viejos sin producto no cuentan
    const incumple = (l) => l.detalles?.productoId
      && !core.validarCodigoOnu(l.detalles.guardado, reglas, { productoId: Number(l.detalles.productoId) }).valido;
    const soloApp = [...deApp.entries()].filter(([g, l]) => !codigosOnus.has(g) && incumple(l)).slice(0, 100).map(([g, l]) => ({
      codigo: l.detalles?.guardado, entrada: l.detalles?.entrada, origen: l.detalles?.origen, motivo: l.detalles?.motivo, fecha: l.createdAt,
    }));

    res.json({ totalOnus: total, fueraDeFormato: fuera.length, onus, registrosApp: soloApp });
  } catch (err) { next(err); }
};

module.exports = { listar, productosOnu, crear, editar, probar, porRevisar };
