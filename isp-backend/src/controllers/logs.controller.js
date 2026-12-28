const { Prisma } = require('@prisma/client');
const prisma = require('../utils/prisma');
const { inicioDiaPeru, finDiaPeru, hoyPeru } = require('../utils/fechaPeru');
const { sedesVisibles } = require('../utils/sectores');
const { normalizarQ, patronContiene, parsearAcciones, celdaCsv, fechaPeruTexto } = require('../utils/logsBusqueda');

const EXPORT_MAX = 5000;

// Fecha JS → timestamp UTC (la columna "createdAt" es timestamp sin zona, guardado en UTC)
const ts = (d) => Prisma.sql`(${d.toISOString()}::timestamptz AT TIME ZONE 'UTC')`;

// Arma el WHERE (SQL parametrizado, nada del usuario se concatena) con todos los filtros.
// Alias: l = log_actividad, u = usuarios (LEFT JOIN).
const construirWhere = async (req) => {
  const { accion, usuarioId, sedeId, desde, hasta, ip, tabla } = req.query;
  const q = normalizarQ(req.query.q);
  const c = [];

  const { lista, contiene } = parsearAcciones(accion);
  if (lista.length)  c.push(Prisma.sql`l.accion IN (${Prisma.join(lista)})`);
  if (contiene)      c.push(Prisma.sql`l.accion ILIKE ${patronContiene(contiene)}`);
  if (usuarioId)     c.push(Prisma.sql`l."usuarioId" = ${String(usuarioId)}`);
  if (tabla)         c.push(Prisma.sql`l.tabla = ${String(tabla)}`);
  if (ip)            c.push(Prisma.sql`l.ip LIKE ${patronContiene(String(ip).trim().slice(0, 60))}`);
  if (desde) {
    const d = inicioDiaPeru(desde);
    if (d && !isNaN(d)) c.push(Prisma.sql`l."createdAt" >= ${ts(d)}`);
  }
  if (hasta) {
    const d = finDiaPeru(hasta);
    if (d && !isNaN(d)) c.push(Prisma.sql`l."createdAt" <= ${ts(d)}`);
  }

  // Scope por sede: SUPERADMIN ve todo.
  // NOC con sectores asignados: logs de usuarios de las sedes de sus sectores o de órdenes de esas sedes.
  // NOC sin sectores: ve su sede (si tiene).
  const visibles = await sedesVisibles(req);
  if (visibles) {
    if (!visibles.length) c.push(Prisma.sql`FALSE`);
    else c.push(Prisma.sql`(
      u."sedeId" IN (${Prisma.join(visibles)})
      OR (l.tabla = 'ordenes_servicio' AND l."registroId" IN (
        SELECT o2.id FROM ordenes_servicio o2 WHERE o2."sedeId" IN (${Prisma.join(visibles)})
      ))
    )`);
    if (sedeId && visibles.includes(String(sedeId))) c.push(Prisma.sql`u."sedeId" = ${String(sedeId)}`);
  } else if (req.usuario.rol === 'OPERADOR_NOC' && req.usuario.sedeId) {
    c.push(Prisma.sql`u."sedeId" = ${req.usuario.sedeId}`);
  } else if (sedeId) {
    c.push(Prisma.sql`u."sedeId" = ${String(sedeId)}`);
  }

  if (q) {
    const p = patronContiene(q);
    c.push(Prisma.sql`(
      l.detalles::text ILIKE ${p}
      OR l.accion ILIKE ${p}
      OR l.tabla ILIKE ${p}
      OR l."registroId" ILIKE ${p}
      OR l.ip ILIKE ${p}
      OR u.nombre ILIKE ${p}
      OR u.apellido ILIKE ${p}
      OR u.email ILIKE ${p}
      OR (u.nombre || ' ' || u.apellido) ILIKE ${p}
      OR l."registroId" IN (
        SELECT o.id FROM ordenes_servicio o
        WHERE o."nServicio" = ${q}
           OR o.codigo_siscadre ILIKE ${p}
           OR o.abonado ILIKE ${p}
           OR o.contrato ILIKE ${p}
           OR o."ipWan" = ${q}
      )
    )`);
  }

  return c.length ? Prisma.sql`WHERE ${Prisma.join(c, ' AND ')}` : Prisma.empty;
};

const DESDE = Prisma.sql`FROM log_actividad l LEFT JOIN usuarios u ON u.id = l."usuarioId"`;

// Ids (en orden) y total con todos los filtros
const buscarIds = async (where, take, skip) => {
  const [filas, cuenta] = await Promise.all([
    prisma.$queryRaw`SELECT l.id ${DESDE} ${where} ORDER BY l."createdAt" DESC, l.id DESC LIMIT ${take} OFFSET ${skip}`,
    prisma.$queryRaw`SELECT COUNT(*) AS total ${DESDE} ${where}`,
  ]);
  return { ids: filas.map((f) => f.id), total: Number(cuenta[0]?.total || 0) };
};

// Carga las filas por id, con usuario y datos de la orden (una consulta por cada cosa)
const cargarLogs = async (ids) => {
  if (!ids.length) return [];
  const logs = await prisma.logActividad.findMany({
    where: { id: { in: ids } },
    select: {
      id: true, usuarioId: true, accion: true, tabla: true,
      registroId: true, detalles: true, ip: true, createdAt: true,
    },
  });
  const orden = new Map(ids.map((id, i) => [id, i]));
  logs.sort((a, b) => orden.get(a.id) - orden.get(b.id));

  const usuarioIds = [...new Set(logs.map((l) => l.usuarioId).filter(Boolean))];
  const ordenIds   = [...new Set(logs.filter((l) => l.tabla === 'ordenes_servicio' && l.registroId).map((l) => l.registroId))];
  const [usuarios, ordenes] = await Promise.all([
    usuarioIds.length ? prisma.usuario.findMany({
      where: { id: { in: usuarioIds } },
      select: {
        id: true, nombre: true, apellido: true, email: true, rol: true,
        sede: { select: { id: true, nombre: true } },
      },
    }) : [],
    ordenIds.length ? prisma.ordenServicio.findMany({
      where: { id: { in: ordenIds } }, // sin filtrar deletedAt: es auditoría
      select: {
        id: true, nServicio: true, abonado: true, contrato: true, tipoOrden: true,
        sede: { select: { nombre: true } },
      },
    }) : [],
  ]);
  const usuariosMap = Object.fromEntries(usuarios.map((u) => [u.id, u]));
  const ordenesMap  = Object.fromEntries(ordenes.map((o) => [o.id, {
    id: o.id, nServicio: o.nServicio, abonado: o.abonado, contrato: o.contrato,
    sede: o.sede?.nombre || null, tipoOrden: o.tipoOrden,
  }]));

  return logs.map((l) => ({
    ...l,
    usuario: l.usuarioId ? (usuariosMap[l.usuarioId] || null) : null,
    ...(l.tabla === 'ordenes_servicio' && l.registroId && ordenesMap[l.registroId]
      ? { orden: ordenesMap[l.registroId] } : {}),
  }));
};

// GET /api/logs — logs de actividad con filtros y búsqueda libre (?q=)
const listarLogs = async (req, res, next) => {
  try {
    const take = Math.min(Math.max(Number(req.query.limit) || 50, 1), 200);
    const page = Math.max(Number(req.query.page) || 1, 1);
    const skip = (page - 1) * take;

    const { ids, total } = await buscarIds(await construirWhere(req), take, skip);
    const data = await cargarLogs(ids);

    res.json({
      data,
      total,
      page,
      limit:      take,
      totalPages: Math.ceil(total / take),
    });
  } catch (err) { next(err); }
};

// GET /api/logs/opciones — acciones (con conteo) y usuarios que tienen logs, para los filtros
const opcionesLogs = async (req, res, next) => {
  try {
    const visibles = await sedesVisibles(req);
    const sedeNoc = !visibles && req.usuario.rol === 'OPERADOR_NOC' && req.usuario.sedeId ? req.usuario.sedeId : null;
    // NOC con sectores: opciones de los usuarios de sus sedes (la lista de logs además incluye los de sus órdenes)
    const whereLog = visibles ? { usuario: { sedeId: { in: visibles } } } : (sedeNoc ? { usuario: { sedeId: sedeNoc } } : {});

    const [grupos, usuarios] = await Promise.all([
      prisma.logActividad.groupBy({
        by: ['accion'],
        where: whereLog,
        _count: { accion: true },
      }),
      prisma.usuario.findMany({
        where: { LogActividad: { some: {} }, ...(sedeNoc ? { sedeId: sedeNoc } : {}), ...(visibles ? { sedeId: { in: visibles } } : {}) },
        select: { id: true, nombre: true, apellido: true, email: true, rol: true },
        orderBy: [{ nombre: 'asc' }, { apellido: 'asc' }],
      }),
    ]);

    const acciones = grupos
      .map((g) => ({ accion: g.accion, cantidad: g._count.accion }))
      .sort((a, b) => a.accion.localeCompare(b.accion));

    res.json({ acciones, usuarios });
  } catch (err) { next(err); }
};

// GET /api/logs/exportar — CSV con los mismos filtros (máx. 5000 filas)
const exportarLogs = async (req, res, next) => {
  try {
    const { ids } = await buscarIds(await construirWhere(req), EXPORT_MAX, 0);
    const logs = await cargarLogs(ids);

    const cab = ['Fecha (Perú)', 'Usuario', 'Email', 'Rol', 'Acción', 'Tabla', 'Registro',
      'N° Orden', 'Cliente', 'IP origen', 'Detalles'];
    const filas = logs.map((l) => [
      fechaPeruTexto(l.createdAt),
      l.usuario ? `${l.usuario.nombre} ${l.usuario.apellido}`.trim() : 'Sistema',
      l.usuario?.email || '',
      l.usuario?.rol || '',
      l.accion,
      l.tabla || '',
      l.registroId || '',
      l.orden?.nServicio || '',
      l.orden?.abonado || '',
      l.ip || '',
      l.detalles ?? '',
    ]);
    const csv = [cab, ...filas].map((f) => f.map(celdaCsv).join(',')).join('\r\n');

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="logs_${Date.now()}.csv"`);
    res.send('\uFEFF' + csv);
  } catch (err) { next(err); }
};

// GET /api/logs/stats — estadísticas rápidas para el dashboard
const statsLogs = async (req, res, next) => {
  try {
    const page  = Math.max(1, Number(req.query.page)  || 1);
    const limit = Math.min(50, Number(req.query.limit) || 15);
    const skip  = (page - 1) * limit;

    const hoy       = inicioDiaPeru(hoyPeru());   // medianoche de Perú, no la del servidor
    const ayer      = new Date(hoy);
    ayer.setDate(ayer.getDate() - 1);
    const hace7dias = new Date(hoy);
    hace7dias.setDate(hace7dias.getDate() - 7);

    const [
      totalHoy,
      loginsHoy,
      loginsFailedHoy,
      accionesHoy,
      ipsUnicas,
      ultimosLogins,
      totalLogins,
    ] = await Promise.all([
      // Total de logs hoy
      prisma.logActividad.count({
        where: { createdAt: { gte: hoy } },
      }),
      // Logins exitosos hoy
      prisma.logActividad.count({
        where: { accion: 'LOGIN', createdAt: { gte: hoy } },
      }),
      // IPs únicas hoy
      prisma.logActividad.findMany({
        where:    { createdAt: { gte: hoy }, ip: { not: null } },
        select:   { ip: true },
        distinct: ['ip'],
      }),
      // Acciones más frecuentes hoy
      prisma.logActividad.groupBy({
        by:      ['accion'],
        where:   { createdAt: { gte: hoy } },
        _count:  { accion: true },
        orderBy: { _count: { accion: 'desc' } },
        take:    10,
      }),
      // IPs únicas últimos 7 días
      prisma.logActividad.findMany({
        where:    { createdAt: { gte: hace7dias }, ip: { not: null } },
        select:   { ip: true },
        distinct: ['ip'],
      }),
      // Últimos 10 logins
      // Últimos logins paginados
      prisma.logActividad.findMany({
        where:   { accion: { in: ['LOGIN', 'LOGIN_FALLIDO'] } },
        orderBy: { createdAt: 'desc' },
        take:    limit,
        skip,
        select: {
          id: true, usuarioId: true, ip: true, createdAt: true, accion: true,
        },
      }),
      prisma.logActividad.count({
        where: { accion: { in: ['LOGIN', 'LOGIN_FALLIDO'] } },
      }),
    ]);

    res.json({
      totalLoginPages: Math.ceil(totalLogins / limit),
      hoy: {
        total:      totalHoy,
        logins:     loginsHoy,
        ipsUnicas:  ipsUnicas.length,
      },
      semana: {
        ipsUnicas: ipsUnicas.length,
      },
      accionesFrecuentes: accionesHoy.map(a => ({
        accion:    a.accion,
        cantidad:  a._count.accion,
      })),
      ultimosLogins: await Promise.all(ultimosLogins.map(async l => {
        const u = l.usuarioId ? await prisma.usuario.findUnique({
          where: { id: l.usuarioId },
          select: { nombre: true, apellido: true, email: true, rol: true,
            sede: { select: { nombre: true } } },
        }).catch(() => null) : null;
        return {
          id:      l.id,
          usuario: u ? `${u.nombre} ${u.apellido}` : 'Desconocido',
          email:   u?.email,
          rol:     u?.rol,
          sede:    u?.sede?.nombre,
          ip:      l.ip,
          fecha:   l.createdAt,
        };
      })),
    });
  } catch (err) { next(err); }
};

module.exports = { listarLogs, statsLogs, opcionesLogs, exportarLogs };