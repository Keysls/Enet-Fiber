// API de integración: solo lectura, autenticada con clave secreta (X-API-Key).
// Ver isp-backend/INTEGRACION.md.
const router  = require('express').Router();
const prisma  = require('../utils/prisma');
const { TIPO_LABEL } = require('../utils/tipoOrden');
const protegido = require('../middleware/integracion.middleware');

router.use(protegido);

// ── Utilidades ─────────────────────────────────────────────────
const str = (v) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

function paginar(req) {
  const page  = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.min(500, Math.max(1, parseInt(req.query.limit, 10) || 100));
  return { page, limit, skip: (page - 1) * limit, take: limit };
}

// undefined = no enviada, null = inválida
function fecha(v, finDelDia = false) {
  const s = str(v);
  if (!s) return undefined;
  const soloDia = /^\d{4}-\d{2}-\d{2}$/.test(s);
  const d = new Date(soloDia ? `${s}T00:00:00.000Z` : s);
  if (isNaN(d.getTime())) return null;
  if (soloDia && finDelDia) d.setUTCDate(d.getUTCDate() + 1); // fin exclusivo
  return d;
}

const tecnicoSel = { select: { id: true, usuario: { select: { nombre: true, apellido: true } } } };
const tecnicoOut = (t) => (t ? { id: t.id, nombre: `${t.usuario.nombre} ${t.usuario.apellido}`.trim() } : null);

const envolver = (fn) => (req, res) => fn(req, res).catch((e) => {
  console.error('[integracion] error:', e.message);
  res.status(500).json({ error: 'Error interno del servidor' });
});

// ── Salud ──────────────────────────────────────────────────────
router.get('/salud', (req, res) => res.json({ ok: true, hora: new Date().toISOString() }));

// ── Sedes ──────────────────────────────────────────────────────
router.get('/sedes', envolver(async (req, res) => {
  const sedes = await prisma.sede.findMany({
    select: { id: true, nombre: true, ciudad: true, activo: true },
    orderBy: { nombre: 'asc' },
  });
  res.json({ data: sedes, page: 1, limit: sedes.length, total: sedes.length });
}));

// ── Órdenes ────────────────────────────────────────────────────
// Sin pppoePassword. ipWan y pppoeUser se incluyen (uso operativo).
const ordenSel = {
  id: true, nServicio: true, codigoSiscadre: true, tipoOrden: true, tipoServicio: true, estado: true,
  contrato: true, abonado: true, dni: true, celular: true, direccion: true, referencia: true, sector: true,
  observacion: true, mensualidad: true, mbps: true, fechaServicio: true, fechaInicio: true, fechaFin: true,
  ipWan: true, pppoeUser: true, createdAt: true, updatedAt: true,
  sede: { select: { id: true, nombre: true } },
  tecnico: tecnicoSel,
};

function ordenOut(o) {
  const { tecnico, mensualidad, ...resto } = o;
  return {
    ...resto,
    tipoOrdenEtiqueta: TIPO_LABEL[o.tipoOrden] || o.tipoOrden,
    mensualidad: mensualidad == null ? null : Number(mensualidad),
    tecnico: tecnicoOut(tecnico),
  };
}

router.get('/ordenes', envolver(async (req, res) => {
  const { page, limit, skip, take } = paginar(req);
  const desde = fecha(req.query.desde), hasta = fecha(req.query.hasta, true), mod = fecha(req.query.modificadasDesde);
  if (desde === null || hasta === null || mod === null) return res.status(400).json({ error: 'Fecha inválida' });

  const where = { deletedAt: null };
  if (str(req.query.sedeId))    where.sedeId    = str(req.query.sedeId);
  if (str(req.query.estado))    where.estado    = str(req.query.estado);
  if (str(req.query.tipoOrden)) where.tipoOrden = str(req.query.tipoOrden);
  if (desde || hasta) where.fechaServicio = { ...(desde && { gte: desde }), ...(hasta && { lt: hasta }) };
  if (mod) where.updatedAt = { gte: mod };
  const q = str(req.query.q);
  if (q) where.OR = ['nServicio', 'codigoSiscadre', 'abonado', 'dni', 'contrato', 'celular']
    .map(c => ({ [c]: { contains: q, mode: 'insensitive' } }));

  let total, filas;
  try {
    [total, filas] = await Promise.all([
      prisma.ordenServicio.count({ where }),
      prisma.ordenServicio.findMany({ where, select: ordenSel, orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }], skip, take }),
    ]);
  } catch (e) {
    if (e.name === 'PrismaClientValidationError') return res.status(400).json({ error: 'Filtro inválido (estado o tipoOrden no reconocido)' });
    throw e;
  }
  res.json({ data: filas.map(ordenOut), page, limit, total });
}));

router.get('/ordenes/:id', envolver(async (req, res) => {
  const o = await prisma.ordenServicio.findFirst({
    where: { id: req.params.id, deletedAt: null },
    select: {
      ...ordenSel,
      instalacion: {
        select: {
          completada: true, fechaLlegada: true, fechaFin: true, observaciones: true,
          modeloOnu: true, marcaOnu: true, serieOnu: true, latitud: true, longitud: true,
          configOnu: { select: { serialNumber: true, mac: true, estado: true, potenciaRx: true } },
          fotos: { select: { tipo: true, url: true, createdAt: true } },
        },
      },
    },
  });
  if (!o) return res.status(404).json({ error: 'Orden no encontrada' });

  const { instalacion, ...base } = o;
  // El consumo guarda el id de la orden en la descripción
  const consumos = await prisma.consumoTecnico.findMany({
    where: { codigoPon: { not: null }, descripcion: { contains: o.id } },
    select: { codigoPon: true, fecha: true, producto: { select: { nombre: true } } },
    orderBy: { fecha: 'asc' },
  });
  const onusConsumidas = consumos.map(c => ({ codigoPon: c.codigoPon, producto: c.producto?.nombre, fecha: c.fecha }));

  let inst = null;
  if (instalacion) {
    const { configOnu, fotos, ...i } = instalacion;
    inst = {
      ...i,
      serieOnuInstalada: configOnu?.serialNumber || i.serieOnu || null,
      onu: configOnu ? { serialNumber: configOnu.serialNumber, mac: configOnu.mac, estado: configOnu.estado, potenciaRx: configOnu.potenciaRx } : null,
      onusConsumidas,
      fotos: fotos.filter(f => /^https?:\/\//i.test(f.url) || String(f.url).startsWith('/uploads/')),
    };
  } else if (onusConsumidas.length) {
    inst = { onusConsumidas };
  }
  res.json({ data: { ...ordenOut(base), instalacion: inst } });
}));

// ── Clientes (contratos) ───────────────────────────────────────
router.get('/clientes', envolver(async (req, res) => {
  const { page, limit, skip, take } = paginar(req);
  const mod = fecha(req.query.modificadosDesde);
  if (mod === null) return res.status(400).json({ error: 'Fecha inválida' });
  const where = {};
  if (str(req.query.sedeId)) where.sedeId = str(req.query.sedeId);
  if (mod) where.updatedAt = { gte: mod };
  const q = str(req.query.q);
  if (q) where.OR = ['numero', 'abonado', 'dni', 'celular', 'direccion']
    .map(c => ({ [c]: { contains: q, mode: 'insensitive' } }));

  const [total, filas] = await Promise.all([
    prisma.contrato.count({ where }),
    prisma.contrato.findMany({
      where, skip, take, orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      select: {
        id: true, numero: true, abonado: true, dni: true, celular: true, direccion: true, referencia: true,
        sector: true, tipoServicio: true, mbps: true, ipWan: true, pppoeUser: true, latitud: true, longitud: true,
        updatedAt: true, sede: { select: { id: true, nombre: true } },
        plan: { select: { id: true, nombre: true, mbps: true } },
      },
    }),
  ]);
  res.json({
    data: filas.map(({ latitud, longitud, ...c }) => ({ ...c, lat: latitud, lng: longitud })),
    page, limit, total,
  });
}));

// ── Técnicos ───────────────────────────────────────────────────
router.get('/tecnicos', envolver(async (req, res) => {
  const where = {};
  if (str(req.query.sedeId)) where.sedeId = str(req.query.sedeId);
  const base = {
    id: true, activo: true, ultimaLat: true, ultimaLng: true, ultimaUbicacionAt: true,
    usuario: { select: { nombre: true, apellido: true } },
    sede: { select: { id: true, nombre: true } },
  };
  let filas;
  try {
    filas = await prisma.tecnico.findMany({
      where, orderBy: { createdAt: 'asc' },
      select: { ...base, sedesExtra: { select: { sede: { select: { id: true, nombre: true } } } } },
    });
  } catch (e) {
    // Si la tabla de sedes extra aún no existe en esta base, reintenta sin ella
    if (!/tecnico_sedes_extra|does not exist|P2021/i.test(`${e.message} ${e.code}`)) throw e;
    filas = (await prisma.tecnico.findMany({ where, orderBy: { createdAt: 'asc' }, select: base }))
      .map(t => ({ ...t, sedesExtra: [] }));
  }
  const data = filas.map(t => ({
    id: t.id,
    nombre: t.usuario.nombre,
    apellido: t.usuario.apellido,
    activo: t.activo,
    sede: t.sede,
    sedesExtra: t.sedesExtra.map(x => x.sede),
    ultimaUbicacion: t.ultimaLat != null && t.ultimaLng != null
      ? { lat: t.ultimaLat, lng: t.ultimaLng, fecha: t.ultimaUbicacionAt }
      : null,
  }));
  res.json({ data, page: 1, limit: data.length, total: data.length });
}));

// ── ONUs de inventario ─────────────────────────────────────────
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

router.get('/onus', envolver(async (req, res) => {
  const { page, limit, skip, take } = paginar(req);
  const where = {};
  if (str(req.query.sedeId)) where.sedeId = str(req.query.sedeId);
  if (str(req.query.codigo)) where.codigoPon = { contains: str(req.query.codigo), mode: 'insensitive' };

  const [total, filas] = await Promise.all([
    prisma.onu.count({ where }),
    prisma.onu.findMany({
      where, skip, take, orderBy: { id: 'asc' },
      select: {
        id: true, codigoPon: true, cliente: true, salidaDirecta: true, createdAt: true,
        producto: { select: { id: true, nombre: true } },
        sede: { select: { id: true, nombre: true } },
        tecnico: tecnicoSel,
      },
    }),
  ]);

  // ¿Alguna ya fue consumida en una orden?
  const codigos = filas.map(o => o.codigoPon).filter(Boolean);
  const consumos = codigos.length ? await prisma.consumoTecnico.findMany({
    where: { codigoPon: { in: codigos } },
    select: { codigoPon: true, descripcion: true },
    orderBy: { fecha: 'asc' },
  }) : [];
  const ordenPorCodigo = {};
  for (const c of consumos) ordenPorCodigo[c.codigoPon] = c.descripcion?.match(UUID)?.[0] || null;

  const data = filas.map(o => {
    let estado = 'EN_ALMACEN', detalle = null;
    const instalada = o.codigoPon && Object.prototype.hasOwnProperty.call(ordenPorCodigo, o.codigoPon);
    if (o.salidaDirecta)  estado = 'SALIDA_DIRECTA';
    else if (instalada)   { estado = 'INSTALADA'; detalle = { ordenId: ordenPorCodigo[o.codigoPon] }; }
    else if (o.tecnico)   { estado = 'EN_TECNICO'; detalle = { tecnico: tecnicoOut(o.tecnico) }; }
    else if (o.cliente)   estado = 'ASIGNADA_CLIENTE';
    return { id: o.id, codigoPon: o.codigoPon, producto: o.producto, sede: o.sede, estado, detalle, creadaEn: o.createdAt };
  });
  res.json({ data, page, limit, total });
}));

module.exports = router;
