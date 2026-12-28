const prisma = require('../utils/prisma');
const { anotarMovimiento } = require('../utils/onuMovimientos');
const { validarCodigoOnu, buscarOnuPorCodigo, errorCodigo, obtenerReglas, candidatosBusqueda } = require('../utils/codigoOnu');
const { clasificarOnu } = require('../utils/onuSituacion');
const { denegarSede } = require('../utils/sectores');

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
    if (await denegarSede(req, res, sedeId, 'No tienes acceso a esta sede')) return; // NOC con sectores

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
    if (duplicada) return res.status(409).json({ error: `El PON-SN "${duplicada.codigoPon}" ya esta registrado`, codigo: 'duplicado' });

    const producto = await prisma.producto.findUnique({ where: { id: productoId } });
    if (!producto || !producto.estado) return res.status(404).json({ error: 'Producto no encontrado o inactivo' });
    if (!isOnuProduct(producto)) return res.status(400).json({ error: 'El PON-SN solo puede registrarse en productos ONU' });

    const onu = await prisma.onu.create({
      data: { productoId, sedeId, codigoPon },
      include: { producto: true },
    });
    await anotarMovimiento(prisma, onu, { tipo: 'REGISTRO', sedeId, usuarioId: req.usuario?.id });

    res.status(201).json(mapOnu(onu));
  } catch (err) {
    // Carrera: otro usuario registró el mismo código justo antes
    if (err?.code === 'P2002') return res.status(409).json({ error: 'El PON-SN ya esta registrado', codigo: 'duplicado' });
    next(err);
  }
};

// ── Reingreso de ONUs recicladas/recogidas (el código PON-SN es único global) ──

// Conexión de la ONU en las OLTs (monitoreo SNMP). Prefiere la fila 'working'; si no hay, la más reciente.
async function buscarConexionOlt(entrada, codigoGuardado) {
  try {
    const reglas = await obtenerReglas();
    const cands = new Set([...candidatosBusqueda(entrada, reglas), ...(codigoGuardado ? candidatosBusqueda(codigoGuardado, reglas) : [])]);
    const sinSep = [...new Set([...cands].map(c => c.replace(/[\s\-:.]/g, '')))].filter(Boolean);
    if (!sinSep.length) return null;
    const filas = await prisma.$queryRaw`
      SELECT olt_id, puerto, onu_id, estado FROM onu_estado_actual
      WHERE serie IS NOT NULL
        AND regexp_replace(upper(serie), '[[:space:].:-]', '', 'g') = ANY(${sinSep})
      ORDER BY (estado = 'working') DESC, actualizado_en DESC
      LIMIT 1`;
    if (!filas.length) return null;
    const f = filas[0];
    const olt = await prisma.olt.findUnique({ where: { id: f.olt_id }, select: { nombre: true } }).catch(() => null);
    return { oltId: f.olt_id, oltNombre: olt?.nombre || null, puerto: f.puerto, onuId: f.onu_id, estado: f.estado };
  } catch (_) { return null; }
}

// Calcula la situación de un código en el servidor (nunca se confía en el cliente)
async function situacionDeCodigo(entrada, sedeRefId) {
  const onu = await buscarOnuPorCodigo(prisma, entrada);
  if (!onu) return null;
  const [producto, sede, tecnico, conexion] = await Promise.all([
    prisma.producto.findUnique({ where: { id: onu.productoId }, select: { id: true, nombre: true } }),
    prisma.sede.findUnique({ where: { id: onu.sedeId }, select: { id: true, nombre: true } }),
    onu.tecnicoId ? prisma.tecnico.findUnique({ where: { id: onu.tecnicoId }, include: { usuario: { select: { nombre: true, apellido: true } } } }) : null,
    buscarConexionOlt(entrada, onu.codigoPon),
  ]);
  let orden = null;
  if (onu.cliente && !String(onu.cliente).includes('#')) {
    const o = await prisma.ordenServicio.findUnique({ where: { id: onu.cliente }, select: { id: true, nServicio: true, abonado: true, contrato: true, sedeId: true } }).catch(() => null);
    if (o) {
      const so = o.sedeId ? await prisma.sede.findUnique({ where: { id: o.sedeId }, select: { nombre: true } }) : null;
      orden = { ...o, sedeNombre: so?.nombre || null };
    }
  }
  const tecnicoNombre = tecnico ? `${tecnico.usuario.nombre} ${tecnico.usuario.apellido}`.trim() : null;
  const r = clasificarOnu(onu, { sedeRefId, sedeNombre: sede?.nombre, tecnicoNombre, orden, conexion });
  return { onu, producto, sede, orden, conexion, ...r };
}

const estadoCodigo = async (req, res, next) => {
  try {
    const codigo = req.query.codigo;
    if (!normalizePon(codigo)) return res.status(400).json({ error: 'Indica el PON-SN' });
    const sedeRefId = getSedeId(req) || null;
    const s = await situacionDeCodigo(codigo, sedeRefId);
    if (!s) return res.json({ existe: false });
    res.json({
      existe: true,
      onu: { id: s.onu.id, codigoPon: s.onu.codigoPon, producto: s.producto, sede: s.sede },
      situacion: s.situacion,
      detalle: s.detalle,
      conectadaEnOlt: s.conectadaEnOlt,
      conexion: s.conexion ? { oltNombre: s.conexion.oltNombre, puerto: s.conexion.puerto, onuId: s.conexion.onuId, estado: s.conexion.estado } : null,
      puedeReingresar: s.puedeReingresar,
      mensaje: s.mensaje,
    });
  } catch (err) { next(err); }
};

// POST /api/onus/reingresar — la ONU ya existe (reciclada/recogida): se actualiza la misma fila, nunca se duplica.
// Stock: BUENA suma como revisarRecojo "bueno" / reingresarOnuSalidaDirecta; MALOGRADA no suma, como revisarRecojo "malogrado".
const reingresar = async (req, res, next) => {
  try {
    const sedeId = getSedeId(req);
    const productoId = Number(req.body.producto_id || req.body.productoId);
    const entrada = req.body.codigo || req.body.codigo_pon || req.body.codigoPon;
    const condicion = req.body.condicion;
    const motivo = String(req.body.motivo ?? '').trim();

    if (!sedeId || !productoId || !normalizePon(entrada)) return res.status(400).json({ error: 'Producto, sede y PON-SN son obligatorios' });
    if (!['BUENA', 'MALOGRADA'].includes(condicion)) return res.status(400).json({ error: 'Indica si llegó en buen estado o malograda' });
    if (motivo.length > 200) return res.status(400).json({ error: 'El motivo admite máximo 200 caracteres' });

    const producto = await prisma.producto.findUnique({ where: { id: productoId } });
    if (!producto || !producto.estado) return res.status(404).json({ error: 'Producto no encontrado o inactivo' });
    if (!isOnuProduct(producto)) return res.status(400).json({ error: 'El PON-SN solo puede registrarse en productos ONU' });
    const sedeDestino = await prisma.sede.findUnique({ where: { id: sedeId }, select: { id: true } });
    if (!sedeDestino) return res.status(400).json({ error: 'Sede no encontrada' });

    const s = await situacionDeCodigo(entrada, sedeId);
    if (!s) return res.status(404).json({ error: 'Ese PON-SN no está registrado; regístralo como nuevo' });
    if (!s.puedeReingresar) return res.status(409).json({ error: s.mensaje, codigo: s.situacion });

    const previo = s.onu;
    const detalleAnterior = [
      `Situación anterior: ${s.situacion}`,
      s.orden ? `orden ${s.orden.nServicio} - ${s.orden.abonado}` : (s.situacion === 'INSTALADA' ? `orden ${previo.cliente}` : null),
      s.sede?.nombre ? `sede anterior: ${s.sede.nombre}` : null,
      `condición: ${condicion}`,
      motivo ? `motivo: ${motivo}` : null,
    ].filter(Boolean).join(' | ');

    await prisma.$transaction(async (tx) => {
      // Update condicional: si alguien la movió mientras tanto, no se pisa
      const r = await tx.onu.updateMany({
        where: { id: previo.id, tecnicoId: previo.tecnicoId, cliente: previo.cliente, salidaDirecta: previo.salidaDirecta, sedeId: previo.sedeId },
        data: {
          sedeId, productoId, tecnicoId: null, cliente: null,
          salidaDirecta: condicion === 'MALOGRADA', // malograda: no disponible/asignable (igual que revisarRecojo)
        },
      });
      if (r.count !== 1) { const e = new Error('La ONU cambió, vuelve a intentar'); e.status409 = true; throw e; }

      const esRetiro = s.situacion === 'INSTALADA';
      const comentario = `Reingreso manual de ONU ${previo.codigoPon}${motivo ? ` — ${motivo}` : ''}`;

      if (condicion === 'BUENA') {
        await tx.stockSede.upsert({
          where: { sedeId_productoId: { sedeId, productoId } },
          create: { sedeId, productoId, cantidad: 1 },
          update: { cantidad: { increment: 1 } },
        });
        await tx.producto.update({ where: { id: productoId }, data: { stockTotal: { increment: 1 } } });
        await tx.entradaStock.create({
          data: { productoId, cantidad: 1, registradoPor: String(req.usuario.id), sedeId, comentario },
        });
      }

      // Recojo/OnuReciclada: la lista de malogrados (y el rastro de retiros) vive en onus_recicladas, que exige un recojo
      if (condicion === 'MALOGRADA' || esRetiro) {
        const recojo = await tx.recojo.create({
          data: {
            tecnicoId: 'reingreso-manual',
            cliente: s.orden?.abonado || null,
            tipoEquipo: 'ONU',
            estado: condicion === 'MALOGRADA' ? 'malogrado' : 'entregado',
            registradoPor: String(req.usuario.id),
            comentario,
            grupoOrden: s.orden?.id || (s.situacion === 'INSTALADA' ? previo.cliente : null),
            codigoPon: previo.codigoPon,
            productoId,
            sedeId,
          },
        });
        await tx.onuReciclada.create({
          data: {
            recojoId: recojo.id, tipoEquipo: 'ONU', onuId: previo.id, codigoPon: previo.codigoPon, productoId, sedeId,
            estado: condicion === 'MALOGRADA' ? 'malogrado' : 'revision',
            comentario: motivo || (condicion === 'MALOGRADA' ? 'Reingresada como malograda' : 'Reingreso manual'),
            revisadoPor: String(req.usuario.id),
          },
        });
      }

      await anotarMovimiento(tx, previo, {
        tipo: 'REINGRESO_RECICLADA', sedeId, sedeDestinoId: sedeId, detalle: detalleAnterior, usuarioId: req.usuario?.id,
      });
    });

    prisma.logActividad.create({
      data: {
        usuarioId: req.usuario?.id || null, accion: 'ONU_REINGRESO', tabla: 'onus', registroId: String(previo.id),
        detalles: { codigoPon: previo.codigoPon, situacion: s.situacion, condicion, motivo: motivo || null, sedeAnterior: previo.sedeId, sedeDestino: sedeId, orden: s.orden ? { nServicio: s.orden.nServicio, abonado: s.orden.abonado } : null },
        ip: req.ip,
      },
    }).catch(() => {});

    res.json({ ok: true, message: condicion === 'BUENA' ? 'ONU reingresada al almacén' : 'ONU reingresada como malograda', onu: { id: previo.id, codigoPon: previo.codigoPon } });
  } catch (err) {
    if (err?.status409) return res.status(409).json({ error: err.message, codigo: 'cambio' });
    next(err);
  }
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

module.exports = { listar, crear, actualizarCodigo, estadoCodigo, reingresar };