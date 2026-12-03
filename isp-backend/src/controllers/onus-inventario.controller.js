const prisma = require('../utils/prisma');
const { anotarMovimiento } = require('../utils/onuMovimientos');
const { validarCodigoOnu, buscarOnuPorCodigo, errorCodigo } = require('../utils/codigoOnu');

const getSedeId = (req) => {
  if (req.usuario?.rol === 'ADMIN') return req.usuario.sedeId;
  return req.query.sede_id || req.query.sedeId || req.body?.sede_id || req.body?.sedeId || req.usuario?.sedeId;
};

const normalizePon = (value) => String(value || '').trim().toUpperCase();

const isOnuProduct = (producto) =>
  /\b(onu|ont)\b/i.test(`${producto?.categoria || ''} ${producto?.nombre || ''} ${producto?.codigo || ''}`);

const mapOnu = (onu) => ({
  id: onu.id,
  codigo_pon: onu.codigoPon,
  producto_id: onu.productoId,
  producto: onu.producto?.nombre,
  codigo_producto: onu.producto?.codigo,
  sede_id: onu.sedeId,
  tecnico_id: onu.tecnicoId,
  tecnico: onu.tecnicoNombre || null,
  cliente: onu.cliente,
  salida_directa: onu.salidaDirecta,
  created_at: onu.createdAt,
});

const listar = async (req, res, next) => {
  try {
    const sedeId = getSedeId(req);
    const productoId = Number(req.query.producto_id || req.query.productoId);
    const soloDisponibles = req.query.solo_disponibles === 'true' || req.query.soloDisponibles === 'true';
    // Si viene este flag, "disponibles" NO exige codigoPon — incluye también
    // las ONUs que son solo stock numérico sin fila individual codificada aún.
    // Necesario para que el frontend pueda calcular cuántas sin código hay
    // disponibles y así decidir si pedir códigos para completar una cantidad.
    const incluirSinCodigo = req.query.incluir_sin_codigo === 'true' || req.query.incluirSinCodigo === 'true';

    if (!sedeId) return res.status(400).json({ error: 'Debe indicar una sede' });

    const onus = await prisma.onu.findMany({
      where: {
        sedeId,
        ...(productoId && { productoId }),
        // Sin activacionId/averiaId — disponibilidad por tecnicoId y salidaDirecta
        ...(soloDisponibles && {
          ...(incluirSinCodigo ? {} : { codigoPon: { not: null } }),
          tecnicoId: null,
          cliente:   null,
          salidaDirecta: false,
        }),
      },
      include: { producto: true },
      orderBy: [{ producto: { nombre: 'asc' } }, { codigoPon: 'asc' }],
    });

    // Tecnico.id es UUID String en este sistema
    const tecnicoIds = [...new Set(onus.map(o => o.tecnicoId).filter(Boolean))];
    const tecnicos = tecnicoIds.length
      ? await prisma.tecnico.findMany({
        where: { id: { in: tecnicoIds } },
        include: { usuario: { select: { nombre: true, apellido: true } } },
      })
      : [];
    const nombres = new Map(tecnicos.map(t => [t.id, `${t.usuario.nombre} ${t.usuario.apellido}`.trim()]));

    res.json(onus.map(o => mapOnu({ ...o, tecnicoNombre: nombres.get(o.tecnicoId) })));
  } catch (err) { next(err); }
};

const crear = async (req, res, next) => {
  try {
    const sedeId = getSedeId(req);
    const productoId = Number(req.body.producto_id || req.body.productoId);
    const entrada = req.body.codigo_pon || req.body.codigoPon;

    if (!sedeId || !productoId || !normalizePon(entrada)) {
      return res.status(400).json({ error: 'Producto, sede y PON-SN son obligatorios' });
    }

    // Panel web: estricto. Normaliza (mayúsculas, sin separadores, 16 hex -> prefijo) y valida contra las reglas del modelo
    const validacion = await validarCodigoOnu(entrada, { productoId });
    if (!validacion.valido) return errorCodigo(res, validacion);
    const codigoPon = validacion.normalizado;

    const duplicada = await buscarOnuPorCodigo(prisma, entrada);
    if (duplicada) return res.status(409).json({ error: `El PON-SN "${duplicada.codigoPon}" ya esta registrado` });

    const producto = await prisma.producto.findUnique({ where: { id: productoId } });
    if (!producto || !producto.estado) return res.status(404).json({ error: 'Producto no encontrado o inactivo' });
    if (!isOnuProduct(producto)) return res.status(400).json({ error: 'El PON-SN solo puede registrarse en productos ONU' });

    const onu = await prisma.onu.create({
      data: { productoId, sedeId, codigoPon },
      include: { producto: true },
    });
    await anotarMovimiento(prisma, onu, { tipo: 'REGISTRO', sedeId, usuarioId: req.usuario?.id });

    res.status(201).json(mapOnu(onu));
  } catch (err) { next(err); }
};

const actualizarCodigo = async (req, res, next) => {
  try {
    const entrada = req.body.codigo_pon || req.body.codigoPon;
    if (!normalizePon(entrada)) return res.status(400).json({ error: 'El PON-SN es obligatorio' });

    const id = Number(req.params.id);
    const sedeId = getSedeId(req);

    const onu = await prisma.onu.findUnique({ where: { id } });
    if (!onu) return res.status(404).json({ error: 'ONU no encontrada' });
    if (req.usuario?.rol === 'ADMIN' && onu.sedeId !== sedeId) {
      return res.status(403).json({ error: 'No tienes acceso a esta ONU' });
    }

    // Mismo código que ya tiene (aunque sea uno viejo fuera de formato): no hay nada que cambiar
    const validacion = await validarCodigoOnu(entrada, { productoId: onu.productoId });
    if (onu.codigoPon && (normalizePon(entrada) === onu.codigoPon || validacion.normalizado === onu.codigoPon)) {
      const igual = await prisma.onu.findUnique({ where: { id }, include: { producto: true } });
      return res.json(mapOnu(igual));
    }
    if (!validacion.valido) return errorCodigo(res, validacion);
    const codigoPon = validacion.normalizado;

    const duplicada = await buscarOnuPorCodigo(prisma, entrada);
    if (duplicada && duplicada.id !== id) return res.status(409).json({ error: `El PON-SN "${duplicada.codigoPon}" ya esta registrado` });

    const actualizada = await prisma.onu.update({
      where: { id },
      data: { codigoPon },
      include: { producto: true },
    });
    if (onu.codigoPon !== codigoPon) {
      // Se anota con los dos códigos para que la búsqueda la encuentre por cualquiera
      const datos = { tipo: 'CAMBIO_CODIGO', sedeId: onu.sedeId, usuarioId: req.usuario?.id,
        detalle: onu.codigoPon ? `${onu.codigoPon} → ${codigoPon}` : `Código asignado: ${codigoPon}` };
      await anotarMovimiento(prisma, actualizada, datos);
      if (onu.codigoPon) await anotarMovimiento(prisma, onu, datos);
    }

    res.json(mapOnu(actualizada));
  } catch (err) { next(err); }
};

module.exports = { listar, crear, actualizarCodigo };