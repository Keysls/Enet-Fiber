const { Prisma } = require('@prisma/client');
const prisma = require('../utils/prisma');
const { netoMetrosTraspaso, saldoTraspasable, tablaTraspasos } = require('../utils/traspasos');
const { anotarMovimiento, anotarMovimientos, movimientosPorReferencia } = require('../utils/onuMovimientos');
const { saldosPorSede, totalesPorProducto, elegirSedeConsumo } = require('../utils/inventarioSedes');
const { tecnicoTrabajaEn, puedeVerTecnico, sedeBaseDe, sedesExtraDe, visitantesDeSede } = require('../utils/sedeApoyo');
const { fechaDelPanel } = require('../utils/fechaPeru');
const { resolverCodigoOnu, anotarFueraDeFormato, candidatosBusqueda } = require('../utils/codigoOnu');
const { notificacionRequerimiento, enviarCorreoConSede, baseTemplate } = require('../utils/mailer');
const { decrypt } = require('./olt/encryption');
const { verificarYAlertarStockBajo, notificarIngreso } = require('../utils/stockAlertas');
const { notificarEnvioPendiente, verificarAlertaStock } = require('../services/notificaciones.service');
const envioRecepcion = require('../utils/envioRecepcion');

const toInt = (value, fallback = 0) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
};

const uniqueNumericIds = (values = []) => {
  const ids = values.map(Number).filter(Number.isInteger);
  return [...new Set(ids)];
};

// Error de negocio: el handler global lo responde como 400 con { error }.
const errorNegocio = (mensaje) => {
  const err = new Error(mensaje);
  err.status = 400;
  return err;
};

const decrementStockSede = async (tx, { sedeId, productoId, cantidad }) => {
  const result = await tx.stockSede.updateMany({
    where: { sedeId, productoId, cantidad: { gte: cantidad } },
    data: { cantidad: { decrement: cantidad } },
  });
  if (result.count !== 1) throw errorNegocio(`Stock insuficiente para producto ID ${productoId}`);
};

const decrementProductoTotal = async (tx, { productoId, cantidad }) => {
  const result = await tx.producto.updateMany({
    where: { id: productoId, stockTotal: { gte: cantidad } },
    data: { stockTotal: { decrement: cantidad } },
  });
  if (result.count !== 1) throw errorNegocio(`Stock global insuficiente para producto ID ${productoId}`);
};

// Productos ONU (los que tienen filas Onu): las unidades "sin código" son el stock
// numérico (StockSede) menos las ONUs con código aún disponibles. Si piden más sin
// código de las que hay, hay que elegir el resto por código. Bloquea la fila de
// stock (FOR UPDATE) para que dos operaciones simultáneas no pasen la validación a
// la vez (la segunda espera y ve el stock ya descontado). Sin filas Onu no hace nada.
const validarMaxSinCodigoOnu = async (tx, { sedeId, productoId, cantidad }) => {
  const filasOnu = await tx.onu.count({ where: { productoId } });
  if (filasOnu === 0) return;
  await tx.$queryRaw`SELECT 1 FROM stock_sede WHERE sede_id = ${sedeId} AND producto_id = ${productoId} FOR UPDATE`;
  const stockOrigen = await tx.stockSede.findUnique({
    where: { sedeId_productoId: { sedeId, productoId } },
    select: { cantidad: true },
  });
  const conCodigoDisp = await tx.onu.count({
    where: {
      productoId, sedeId, codigoPon: { not: null },
      tecnicoId: null, cliente: null, salidaDirecta: false,
    },
  });
  const sinCodigoDisp = Math.max(0, (stockOrigen?.cantidad || 0) - conCodigoDisp);
  if (cantidad > sinCodigoDisp) {
    const prod = await tx.producto.findUnique({ where: { id: productoId }, select: { nombre: true } });
    throw errorNegocio(`Solo hay ${sinCodigoDisp} ONU(s) sin código disponibles de ${prod?.nombre || `producto ${productoId}`}; elige las demás por código`);
  }
};

const getSedeId = (req) => {
  if (['ADMIN','SECRETARIA','SUPERVISOR'].includes(req.usuario?.rol)) return req.usuario.sedeId;
  return req.query.sede_id || req.query.sedeId || req.body?.sede_id || req.body?.sedeId || req.usuario?.sedeId;
};

const mapStock = (row) => ({
  id: row.id,
  cantidad: row.cantidad,
  producto_id: row.productoId,
  producto: row.producto?.nombre,
  codigo: row.producto?.codigo,
  categoria: row.producto?.categoria,
  unidad: row.producto?.unidad,
  stock_minimo: row.producto?.stockMinimo,
  es_medible: row.producto?.esMedible,
  metros_por_unidad: row.producto?.metrosPorUnidad,
  metros_disponibles: row.producto?.esMedible && row.producto?.metrosPorUnidad
    ? row.cantidad * row.producto.metrosPorUnidad
    : null,
});

const verStock = async (req, res, next) => {
  try {
    const sedeId = getSedeId(req);
    if (!sedeId) return res.status(400).json({ error: 'Debe indicar una sede' });

    const { q } = req.query;
    const stock = await prisma.stockSede.findMany({
      where: {
        sedeId,
        ...(q && {
          producto: {
            OR: [
              { nombre: { contains: q, mode: 'insensitive' } },
              { codigo: { contains: q, mode: 'insensitive' } },
            ],
          },
        }),
      },
      include: { producto: true },
      orderBy: { producto: { nombre: 'asc' } },
      //take: 20,
    });

    res.json(stock.map(mapStock));
  } catch (err) { next(err); }
};

const entradaStock = async (req, res, next) => {
  try {
    const sedeId = getSedeId(req);
    const items = Array.isArray(req.body.items)
      ? req.body.items
      : [{ producto_id: req.body.producto_id ?? req.body.productoId, cantidad: req.body.cantidad }];

    if (!sedeId || items.length === 0) {
      return res.status(400).json({ error: 'Faltan campos obligatorios' });
    }

    await prisma.$transaction(async (tx) => {
      const normalized = new Map();
      for (const item of items) {
        const productoId = Number(item.producto_id ?? item.productoId);
        const cantidad = toInt(item.cantidad);
        if (!productoId || cantidad <= 0) throw new Error('Producto o cantidad invalidos');
        normalized.set(productoId, (normalized.get(productoId) || 0) + cantidad);
      }

      for (const [productoId, cantidad] of normalized.entries()) {
        await tx.entradaStock.create({
          data: {
            productoId,
            cantidad,
            registradoPor: req.usuario?.id ? String(req.usuario.id) : null,
            sedeId: String(sedeId),
            comentario: req.body.comentario || req.body.motivo || null,
            fecha: fechaDelPanel(req.body.fechaEntrada) || new Date(),
          },
        });
        await tx.producto.update({ where: { id: productoId }, data: { stockTotal: { increment: cantidad } } });
        await tx.stockSede.upsert({
          where: { sedeId_productoId: { sedeId: String(sedeId), productoId } },
          create: { sedeId: String(sedeId), productoId, cantidad },
          update: { cantidad: { increment: cantidad } },
        });
      }
    });

    res.json({ ok: true, message: 'Entrada registrada correctamente' });

    // Correo: notificar ingreso (solo sede principal, fire-and-forget)
    notificarIngreso(sedeId, items.map(i => ({
      productoId: Number(i.producto_id ?? i.productoId),
      cantidad:   Number(i.cantidad),
    })), { usuarioId: req.usuario?.id, comentario: req.body.comentario || null }).catch(() => {});

    // Log de auditoría (fuera de la transacción para no bloquearla)
    await prisma.logActividad.create({
      data: {
        usuarioId:  req.usuario?.id || null,
        accion:     'ENTRADA_STOCK',
        tabla:      'entradas_stock',
        detalles:   { sedeId, items: items.map(i => ({ productoId: i.producto_id ?? i.productoId, cantidad: i.cantidad })), comentario: req.body.comentario || null },
        ip:         req.ip,
      },
    }).catch(() => {}); // no fallar si el log falla
  } catch (err) {
    console.error('ERROR entradaStock:', err.message);
    next(err);
  }
};

// tecnicoId es UUID String en este sistema
const asignarItems = async (tx, { sedeId, tecnicoId, registradoPor, items = [] }) => {
  const tecnico = await tx.tecnico.findUnique({
    where: { id: tecnicoId },           // UUID String
    include: { usuario: true },
  });

  if (!tecnico || !tecnico.activo) throw new Error('Tecnico no disponible');
  // Sede base o sede extra activa del técnico (una sede extra le puede dar material de su almacén)
  if (!(await tecnicoTrabajaEn(tecnico, sedeId, tx))) {
    throw new Error('El tecnico no pertenece a la sede seleccionada');
  }

  for (const item of items) {
    const productoId = Number(item.producto_id ?? item.productoId);
    const cantidad = toInt(item.cantidad);
    if (!productoId || cantidad <= 0) throw new Error('Producto o cantidad invalidos');

    // Guarda contra doble clic/doble envío accidental desde el panel admin
    // (esta acción es manual, no una cola de reintentos automáticos, así que
    // un envío duplicado real y voluntario segundos después sigue permitido —
    // solo se bloquea un duplicado casi instantáneo del mismo click).
    // IMPORTANTE: incluir codigoPon en la comparación — si no, al asignar
    // varias ONUs del mismo modelo en una sola operación (mismo producto y
    // cantidad:1 cada una, llamadas en milisegundos de diferencia), este
    // seguro las trataba como "el mismo clic duplicado" y se saltaba todas
    // menos la primera, sin descontar stock ni dejar registro en el
    // historial para el resto (bug real detectado: asignar 3 ONUs solo
    // registraba 1 entrega y descontaba 1 del stock de la sede).
    const codigoPon = item.codigoPon || null;
    const entregaReciente = await tx.entregaTecnico.findFirst({
      where: {
        tecnicoId, productoId, sedeId, cantidad, codigoPon,
        fecha: { gte: new Date(Date.now() - 5000) },
      },
    });
    if (entregaReciente) continue;

    await tx.entregaTecnico.create({
      data: { productoId, tecnicoId, sedeId, cantidad, registradoPor: String(registradoPor), codigoPon },
    });

    await decrementStockSede(tx, { sedeId, productoId, cantidad });

    await tx.asignacionTecnico.upsert({
      where: { tecnicoId_productoId_sedeId: { tecnicoId, productoId, sedeId } },
      create: { tecnicoId, productoId, sedeId, cantidad },
      update: { cantidad: { increment: cantidad } },
    });
  }
};

const salidaStock = async (req, res, next) => {
  try {
    const sedeId = getSedeId(req);
    const tecnicoId = req.body.tecnico_id || req.body.tecnicoId;   // UUID String
    const productoId = Number(req.body.producto_id ?? req.body.productoId);
    const cantidad = toInt(req.body.cantidad);

    if (!sedeId || !tecnicoId || !productoId || cantidad <= 0) {
      return res.status(400).json({ error: 'Faltan campos obligatorios' });
    }

    await prisma.$transaction(tx => asignarItems(tx, {
      sedeId,
      tecnicoId,
      registradoPor: req.usuario.id,
      items: [{ producto_id: productoId, cantidad }],
    }));

    // Verificar alerta de stock
    try {
      const productoId = Number(req.body.producto_id ?? req.body.productoId);
      if (sedeId && productoId) await verificarAlertaStock(sedeId, productoId);
      verificarYAlertarStockBajo(sedeId, [productoId]).catch(() => {}); // correo
    } catch (_) {}

    res.json({ ok: true, message: 'Salida registrada correctamente' });

    await prisma.logActividad.create({
      data: {
        usuarioId: req.usuario?.id || null,
        accion:    'SALIDA_STOCK_TECNICO',
        tabla:     'entregas_tecnico',
        detalles:  { sedeId, tecnicoId, productoId, cantidad },
        ip:        req.ip,
      },
    }).catch(() => {});
  } catch (err) { next(err); }
};

const salidaStockMultiple = async (req, res, next) => {
  try {
    const sedeId = getSedeId(req);
    const tecnicoId = req.body.tecnico_id || req.body.tecnicoId;   // UUID String
    const items = req.body.items || [];

    if (!sedeId || !tecnicoId || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'Faltan campos obligatorios' });
    }

    await prisma.$transaction(tx => asignarItems(tx, {
      sedeId,
      tecnicoId,
      registradoPor: req.usuario.id,
      items,
    }));

    res.json({ ok: true, message: 'Salida multiple registrada correctamente' });

    // Correo: alerta stock bajo (solo sede principal, fire-and-forget)
    const productoIds = items.map(i => Number(i.producto_id ?? i.productoId)).filter(Boolean);
    verificarYAlertarStockBajo(sedeId, productoIds).catch(() => {});

  } catch (err) { next(err); }
};

const asignarCompleto = async (req, res, next) => {
  try {
    const sedeId = getSedeId(req);
    const tecnicoId = req.body.tecnico_id || req.body.tecnicoId;   // UUID String

    if (!sedeId || !tecnicoId) return res.status(400).json({ error: 'Faltan campos obligatorios' });

    await prisma.$transaction(async (tx) => {
      await asignarItems(tx, {
        sedeId,
        tecnicoId,
        registradoPor: req.usuario.id,
        items: req.body.items || [],
      });

      for (const onuId of uniqueNumericIds(req.body.onu_ids || req.body.onuIds || [])) {
        // Disponibilidad: sin tecnicoId y sin salidaDirecta (ya no hay activacionId/averiaId)
        const onu = await tx.onu.findFirst({
          where: {
            id: Number(onuId),
            sedeId,
            codigoPon: { not: null },
            tecnicoId: null,
            salidaDirecta: false,
          },
        });
        if (!onu) throw new Error(`ONU ID ${onuId} no disponible`);

        await tx.onu.update({ where: { id: onu.id }, data: { tecnicoId } });
        await asignarItems(tx, {
        sedeId,
        tecnicoId,
        registradoPor: req.usuario.id,
        items: [{ producto_id: onu.productoId, cantidad: 1, codigoPon: onu.codigoPon }],
      });
      }
    });

    // Verificar alerta de stock — items normales + ONUs
    try {
      const items  = req.body.items || [];
      const onuIds = uniqueNumericIds(req.body.onu_ids || req.body.onuIds || []);

      const productosAfectados = new Set(
        items.map(i => Number(i.producto_id ?? i.productoId)).filter(Boolean)
      );

      // Para las ONUs, buscar su productoId directamente en la BD
      if (onuIds.length > 0) {
        const onus = await prisma.onu.findMany({
          where:  { id: { in: onuIds } },
          select: { productoId: true },
        });
        onus.forEach(o => productosAfectados.add(o.productoId));
      }

      for (const productoId of productosAfectados) {
        await verificarAlertaStock(sedeId, productoId);
      }
      verificarYAlertarStockBajo(sedeId, [...productosAfectados]).catch(() => {}); // correo
    } catch (_) {}

    res.json({ ok: true, message: 'Asignacion registrada correctamente' });
  } catch (err) { next(err); }
};

const salidaDirecta = async (req, res, next) => {
  try {
    const sedeId = getSedeId(req);
    const { comentario } = req.body;
    const items = req.body.items || [];
    const onuIds = uniqueNumericIds(req.body.onu_ids || req.body.onuIds || []);

    if (!sedeId || !comentario?.trim() || (items.length === 0 && onuIds.length === 0)) {
      return res.status(400).json({ error: 'Faltan campos obligatorios' });
    }

    await prisma.$transaction(async (tx) => {
      // ── ONUs específicas por código PON (elegidas explícitamente) ──
      // Se procesan PRIMERO. La cantidad de cada item es el TOTAL a sacar del
      // producto (sin código + códigos elegidos); aquí se restan las explícitas.
      // Cada ONU se reclama con un updateMany condicionado: si otra operación la
      // tomó en paralelo (o tiene cliente/técnico/salida directa) count !== 1.
      const onusExplicitasPorProducto = new Map();
      for (const onuId of onuIds) {
        const onu = await tx.onu.findUnique({ where: { id: Number(onuId) } });
        if (!onu) throw errorNegocio(`ONU ${onuId} ya no está disponible`);

        const reclamo = await tx.onu.updateMany({
          where: { id: onu.id, sedeId, tecnicoId: null, cliente: null, salidaDirecta: false },
          data: { salidaDirecta: true },
        });
        if (reclamo.count !== 1) throw errorNegocio(`ONU ${onu.codigoPon || onu.id} ya no está disponible`);

        await decrementStockSede(tx, { sedeId, productoId: onu.productoId, cantidad: 1 });
        await decrementProductoTotal(tx, { productoId: onu.productoId, cantidad: 1 });
        const salida = await tx.salidaDirecta.create({
          data: { productoId: onu.productoId, sedeId, cantidad: 1, comentario, registradoPor: String(req.usuario.id) },
        });
        await anotarMovimiento(tx, onu, {
          tipo: 'SALIDA_DIRECTA', sedeId, referencia: salida.id, detalle: comentario, usuarioId: req.usuario.id,
        });
        onusExplicitasPorProducto.set(onu.productoId, (onusExplicitasPorProducto.get(onu.productoId) || 0) + 1);
      }

      // ── Items por cantidad ──
      const normalized = new Map();
      for (const item of items) {
        const productoId = Number(item.producto_id ?? item.productoId);
        const cantidad = toInt(item.cantidad);
        if (!productoId || cantidad <= 0) throw errorNegocio('Producto o cantidad invalidos');
        normalized.set(productoId, (normalized.get(productoId) || 0) + cantidad);
      }

      for (const [productoId, cantidadTotal] of normalized.entries()) {
        const yaExplicitas = onusExplicitasPorProducto.get(productoId) || 0;
        const cantidad = cantidadTotal - yaExplicitas; // unidades SIN código pedidas
        if (cantidad < 0) throw errorNegocio(`Cantidad inválida para producto ID ${productoId}: hay más códigos seleccionados que la cantidad total`);
        if (cantidad === 0) continue;

        // Productos ONU: máximo sin código = stock - ONUs con código disponibles.
        await validarMaxSinCodigoOnu(tx, { sedeId, productoId, cantidad });

        // Marcar como salida directa las filas Onu sin código (si existen), cada una
        // con updateMany condicionado; el resto es stock numérico sin fila.
        let marcadas = 0;
        const probadas = new Set();
        while (marcadas < cantidad) {
          const candidatas = await tx.onu.findMany({
            where: {
              productoId, sedeId, codigoPon: null,
              tecnicoId: null, cliente: null, salidaDirecta: false,
              ...(probadas.size && { id: { notIn: [...probadas] } }),
            },
            select: { id: true },
            take: cantidad - marcadas,
          });
          if (candidatas.length === 0) break;
          for (const c of candidatas) {
            probadas.add(c.id);
            const r = await tx.onu.updateMany({
              where: { id: c.id, sedeId, tecnicoId: null, cliente: null, salidaDirecta: false },
              data: { salidaDirecta: true },
            });
            if (r.count === 1) marcadas++;
          }
        }

        await decrementStockSede(tx, { sedeId, productoId, cantidad });
        await decrementProductoTotal(tx, { productoId, cantidad });
        await tx.salidaDirecta.create({
          data: { productoId, sedeId, cantidad, comentario, registradoPor: String(req.usuario.id) },
        });
      }
    });

    // Verificar alerta de stock por cada producto afectado
    try {
      const items  = req.body.items || [];
      const onuIds = req.body.onu_ids || req.body.onuIds || [];
      const productosAfectados = new Set(items.map(i => Number(i.producto_id ?? i.productoId)).filter(Boolean));
      // Las ONUs también decrementan stock — sus productoIds los buscamos por id
      if (onuIds.length > 0) {
        const onus = await prisma.onu.findMany({ where: { id: { in: onuIds.map(Number) } }, select: { productoId: true } });
        onus.forEach(o => productosAfectados.add(o.productoId));
      }
      for (const productoId of productosAfectados) {
        await verificarAlertaStock(sedeId, productoId);
      }
      verificarYAlertarStockBajo(sedeId, [...productosAfectados]).catch(() => {}); // correo
    } catch (_) {}

    res.json({ ok: true, message: 'Salida directa registrada correctamente' });
  } catch (err) { next(err); }
};

const enviarProductosSede = async (req, res, next) => {
  try {
    const sedeOrigenId = getSedeId(req);
    const sedeDestinoId = req.body.sede_destino_id || req.body.sedeDestinoId;
    const guia = String(req.body.guia || '').trim();
    const comentario = req.body.comentario || null;
    const items = Array.isArray(req.body.items) ? req.body.items : [];
    const onuIds = uniqueNumericIds(req.body.onu_ids || req.body.onuIds || []);

    if (!sedeOrigenId || !sedeDestinoId || !guia || (items.length === 0 && onuIds.length === 0)) {
      return res.status(400).json({ error: 'Faltan campos obligatorios' });
    }
    if (sedeOrigenId === sedeDestinoId) {
      return res.status(400).json({ error: 'La sede destino debe ser diferente a la sede origen' });
    }

    await prisma.$transaction(async (tx) => {
      const destino = await tx.sede.findUnique({ where: { id: sedeDestinoId } });
      if (!destino || !destino.activo) throw errorNegocio('Sede destino no encontrada o inactiva');

      const envio = await tx.envio.create({
        data: {
          sedeId: sedeDestinoId,
          sedeOrigenId,
          usuarioId: req.usuario.id,
          guia,
          comentario,
          fechaEnvio: fechaDelPanel(req.body.fechaEnvio) || new Date(),
          estado: 'PENDIENTE',
        },
      });

      // ── ONUs específicas por código PON (elegidas explícitamente) ──
      // Se procesan PRIMERO. La cantidad de cada item es el TOTAL a enviar del
      // producto (sin código + códigos elegidos); aquí se restan las explícitas.
      // Cada ONU se reclama con un updateMany condicionado: si otro envío la
      // tomó en paralelo (o tiene cliente/técnico/salida directa) count !== 1.
      const onusExplicitasPorProducto = new Map();
      for (const onuId of onuIds) {
        const onu = await tx.onu.findUnique({ where: { id: Number(onuId) } });
        if (!onu) throw errorNegocio(`ONU ${onuId} ya no está disponible`);

        const reclamo = await tx.onu.updateMany({
          where: {
            id: onu.id, sedeId: sedeOrigenId, tecnicoId: null, cliente: null, salidaDirecta: false,
          },
          // Mover la ONU a la sede destino y MARCARLA como "en tránsito" con el envioId,
          // para identificarla al cancelar o confirmar.
          data: { sedeId: sedeDestinoId, cliente: `envio_pendiente#${envio.id}` },
        });
        if (reclamo.count !== 1) throw errorNegocio(`ONU ${onu.codigoPon || onu.id} ya no está disponible`);

        await anotarMovimiento(tx, onu, {
          tipo: 'ENVIO', sedeId: sedeOrigenId, sedeDestinoId, referencia: envio.id,
          detalle: [`Guía ${guia}`, comentario].filter(Boolean).join(' · '), usuarioId: req.usuario.id,
        });

        await decrementStockSede(tx, { sedeId: sedeOrigenId, productoId: onu.productoId, cantidad: 1 });
        await tx.envioDetalle.create({
          data: { envioId: envio.id, productoId: onu.productoId, cantidad: 1 },
        });
        onusExplicitasPorProducto.set(onu.productoId, (onusExplicitasPorProducto.get(onu.productoId) || 0) + 1);
      }

      // ── Items por cantidad ──
      const normalized = new Map();
      for (const item of items) {
        const productoId = Number(item.producto_id ?? item.productoId);
        const cantidad = toInt(item.cantidad);
        if (!productoId || cantidad <= 0) throw errorNegocio('Producto o cantidad invalidos');
        normalized.set(productoId, (normalized.get(productoId) || 0) + cantidad);
      }

      for (const [productoId, cantidadTotal] of normalized.entries()) {
        const yaExplicitas = onusExplicitasPorProducto.get(productoId) || 0;
        const cantidad = cantidadTotal - yaExplicitas; // unidades SIN código pedidas
        if (cantidad < 0) throw errorNegocio(`Cantidad inválida para producto ID ${productoId}: hay más códigos seleccionados que la cantidad total`);
        if (cantidad === 0) continue;

        // Productos ONU: máximo sin código = stock - ONUs con código disponibles.
        await validarMaxSinCodigoOnu(tx, { sedeId: sedeOrigenId, productoId, cantidad });

        // Marcar en tránsito las filas Onu sin código (si existen), cada una con
        // updateMany condicionado; si una falla por concurrencia se prueba otra.
        let marcadas = 0;
        const probadas = new Set();
        while (marcadas < cantidad) {
          const candidatas = await tx.onu.findMany({
            where: {
              productoId, sedeId: sedeOrigenId, codigoPon: null,
              tecnicoId: null, cliente: null, salidaDirecta: false,
              ...(probadas.size && { id: { notIn: [...probadas] } }),
            },
            select: { id: true },
            take: cantidad - marcadas,
          });
          if (candidatas.length === 0) break; // el resto es stock numérico sin fila
          for (const c of candidatas) {
            probadas.add(c.id);
            const r = await tx.onu.updateMany({
              where: { id: c.id, sedeId: sedeOrigenId, tecnicoId: null, cliente: null, salidaDirecta: false },
              data: { sedeId: sedeDestinoId, cliente: `envio_pendiente#${envio.id}` },
            });
            if (r.count === 1) marcadas++;
          }
        }

        // El origen se descuenta ahora por la cantidad sin código; el destino
        // solo se confirma en confirmarEnvio.
        await decrementStockSede(tx, { sedeId: sedeOrigenId, productoId, cantidad });
        await tx.envioDetalle.create({
          data: { envioId: envio.id, productoId, cantidad },
        });
      }
    });

    // Notificación (igual que antes)
    try {
      const todosItems = [
        ...items.map(i => ({ productoId: Number(i.producto_id ?? i.productoId), cantidad: toInt(i.cantidad) })),
      ];
      if (onuIds.length > 0) {
        const onus = await prisma.onu.findMany({ where: { id: { in: onuIds.map(Number) } }, select: { productoId: true } });
        onus.forEach(o => todosItems.push({ productoId: o.productoId, cantidad: 1 }));
      }
      const detallesParaNotif = [];
      for (const { productoId, cantidad } of todosItems) {
        const prod = await prisma.producto.findUnique({ where: { id: productoId }, select: { nombre: true } });
        if (prod) detallesParaNotif.push({ producto: prod.nombre, cantidad });
      }
      const sedeOrigen = await prisma.sede.findUnique({ where: { id: sedeOrigenId }, select: { nombre: true } });
      const envioCreado = await prisma.envio.findFirst({
        where: { sedeId: sedeDestinoId, sedeOrigenId, guia, estado: 'PENDIENTE' },
        orderBy: { createdAt: 'desc' },
      });
      if (envioCreado) {
        await notificarEnvioPendiente(envioCreado, detallesParaNotif, sedeOrigen?.nombre || 'otra sede');
      }
    } catch (notifErr) {
      console.error('[NOTIF] No se pudo crear notificación de envío:', notifErr.message);
    }

    res.json({ ok: true, message: 'Envio registrado correctamente' });

    // Correo: alerta stock bajo en sede origen tras el envío (solo si es sede principal)
    try {
      const pids = [
        ...items.map(i => Number(i.producto_id ?? i.productoId)).filter(Boolean),
      ];
      if (onuIds.length > 0) {
        const onus = await prisma.onu.findMany({ where: { id: { in: onuIds.map(Number) } }, select: { productoId: true } });
        onus.forEach(o => pids.push(o.productoId));
      }
      if (pids.length > 0) verificarYAlertarStockBajo(sedeOrigenId, [...new Set(pids)]).catch(() => {});
    } catch (_) {}

    await prisma.logActividad.create({
      data: {
        usuarioId: req.usuario?.id || null,
        accion:    'ENVIO_STOCK_SEDE',
        tabla:     'envios',
        detalles:  { sedeOrigenId, sedeDestinoId, guia, items: items.map(i => ({ productoId: i.producto_id ?? i.productoId, cantidad: i.cantidad })) },
        ip:        req.ip,
      },
    }).catch(() => {});
  } catch (err) { next(err); }
};

// Interruptor temporal (config_sistema) para marcar productos ya registrados al recibir envíos
const leerConfigRecepcion = async () => {
  try {
    const fila = await prisma.configSistema.findUnique({ where: { clave: envioRecepcion.CLAVE_CONFIG } });
    return { activo: fila?.valor?.activo === true };
  } catch { return { activo: false }; }
};

const verConfigRecepcion = async (req, res, next) => {
  try { res.json(await leerConfigRecepcion()); } catch (err) { next(err); }
};

const guardarConfigRecepcion = async (req, res, next) => {
  try {
    const v = envioRecepcion.validarConfig(req.body);
    if (!v.ok) return res.status(400).json({ error: v.error });
    const quien = req.usuario.email || String(req.usuario.id);
    await prisma.configSistema.upsert({
      where:  { clave: envioRecepcion.CLAVE_CONFIG },
      create: { clave: envioRecepcion.CLAVE_CONFIG, valor: v.valor, actualizadoPor: quien },
      update: { valor: v.valor, actualizadoPor: quien },
    });
    await prisma.logActividad.create({
      data: { usuarioId: req.usuario.id || null, accion: 'CONFIG_ENVIOS_RECEPCION', tabla: 'config_sistema', detalles: v.valor, ip: req.ip },
    }).catch(() => {});
    res.json(v.valor);
  } catch (err) { next(err); }
};

const confirmarEnvio = async (req, res, next) => {
  try {
    const envioId = Number(req.params.id);
    const { rol, sedeId: usuarioSedeId } = req.usuario;

    const envio = await prisma.envio.findUnique({
      where: { id: envioId },
      include: { detalles: true },
    });

    if (!envio) return res.status(404).json({ error: 'Envío no encontrado' });

    // ADMIN y SECRETARIA solo pueden confirmar envíos destinados a su propia sede.
    // SUPERADMIN y OPERADOR_NOC pueden confirmar cualquier envío.
    if (['ADMIN','SECRETARIA','SUPERVISOR'].includes(rol) && envio.sedeId !== usuarioSedeId) {
      return res.status(403).json({ error: 'No tienes permiso para confirmar este envío' });
    }

    if (envio.estado !== 'PENDIENTE') return res.status(400).json({ error: 'El envío ya fue procesado' });

    // Temporal: productos que la sede destino ya había registrado con entrada manual
    const pideYaRegistrado = Array.isArray(req.body?.yaRegistrado) && req.body.yaRegistrado.length > 0;
    let marcas = new Map();
    const comentarioYa = String(req.body?.comentario || '').trim();
    if (pideYaRegistrado) {
      const activo = (await leerConfigRecepcion()).activo;
      if (!envioRecepcion.puedeMarcarYaRegistrado({ rol, usuarioSedeId, envioSedeId: envio.sedeId, activo })) {
        return res.status(403).json({ error: 'No tienes permiso para marcar productos ya registrados' });
      }
      const v = envioRecepcion.validarYaRegistrado(req.body.yaRegistrado, envio.detalles, comentarioYa);
      if (!v.ok) return res.status(400).json({ error: v.error });
      marcas = v.marcas;
    }
    let ajustesTotal = [];

    await prisma.$transaction(async (tx) => {
      if (marcas.size > 0) {
        const productos = await tx.producto.findMany({
          where: { id: { in: uniqueNumericIds(envio.detalles.map(d => d.productoId)) } },
          select: { id: true, nombre: true, stockTotal: true },
        });
        const totales = new Map(productos.map(p => [p.id, Number(p.stockTotal)]));
        const nombres = new Map(productos.map(p => [p.id, p.nombre]));
        ajustesTotal = envioRecepcion.calcularMontos(envio.detalles, marcas, totales)
          .map(m => ({ ...m, nombre: nombres.get(m.productoId) || null }));
        for (const m of ajustesTotal) {
          if (m.sumarSede > 0) {
            await tx.stockSede.upsert({
              where: { sedeId_productoId: { sedeId: envio.sedeId, productoId: m.productoId } },
              create: { sedeId: envio.sedeId, productoId: m.productoId, cantidad: m.sumarSede },
              update: { cantidad: { increment: m.sumarSede } },
            });
          }
          if (m.descontarTotal > 0) {
            await tx.producto.update({ where: { id: m.productoId }, data: { stockTotal: { decrement: m.descontarTotal } } });
          }
        }
      } else {
      for (const detalle of envio.detalles) {
        await tx.stockSede.upsert({
          where: { sedeId_productoId: { sedeId: envio.sedeId, productoId: detalle.productoId } },
          create: { sedeId: envio.sedeId, productoId: detalle.productoId, cantidad: detalle.cantidad },
          update: { cantidad: { increment: detalle.cantidad } },
        });
      }
      }

      const onusRecibidas = await tx.onu.findMany({
        where: { cliente: `envio_pendiente#${envioId}` }, select: { id: true, codigoPon: true },
      });
      await anotarMovimientos(tx, onusRecibidas, {
        tipo: 'ENVIO_RECIBIDO', sedeId: envio.sedeOrigenId, sedeDestinoId: envio.sedeId, referencia: envioId,
        detalle: `Guía ${envio.guia}`, usuarioId: req.usuario.id,
      });

      // Limpiar la marca "en tránsito" de las ONUs — ya pertenecen a la sede destino
      await tx.onu.updateMany({
        where: { cliente: `envio_pendiente#${envioId}` },
        data:  { cliente: null },
      });

      await tx.envio.update({
        where: { id: envioId },
        data: { estado: 'RECIBIDO', fechaConfirmacion: new Date() },
      });
    });

    res.json({ ok: true, message: 'Envío confirmado correctamente' });

    if (marcas.size > 0) {
      await prisma.logActividad.create({
        data: {
          usuarioId: req.usuario?.id || null,
          accion:    'ENVIO_RECIBIDO_YA_REGISTRADO',
          tabla:     'envios',
          detalles:  {
            envioId, guia: envio.guia, sedeOrigenId: envio.sedeOrigenId, sedeDestinoId: envio.sedeId,
            productos: ajustesTotal.map(m => ({ productoId: m.productoId, nombre: m.nombre, enviado: m.enviado, yaRegistrado: m.yaRegistrado })),
            ajustesStockTotal: ajustesTotal.filter(m => m.yaRegistrado > 0)
              .map(m => ({ productoId: m.productoId, descontado: m.descontarTotal, ajustadoPorLimite: m.ajustado })),
            comentario: comentarioYa,
          },
          ip: req.ip,
        },
      }).catch(() => {});
    }

    // Correo: notificar ingreso si la sede destino es la sede principal
    notificarIngreso(envio.sedeId, envio.detalles.map(d => ({
      productoId: d.productoId,
      cantidad:   Number(d.cantidad) - (marcas.get(d.id) || 0),
    })).filter(i => i.cantidad > 0), {
      usuarioId:  req.usuario?.id,
      comentario: `Recepción de envío guía: ${envio.guia || envio.id}`,
    }).catch(() => {});

  } catch (err) { next(err); }
};

const cancelarEnvio = async (req, res, next) => {
  try {
    const envioId = Number(req.params.id);
    const { rol, sedeId: usuarioSedeId } = req.usuario;
    const motivo = String(req.body.motivo || '').trim();

    if (!motivo) return res.status(400).json({ error: 'Debe indicar el motivo de cancelación' });

    const envio = await prisma.envio.findUnique({
      where: { id: envioId },
      include: { detalles: true },
    });

    if (!envio) return res.status(404).json({ error: 'Envío no encontrado' });

    // ADMIN y SECRETARIA solo pueden cancelar envíos de su propia sede (como origen o destino).
    // SUPERADMIN y OPERADOR_NOC pueden cancelar cualquier envío.
    if (['ADMIN','SECRETARIA','SUPERVISOR'].includes(rol) &&
        envio.sedeId !== usuarioSedeId && envio.sedeOrigenId !== usuarioSedeId) {
      return res.status(403).json({ error: 'No tienes permiso para cancelar este envío' });
    }

    if (envio.estado !== 'PENDIENTE') return res.status(400).json({ error: 'El envío ya fue procesado' });

    await prisma.$transaction(async (tx) => {
      for (const detalle of envio.detalles) {
        await tx.stockSede.upsert({
          where: { sedeId_productoId: { sedeId: envio.sedeOrigenId, productoId: detalle.productoId } },
          create: { sedeId: envio.sedeOrigenId, productoId: detalle.productoId, cantidad: detalle.cantidad },
          update: { cantidad: { increment: detalle.cantidad } },
        });
      }

      // FIX DEFINITIVO Bug 2: las ONUs enviadas se marcaron con
      // cliente = "envio_pendiente#<id>" al momento del envío.
      // Eso nos permite encontrar EXACTAMENTE cuáles ONUs pertenecen a este envío
      // sin riesgo de mover ONUs de otra sede o de otro producto.
      const onusDevueltas = await tx.onu.findMany({
        where: { cliente: `envio_pendiente#${envioId}` }, select: { id: true, codigoPon: true },
      });
      await anotarMovimientos(tx, onusDevueltas, {
        tipo: 'ENVIO_CANCELADO', sedeId: envio.sedeOrigenId, sedeDestinoId: envio.sedeId, referencia: envioId,
        detalle: `Guía ${envio.guia} · ${motivo}`, usuarioId: req.usuario.id,
      });
      await tx.onu.updateMany({
        where: { cliente: `envio_pendiente#${envioId}` },
        data:  { sedeId: envio.sedeOrigenId, cliente: null },
      });

      await tx.envio.update({
        where: { id: envioId },
        data: { estado: 'CANCELADO', motivoCancelacion: motivo, fechaConfirmacion: new Date() },
      });
    });

    res.json({ ok: true, message: 'Envío cancelado y stock devuelto al origen' });

    // Correo: notificar ingreso en sede origen si es la sede principal (stock regresó)
    notificarIngreso(envio.sedeOrigenId, envio.detalles.map(d => ({
      productoId: d.productoId,
      cantidad:   Number(d.cantidad),
    })), {
      comentario: `Stock devuelto por cancelación de envío guía: ${envio.guia || envio.id}`,
    }).catch(() => {});
  } catch (err) { next(err); }
};

const listarEnviosPendientes = async (req, res, next) => {
  try {
    const sedeId = getSedeId(req);
    if (!sedeId) return res.status(400).json({ error: 'Debe indicar una sede' });

    const envios = await prisma.envio.findMany({
      where: { sedeId, estado: 'PENDIENTE' },
      include: {
        detalles: { include: { producto: true } },
        sedeOrigen: true,
      },
      orderBy: { fechaEnvio: 'desc' },
    });

    res.json(envios.map(e => ({
      id: e.id,
      guia: e.guia,
      comentario: e.comentario,
      fechaEnvio: e.fechaEnvio,
      sedeOrigen: e.sedeOrigen?.nombre,
      detalles: e.detalles.map(d => ({
        id: d.id,
        producto: d.producto.nombre,
        cantidad: d.cantidad,
      })),
    })));
  } catch (err) { next(err); }
};

const listarEnviosOrigen = async (req, res, next) => {
  try {
    const sedeOrigenId = getSedeId(req);
    if (!sedeOrigenId) return res.status(400).json({ error: 'Debe indicar una sede' });

    const envios = await prisma.envio.findMany({
      where: { sedeOrigenId },
      include: {
        detalles: { include: { producto: true } },
        sede: true,
      },
      orderBy: { fechaEnvio: 'desc' },
      take: 20,
    });

    res.json(envios.map(e => ({
      id: e.id,
      guia: e.guia,
      comentario: e.comentario,
      fechaEnvio: e.fechaEnvio,
      estado: e.estado,
      motivoCancelacion: e.motivoCancelacion,
      sedeDestino: e.sede?.nombre,
      detalles: e.detalles.map(d => ({
        producto: d.producto.nombre,
        cantidad: d.cantidad,
      })),
    })));
  } catch (err) { next(err); }
};

// Filtro de entregas de una sede: las que ELLA entregó (entrega.sedeId); las viejas sin sede, por la sede del técnico
const filtroEntregasSede = async (sedeId) => {
  if (!sedeId) return {};
  const ids = (await prisma.tecnico.findMany({ where: { usuario: { sedeId } }, select: { id: true } })).map(t => t.id);
  return { OR: [{ sedeId }, { sedeId: null, tecnicoId: { in: ids } }] };
};

const statsControlador = async (req, res, next) => {
  try {
    // GERENTE sin sede elegida: suma todas las sedes (sedeId queda undefined, sin filtro)
    const sedeId = getSedeId(req) || undefined;
    if (!sedeId && req.usuario.rol !== 'GERENTE') return res.status(400).json({ error: 'Debe indicar una sede' });

    const [tecnicos, totalProductos, stock, stockBajo, ultimasSalidas, asignaciones] = await Promise.all([
      prisma.tecnico.count({ where: { activo: true, usuario: { sedeId } } }),
      prisma.stockSede.count({ where: { sedeId } }),
      prisma.stockSede.aggregate({ where: { sedeId }, _sum: { cantidad: true } }),
      prisma.stockSede.findMany({
        where: {
          sedeId,
          OR: [
            { producto: { stockMinimo: { gt: 0 } } },  // tiene mínimo configurado
            { cantidad: { lte: 15 } },                  // o stock <= 15 (default)
          ],
        },
        include: { producto: true },
      }),
      prisma.entregaTecnico.findMany({

        where: await filtroEntregasSede(sedeId),
        include: { producto: true },
        orderBy: { fecha: 'desc' },
        take: 5,
      }),
      prisma.asignacionTecnico.groupBy({
        by: ['tecnicoId'],
        where: { sedeId },
        _sum: { cantidad: true },
      }),
    ]);

    const misTecnicos = await prisma.tecnico.findMany({
      where: { usuario: { sedeId } },
      include: { usuario: true },
      orderBy: { usuario: { nombre: 'asc' } },
    });

    const asignadosPorTecnico = new Map(asignaciones.map(a => [a.tecnicoId, Number(a._sum.cantidad || 0)]));

    // Técnicos de otra sede que también trabajan aquí (o que aún tienen material de esta sede)
    const visitantes = sedeId ? await visitantesDeSede(sedeId) : new Map();
    const visitantesFilas = visitantes.size
      ? await prisma.tecnico.findMany({
          where: { id: { in: [...visitantes.keys()] } },
          include: { usuario: { include: { sede: { select: { nombre: true } } } } },
          orderBy: { usuario: { nombre: 'asc' } },
        })
      : [];

    res.json({
      tecnicos,
      totalProductos,
      itemsEnSede: stock._sum.cantidad || 0,
      movimientosHoy: ultimasSalidas.length,
      stockBajo: stockBajo
        .filter(s => {
          const minimo   = s.producto.stockMinimo || 0;
          const umbral   = minimo > 0 ? minimo : 15;   // default 15 si no tiene mínimo
          return s.cantidad <= umbral;
        })
        .sort((a, b) => a.cantidad - b.cantidad)        // primero los más críticos
        .map(s => ({
          nombre: s.producto.nombre,
          stock:  s.cantidad,
          minimo: s.producto.stockMinimo > 0 ? s.producto.stockMinimo : 15,
        })),
      ultimasSalidas: ultimasSalidas.map(s => ({
        id: s.id,
        fecha: s.fecha,
        item: s.producto.nombre,
        cantidad: s.cantidad,
        tecnico_id: s.tecnicoId,
      })),
      misTecnicos: [...misTecnicos, ...visitantesFilas].map(t => ({
        id: t.id,
        nombre: `${t.usuario.nombre} ${t.usuario.apellido}`.trim(),
        email: t.usuario.email,
        estado: t.activo,
        sede_id: t.usuario.sedeId,
        itemsAsignados: asignadosPorTecnico.get(t.id) || 0,
        ...(visitantes.has(t.id) && { visitante: true, soloMaterial: visitantes.get(t.id).soloMaterial, sede_base: t.usuario.sede?.nombre ?? null }),
      })),
    });
  } catch (err) { next(err); }
};

const auditoriaControlador = async (req, res, next) => {
  try {
    const sedeId = req.query.sedeId || req.query.sede_id || (['ADMIN','SECRETARIA','SUPERVISOR'].includes(req.usuario?.rol) ? req.usuario.sedeId : null);
    // sedeId es opcional para SUPERADMIN/NOC — sin él ve todos los movimientos

    // Cargar sedes para resolver nombres desde sedeId
    const todasSedes = await prisma.sede.findMany({ select: { id: true, nombre: true } });
    const sedeNombre = (id) => todasSedes.find(s => s.id === id)?.nombre || null;

    const [entregas, consumos, salidas, entradas, envios, traspasosAud] = await Promise.all([
      prisma.entregaTecnico.findMany({
        where: {
          ...(sedeId && { OR: [{ sedeId }, { sedeId: null, tecnico: { usuario: { sedeId } } }] }),
        },
        select: {
          id: true, fecha: true, cantidad: true, tecnicoId: true, sedeId: true,
          productoId: true,
          codigoPon: true, 
          producto: { select: { nombre: true } },
          tecnico: { select: { usuario: { select: { nombre: true, apellido: true } } } },
        },
        orderBy: { fecha: 'desc' },
        take: 100,
      }),
      prisma.consumoTecnico.findMany({
        // Material de esta sede (sedeId) o gastado en una orden/trabajo de esta sede (sedeTrabajoId); los viejos sin sede, por la sede del técnico
        where: { ...(sedeId && { OR: [{ sedeId }, { sedeTrabajoId: sedeId }, { sedeId: null, sedeTrabajoId: null, tecnico: { usuario: { sedeId } } }] }) },
        select: {
          id: true, fecha: true, cantidad: true, tecnicoId: true, sedeId: true, sedeTrabajoId: true, motivo: true, descripcion: true,
          codigoPon: true,
          producto: { select: { nombre: true, esMedible: true, metrosPorUnidad: true } },
          tecnico: { select: { usuario: { select: { nombre: true, apellido: true } } } },
        },
        orderBy: { fecha: 'desc' },
        take: 100,
      }),
      prisma.salidaDirecta.findMany({
        where: { ...(sedeId && { sedeId }) },
        select: {
          id: true, fecha: true, cantidad: true, comentario: true, sedeId: true,
          producto: { select: { nombre: true } },
        },
        orderBy: { fecha: 'desc' },
        take: 100,
      }),
      prisma.entradaStock.findMany({
        where: { ...(sedeId && { sedeId }) },
        select: {
          id: true, fecha: true, cantidad: true, comentario: true, sedeId: true,
          producto: { select: { nombre: true } },
        },
        orderBy: { fecha: 'desc' },
        take: 100,
      }),
      prisma.envio.findMany({
        where: sedeId ? { OR: [{ sedeId }, { sedeOrigenId: sedeId }] } : {},
        select: {
          id: true, fechaEnvio: true, guia: true, comentario: true,
          estado: true,
          motivoCancelacion: true,
          sedeOrigenId: true, sedeId: true,
          sede:       { select: { nombre: true } },   // sede destino
          sedeOrigen: { select: { nombre: true } },   // sede origen
          detalles: {
            select: {
              cantidad: true,
              producto: { select: { nombre: true } },
            },
          },
        },
        orderBy: { fechaEnvio: 'desc' },
        take: 100,
      }),
      (await tablaTraspasos())
        ? prisma.traspasoTecnico.findMany({
            where: { ...(sedeId && { sedeId }) },
            include: { detalles: true },
            orderBy: { fecha: 'desc' },
            take: 100,
          })
        : [],
    ]);

    // Nombres de técnicos y productos de los traspasos
    const nomTecTras = {}, nomProdTras = {};
    if (traspasosAud.length) {
      const idsT = [...new Set(traspasosAud.flatMap(t => [t.tecnicoOrigenId, t.tecnicoDestinoId]))];
      const idsP = [...new Set(traspasosAud.flatMap(t => t.detalles.map(d => d.productoId)))];
      const [tecs, prods] = await Promise.all([
        prisma.tecnico.findMany({ where: { id: { in: idsT } }, select: { id: true, usuario: { select: { nombre: true, apellido: true } } } }),
        prisma.producto.findMany({ where: { id: { in: idsP } }, select: { id: true, nombre: true } }),
      ]);
      for (const t of tecs) nomTecTras[t.id] = `${t.usuario?.nombre || ''} ${t.usuario?.apellido || ''}`.trim();
      for (const p of prods) nomProdTras[p.id] = p.nombre;
    }

    // Código de la ONU de cada salida directa (desde que se anotan los movimientos)
    const onusPorSalida = await movimientosPorReferencia('SALIDA_DIRECTA', salidas.map(s => s.id));
    const itemSalida = (s) => {
      const codigos = (onusPorSalida[String(s.id)] || []).map(m => m.codigoPon);
      return codigos.length ? `${s.producto.nombre} — ${codigos.join(', ')}` : s.producto.nombre;
    };

    // REEMPLAZA el bloque onusAsignadas y el map con:
    const rows = [
      ...entregas.map(e => ({
        id: e.id, fecha: e.fecha, tipo: 'salida',
        item: e.codigoPon
          ? `${e.producto.nombre} — ${e.codigoPon}`
          : e.producto.nombre,
        cantidad: e.cantidad,
        sede_material:  e.sedeId ? sedeNombre(e.sedeId) : null,
        tecnico_id:     e.tecnicoId,
        tecnico_nombre: e.tecnico?.usuario
          ? `${e.tecnico.usuario.nombre} ${e.tecnico.usuario.apellido}`.trim()
          : null,
      })),
      
      ...(await Promise.all(consumos.map(async c => {
         const cantBase = Number(c.cantidad);
          const esMedible = c.producto.esMedible && c.producto.metrosPorUnidad;
          const cantMostrar = cantBase; // ya viene en metros, no reconvertir
        // Buscar contrato/abonado desde la descripción "Orden: uuid"
        let nServicio = null, abonado = null, contrato = null;
        if (c.descripcion) {
          const match = c.descripcion.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
          if (match) {
            const orden = await prisma.ordenServicio.findUnique({
              where: { id: match[1] },
              select: { nServicio: true, abonado: true, contrato: true },
            }).catch(() => null);
            if (orden) { nServicio = orden.nServicio; abonado = orden.abonado; contrato = orden.contrato; }
          }
        }

        return {
          id: c.id, fecha: c.fecha, tipo: 'consumo',
          item: c.codigoPon 
            ? `${c.producto.nombre} — ${c.codigoPon}` 
            : c.producto.nombre,
          cantidad: esMedible ? `${cantMostrar} m` : cantMostrar,
          tecnico_id:     c.tecnicoId,
          tecnico_nombre: c.tecnico?.usuario ? `${c.tecnico.usuario.nombre} ${c.tecnico.usuario.apellido}`.trim() : null,
          motivo: c.motivo,
          sede_material: c.sedeId ? sedeNombre(c.sedeId) : null,
          sede_trabajo:  c.sedeTrabajoId ? sedeNombre(c.sedeTrabajoId) : null,
          comentario: c.descripcion,
          nServicio,
          abonado,
          contrato,
        };
      }))),


      // Traspasos entre técnicos: NO son consumo
      ...traspasosAud.flatMap(t => t.detalles.map(d => {
        const nomProd = nomProdTras[d.productoId] || `Producto ${d.productoId}`;
        const origenN = nomTecTras[t.tecnicoOrigenId] || null;
        const destinoN = nomTecTras[t.tecnicoDestinoId] || null;
        return {
          id: `${t.id}-${d.id}`, fecha: t.fecha, tipo: 'traspaso',
          item: d.codigoPon ? `${nomProd} — ${d.codigoPon}` : nomProd,
          cantidad: d.tipo === 'METROS' ? `${d.cantidad} m` : d.cantidad,
          tecnico_id: t.tecnicoOrigenId,
          tecnico_nombre: origenN,
          tecnico_destino: destinoN,
          comentario: t.comentario ? `${origenN} → ${destinoN} · ${t.comentario}` : `${origenN} → ${destinoN}`,
        };
      })),
      ...salidas.map(s => ({ id: s.id, fecha: s.fecha, tipo: 'salida_directa', item: itemSalida(s), cantidad: s.cantidad, comentario: s.comentario, sede_nombre: sedeNombre(s.sedeId), sedeId: s.sedeId || null })),
      ...entradas.map(e => ({ id: e.id, fecha: e.fecha, tipo: 'entrada', item: e.producto.nombre, cantidad: e.cantidad, comentario: e.comentario, sede_nombre: sedeNombre(e.sedeId), sedeId: e.sedeId || null })),
      ...envios.flatMap(e => e.detalles.map(d => ({
        id: e.id,
        fecha: e.fechaEnvio,
        tipo: sedeId ? (e.sedeOrigenId === sedeId ? 'envio_salida' : 'envio_entrada') : 'envio_salida',
        estado: e.estado,
        motivo_cancelacion: e.motivoCancelacion,
        item: d.producto.nombre,
        cantidad: d.cantidad,
        guia: e.guia,
        comentario: e.comentario || null,
        sede_nombre:   e.sedeOrigenId === sedeId
          ? e.sede?.nombre       // salida: mostrar destino
          : e.sedeOrigen?.nombre, // entrada: mostrar origen
        sede_destino:  e.sede?.nombre,
        sede_origen:   e.sedeOrigen?.nombre,
      }))),
    ].sort((a, b) => new Date(b.fecha) - new Date(a.fecha));

    res.json(rows);
  } catch (err) { next(err); }
};

// ── GET /api/stock/tecnico/:tecnicoId ────────────────────────
// Inventario asignado a un técnico específico
// ── POST /api/stock/recomposicion ─────────────────────────────
// Descuenta `descontar` unidades/metros del stock de un técnico como consumo
// RECOMPOSICION (positivo = gastó más; negativo = se había descontado de más).
// Mismo cálculo de disponible que el panel de inventario.
const recomponerInventario = async (req, res, next) => {
  try {
    const tecnicoId  = req.body.tecnicoId  || req.body.tecnico_id;
    const productoId = Number(req.body.productoId ?? req.body.producto_id);
    const descontar  = Number(req.body.descontar);
    const nota       = String(req.body.nota || '').trim();

    if (!tecnicoId || !Number.isInteger(productoId))
      return res.status(400).json({ error: 'Faltan técnico o producto' });
    if (!Number.isInteger(descontar) || descontar === 0)
      return res.status(400).json({ error: 'La cantidad a descontar debe ser un número entero distinto de 0' });
    if (nota.length < 3)
      return res.status(400).json({ error: 'Escribe una nota explicando el motivo de la recomposición' });

    const tecnico = await prisma.tecnico.findUnique({ where: { id: tecnicoId } });
    if (!tecnico) return res.status(404).json({ error: 'Técnico no encontrado' });
    if (req.usuario.rol === 'ADMIN' && tecnico.sedeId !== req.usuario.sedeId)
      return res.status(403).json({ error: 'Este técnico no pertenece a tu sede' });
    // Se recompone el material de la sede base; solo el SUPERADMIN puede indicar otra (body.sedeId)
    const sedeRec = (req.usuario.rol === 'SUPERADMIN' && req.body.sedeId) ? String(req.body.sedeId) : tecnico.sedeId;

    const resultado = await prisma.$transaction(async (tx) => {
      const asignacion = await tx.asignacionTecnico.findFirst({
        where:   { tecnicoId, productoId, sedeId: sedeRec },
        include: { producto: { select: { nombre: true, esMedible: true, metrosPorUnidad: true, unidad: true } } },
      });
      if (!asignacion) throw Object.assign(new Error('El técnico no tiene este producto asignado'), { status: 404 });

      const onusConCodigo = await tx.onu.count({ where: { tecnicoId, productoId } });
      if (onusConCodigo > 0)
        throw Object.assign(new Error('Este producto se maneja por código PON (ONUs); no se puede recomponer por cantidad'), { status: 422 });

      const medible = asignacion.producto.esMedible && asignacion.producto.metrosPorUnidad;
      const netoTras = medible ? ((await netoMetrosTraspaso(tx, tecnicoId, { sedeId: sedeRec }))[productoId] || 0) : 0;
      const total   = Number(asignacion.cantidad) * (medible ? asignacion.producto.metrosPorUnidad : 1) + netoTras;
      // Solo lo gastado de ESA sede (consumo sin sede = sede base)
      const filtroSedeConsumo = sedeRec === tecnico.sedeId ? { OR: [{ sedeId: sedeRec }, { sedeId: null }] } : { sedeId: sedeRec };
      const suma    = await tx.consumoTecnico.aggregate({ where: { tecnicoId, productoId, ...filtroSedeConsumo }, _sum: { cantidad: true } });
      const gastado = Number(suma._sum.cantidad || 0);
      const disponible = total - gastado;

      const unidad  = medible ? 'm' : (asignacion.producto.unidad || 'und');
      const ajuste  = descontar;
      const deseada = disponible - ajuste;
      if (deseada < 0)
        throw Object.assign(new Error(`No se puede descontar ${ajuste} ${unidad}: el técnico solo tiene ${disponible} ${unidad} disponibles`), { status: 422 });
      if (deseada > total)
        throw Object.assign(new Error(`El resultado (${deseada} ${unidad}) superaría lo asignado (${total} ${unidad})`), { status: 422 });

      const consumo = await tx.consumoTecnico.create({
        data: {
          tecnicoId, productoId,
          cantidad:    ajuste,
          motivo:      'RECOMPOSICION',
          descripcion: `Recomposición: ${nota}`,
          sedeId:      tecnico.sedeId,
        },
      });

      await tx.logActividad.create({
        data: {
          usuarioId:  req.usuario.id,
          accion:     'RECOMPOSICION_INVENTARIO',
          tabla:      'consumo_tecnico',
          registroId: String(consumo.id),
          detalles:   { tecnicoId, productoId, producto: asignacion.producto.nombre, disponibleAnterior: disponible, disponibleNuevo: deseada, ajuste, nota },
          ip:         req.ip,
        },
      });

      return { disponibleAnterior: disponible, disponibleNuevo: deseada, ajuste, producto: asignacion.producto.nombre };
    });

    res.json({ ok: true, ...resultado });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    next(err);
  }
};

const inventarioTecnico = async (req, res, next) => {
  try {
    const { tecnicoId } = req.params;

    const tecnico = await prisma.tecnico.findUnique({
      where: { id: tecnicoId },
      select: { id: true, sedeId: true, usuario: { select: { sedeId: true } } },
    });
    if (!tecnico) return res.status(404).json({ error: 'Técnico no encontrado' });
    // ADMIN/SUPERVISOR: solo técnicos de su sede o que trabajan en ella (con material de ella)
    if (!(await puedeVerTecnico(req.usuario, tecnico)))
      return res.status(403).json({ error: 'No tienes acceso a este técnico' });

    const baseId = sedeBaseDe(tecnico);
    // El admin ve TODO el material del técnico (marcado por sede de origen); solo los roles
    // sin sede propia pueden acotar a una sede con ?sede_id=
    const sedeId = ['ADMIN', 'SECRETARIA', 'SUPERVISOR'].includes(req.usuario?.rol)
      ? null
      : (req.query.sede_id || req.query.sedeId || null);

    const [filas, entregas, onus, consumos, recojos, sedes] = await Promise.all([
      // Material asignado por (producto, sede de origen) con lo gastado en esa sede
      saldosPorSede(prisma, tecnico, sedeId ? { sedeId } : {}),
      // Historial de entregas (últimas 10)
      prisma.entregaTecnico.findMany({
        where: { tecnicoId, ...(sedeId && { sedeId }) },
        include: { producto: { select: { nombre: true } } },
        orderBy: { fecha: 'desc' },
        take: 10,
      }),
      // ONUs asignadas
      prisma.onu.findMany({
        where: { tecnicoId, ...(sedeId && { sedeId }) },
        select: {
          id:         true,
          codigoPon:  true,
          productoId: true,
          sedeId:     true,
          producto:   { select: { nombre: true, codigo: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
      // Consumos (material gastado)
      prisma.consumoTecnico.findMany({
        where: { tecnicoId },
        include: { producto: { select: { nombre: true, esMedible: true, metrosPorUnidad: true } } },
        orderBy: { fecha: 'desc' },
        take: 100,
      }),
      // Recojos (equipos recuperados de clientes)
      prisma.recojo.findMany({
        where: { tecnicoId },
        orderBy: { createdAt: 'desc' },
        take: 100,
      }),
      prisma.sede.findMany({ select: { id: true, nombre: true } }),
    ]);
    const nomSede = Object.fromEntries(sedes.map(s => [s.id, s.nombre]));

    const totalItems = filas.reduce((s, f) => s + f.asignado, 0);

    // Traspasos entre técnicos (últimos 50) para el historial
    let traspasos = [];
    if (await tablaTraspasos()) {
      const trs = await prisma.traspasoTecnico.findMany({
        where: { ...(sedeId && { sedeId }), OR: [{ tecnicoOrigenId: tecnicoId }, { tecnicoDestinoId: tecnicoId }] },
        include: { detalles: true },
        orderBy: { fecha: 'desc' },
        take: 50,
      });
      const idsTec = [...new Set(trs.flatMap(f => [f.tecnicoOrigenId, f.tecnicoDestinoId]))];
      const idsProd = [...new Set(trs.flatMap(f => f.detalles.map(d => d.productoId)))];
      const [tecs, prods] = await Promise.all([
        idsTec.length ? prisma.tecnico.findMany({ where: { id: { in: idsTec } }, select: { id: true, usuario: { select: { nombre: true, apellido: true } } } }) : [],
        idsProd.length ? prisma.producto.findMany({ where: { id: { in: idsProd } }, select: { id: true, nombre: true } }) : [],
      ]);
      const nomT = Object.fromEntries(tecs.map(t => [t.id, `${t.usuario?.nombre || ''} ${t.usuario?.apellido || ''}`.trim()]));
      const nomP = Object.fromEntries(prods.map(p => [p.id, p.nombre]));
      traspasos = trs.flatMap(f => {
        const salida = f.tecnicoOrigenId === tecnicoId;
        return f.detalles.map(d => ({
          tipo: salida ? 'traspaso_salida' : 'traspaso_entrada',
          item: nomP[d.productoId] || `Producto ${d.productoId}`,
          cantidad: d.cantidad,
          unidad: d.tipo === 'METROS' ? 'm' : null,
          codigoPon: d.codigoPon || null,
          comentario: salida ? `A ${nomT[f.tecnicoDestinoId] || ''}`.trim() : `De ${nomT[f.tecnicoOrigenId] || ''}`.trim(),
          fecha: f.fecha,
        }));
      });
    }

    // Enriquecer consumos con datos de la orden (contrato/abonado)
    const consumosEnriquecidos = await Promise.all(
      consumos.map(async (c) => {
        let nServicio = null, abonado = null, contrato = null;
        if (c.descripcion) {
          const match = c.descripcion.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
          if (match) {
            const orden = await prisma.ordenServicio.findUnique({
              where: { id: match[1] },
              select: { nServicio: true, abonado: true, contrato: true },
            }).catch(() => null);
            if (orden) { nServicio = orden.nServicio; abonado = orden.abonado; contrato = orden.contrato; }
          }
        }
        const esMedible = c.producto.esMedible && c.producto.metrosPorUnidad;
        const cantBase  = Number(c.cantidad);
        const sedeMaterial = c.sedeId || baseId;
        return {
          nombre:      c.producto.nombre,
          cantidad:    cantBase, // ya viene en metros
          unidad:      esMedible ? 'm' : null,
          fecha:       c.fecha,
          descripcion: c.descripcion,
          nServicio,
          abonado,
          contrato,
          codigoPon:   c.codigoPon || null,
          sedeId:      sedeMaterial,
          sedeNombre:  nomSede[sedeMaterial] || null,                    // sede de la que salió el material
          sedeTrabajo: c.sedeTrabajoId ? (nomSede[c.sedeTrabajoId] || null) : null, // sede donde se gastó
        };
      })
    );

    // Enriquecer recojos con nombre del producto y datos de la orden
    const recojosEnriquecidos = await Promise.all(
      recojos.map(async (r) => {
        let nombreProducto = null, nServicio = null, abonado = null, contrato = null;
        if (r.productoId) {
          const prod = await prisma.producto.findUnique({
            where: { id: r.productoId }, select: { nombre: true },
          }).catch(() => null);
          nombreProducto = prod?.nombre ?? null;
        }
        if (r.grupoOrden) {
          const orden = await prisma.ordenServicio.findUnique({
            where: { id: r.grupoOrden },
            select: { nServicio: true, abonado: true, contrato: true },
          }).catch(() => null);
          if (orden) { nServicio = orden.nServicio; abonado = orden.abonado; contrato = orden.contrato; }
        }
        return {
          id:             r.id,
          tipoEquipo:     r.tipoEquipo,
          codigoPon:      r.codigoPon,
          nombreProducto,
          estado:         r.estado,
          comentario:     r.comentario,
          contrato,
          nServicio,
          abonado,
          fecha:          r.createdAt,
          sedeId:         r.sedeId || baseId,
          sedeNombre:     nomSede[r.sedeId || baseId] || null,
        };
      })
    );

    // Historial unificado (asignaciones + consumos + recojos) ordenado por fecha
    const historial = [
      ...entregas.map(e => ({
        tipo: 'salida', item: e.producto.nombre, cantidad: e.cantidad, fecha: e.fecha, sedeId: e.sedeId || null,
      })),
      ...consumosEnriquecidos.map(c => ({
        tipo: 'consumo', item: c.nombre, cantidad: c.cantidad, fecha: c.fecha,
        nServicio: c.nServicio, abonado: c.abonado, contrato: c.contrato,
        codigoPon: c.codigoPon,
      })),
      ...recojosEnriquecidos.map(r => ({
        tipo: 'envio_salida', item: r.nombreProducto || r.tipoEquipo, cantidad: 1, fecha: r.fecha,
        nServicio: r.nServicio, abonado: r.abonado,
      })),
      ...traspasos,
    ].sort((a, b) => new Date(b.fecha) - new Date(a.fecha));

    res.json({
      tecnicoId,
      totalItems,
      sedeBaseId: baseId,
      sedeBaseNombre: nomSede[baseId] || null,
      asignaciones: filas.map(f => ({
        productoId: f.productoId,
        nombre:     f.producto.nombre,
        codigo:     f.producto.codigo,
        categoria:  f.producto.categoria,
        unidad:     f.medible ? 'm' : f.producto.unidad,
        // Medibles en metros (igual que los consumos): rollos × metros por rollo + metros sueltos de traspasos
        cantidad:   f.medible ? f.asignadoBase : f.asignado,
        gastadoTotal: f.consumido, // gastado de ESTA sede (ya en metros si es medible)
        fecha:      f.fecha,
        sedeId:     f.sedeId,
        sedeNombre: f.sedeNombre || nomSede[f.sedeId] || null,
        esBase:     f.esBase,
      })),
      onus: onus.map(o => ({
        id:         o.id,
        codigoPon:  o.codigoPon,
        productoId: o.productoId,
        producto:   o.producto.nombre,
        codigo:     o.producto.codigo,
        sedeId:     o.sedeId,
        sedeNombre: nomSede[o.sedeId] || null,
      })),
      ultimasEntregas: entregas.map(e => ({
        producto: e.producto.nombre,
        cantidad: e.cantidad,
        fecha:    e.fecha,
        sedeId:     e.sedeId || null,
        sedeNombre: e.sedeId ? (nomSede[e.sedeId] || null) : null,
      })),
      consumos:  consumosEnriquecidos,
      recojos:   recojosEnriquecidos,
      historial,
      traspasos,
    });
  } catch (err) { next(err); }
};


// ── GET /api/stock/mi-inventario ─────────────────────────────
// Para la app móvil del técnico — usa el token para identificarse
const miInventario = async (req, res, next) => {
  try {
    // Obtener el tecnicoId desde el usuario logueado
    const usuarioId = req.usuario?.id;
    const tecnico = await prisma.tecnico.findUnique({
      where: { usuarioId },
      select: { id: true, sedeId: true },
    });

    if (!tecnico) return res.status(404).json({ error: 'Técnico no encontrado' });

    const { id: tecnicoId } = tecnico;
    const baseId = sedeBaseDe(tecnico);

    const [filas, consumos, onus, entregas, recojos, sedes] = await Promise.all([
      // Material por (producto, sede que lo entregó). Un técnico de una sola sede tiene una fila por producto.
      saldosPorSede(prisma, tecnico),
      // Consumos registrados (material gastado)
      prisma.consumoTecnico.findMany({
        where: { tecnicoId },
        include: { producto: { select: { id: true, nombre: true, codigo: true, esMedible: true, metrosPorUnidad: true } } },
        orderBy: { fecha: 'desc' },
        take: 100,
      }),
      // ONUs asignadas
      prisma.onu.findMany({
        where: { tecnicoId },
        select: {
          id:         true,
          codigoPon:  true,
          productoId: true,
          sedeId:     true,
          producto:   { select: { nombre: true, codigo: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
      // Historial de entregas recibidas del admin
      prisma.entregaTecnico.findMany({
        where: { tecnicoId },
        include: { producto: { select: { nombre: true, codigo: true } } },
        orderBy: { fecha: 'desc' },
        take: 50,
      }),
      // Recojos: equipos recuperados de clientes por el técnico
      prisma.recojo.findMany({
          where: {
              tecnicoId,
              estado: 'en_mano',   // ← solo los que tiene en mano
          },
          include: {
              onusRecicladas: false,
          },
          orderBy: { createdAt: 'desc' },
      }),
      prisma.sede.findMany({ select: { id: true, nombre: true } }),
    ]);
    const nomSede = Object.fromEntries(sedes.map(s => [s.id, s.nombre]));

    // Un ítem por producto sumando las sedes (formato de siempre); el detalle por sede va en `porSede`.
    // Si es un producto ONU, disponible = ONUs en mano; si no, asignado - consumido (nunca negativo).
    const items = totalesPorProducto(filas).map(t => {
      const esMedible       = t.producto.esMedible || false;
      const metrosPorUnidad = t.producto.metrosPorUnidad || null;
      const medible         = !!(esMedible && metrosPorUnidad);
      return {
        productoId:       t.productoId,
        nombre:           t.producto.nombre,
        codigo:           t.producto.codigo || '',
        categoria:        t.producto.categoria || '',
        unidad:           t.producto.unidad || 'und',
        asignado:         t.asignado,
        utilizado:        t.utilizado,
        disponible:       t.disponible,
        sinStock:         t.disponible === 0,
        fecha:            t.fecha,
        esMedible,
        metrosPorUnidad,
        // Valores en metros para mostrar al técnico
        asignadoMetros:   medible ? t.asignadoBase : null,
        utilizadoMetros:  medible ? t.utilizado : null,
        disponibleMetros: medible ? t.disponible : null,
        // Opcional (app nueva): de qué sede es cada parte
        porSede: t.filas.map(f => ({
          sedeId:     f.sedeId,
          sedeNombre: f.sedeNombre || nomSede[f.sedeId] || null,
          esBase:     f.esBase,
          asignado:   f.asignado,
          utilizado:  f.utilizado,
          disponible: Math.max(0, f.saldo),
          disponibleMetros: medible ? Math.max(0, f.saldo) : null,
        })),
      };
    });

    // Métricas globales
    const totalAsignados  = items.reduce((s, i) => s + i.asignado, 0);
    const totalUtilizados = items.reduce((s, i) => s + i.utilizado, 0);
    const totalDisponibles = items.reduce((s, i) => s + i.disponible, 0);
    const totalSinStock   = items.filter(i => i.sinStock).length;

    // Enriquecer consumos con datos legibles de la orden
    // La descripcion guarda "Orden: {uuid}" — extraemos el uuid y hacemos join
    const consumosEnriquecidos = await Promise.all(
      consumos.map(async (c) => {
        let ordenInfo = null;
        if (c.descripcion) {
          // Extraer el ordenId del texto "Orden: uuid" o directamente si es solo uuid
          const match = c.descripcion.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
          if (match) {
            const orden = await prisma.ordenServicio.findUnique({
              where: { id: match[1] },
              select: { nServicio: true, abonado: true, contrato: true },
            }).catch(() => null);
            if (orden) ordenInfo = orden;
          }
        }

        // ConsumoTecnico.cantidad ahora se guarda directo en metros enteros — no reconvertir.
        const esMedible = c.producto.esMedible && c.producto.metrosPorUnidad;
        const cantidad  = Number(c.cantidad);
        return {
          productoId:  c.productoId,
          nombre:      c.producto.nombre,
          cantidad,
          unidad:      esMedible ? 'm' : null,
          motivo:      c.motivo,
          descripcion: c.descripcion,
          fecha:       c.fecha,
          // Datos legibles de la orden
          nServicio:   ordenInfo?.nServicio || null,
          abonado:     ordenInfo?.abonado   || null,
          contrato:    ordenInfo?.contrato  || null,
          sedeId:      c.sedeId || baseId,   // sede de la que salió el material
        };
      })
    );

        /*
        return {
          productoId:  c.productoId,
          nombre:      c.producto.nombre,
          cantidad:    Number(c.cantidad),
          motivo:      c.motivo,
          descripcion: c.descripcion,
          fecha:       c.fecha,
          // Datos legibles de la orden
          nServicio:   ordenInfo?.nServicio || null,
          abonado:     ordenInfo?.abonado   || null,
          contrato:    ordenInfo?.contrato  || null,
        };
      })
    );*/

    res.json({
      tecnicoId,
      metricas: {
        totalAsignados,
        totalUtilizados,
        totalDisponibles,
        totalSinStock,
      },
      items,
      onus: onus.map(o => ({
        id:         o.id,
        codigoPon:  o.codigoPon,
        producto:   o.producto?.nombre ?? '',
        codigo:     o.producto?.codigo ?? null,
        productoId: o.productoId,
        sedeId:     o.sedeId,
        sedeNombre: nomSede[o.sedeId] || null,
      })),
      historialConsumos: consumosEnriquecidos,
      historialEntregas: entregas.map(e => ({
        nombre:   e.producto.nombre,
        codigo:   e.producto.codigo,
        cantidad: e.cantidad,
        fecha:    e.fecha,
      })),
      recojos: await Promise.all(recojos.map(async r => {
    let nombreProducto = null;
    let nServicio = null;
    let abonado = null;
    let contrato = null;

    if (r.productoId) {
        const prod = await prisma.producto.findUnique({
            where: { id: r.productoId },
            select: { nombre: true },
        }).catch(() => null);
        nombreProducto = prod?.nombre ?? null;
    }

    // Buscar datos legibles de la orden asociada
    if (r.grupoOrden) {
        const orden = await prisma.ordenServicio.findUnique({
            where: { id: r.grupoOrden },
            select: { nServicio: true, abonado: true, contrato: true },
        }).catch(() => null);
        nServicio = orden?.nServicio ?? null;
        abonado   = orden?.abonado   ?? null;
        contrato  = orden?.contrato  ?? null;
    }

    return {
        id:             r.id,
        tipoEquipo:     r.tipoEquipo,
        codigoPon:      r.codigoPon,
        productoId:     r.productoId,
        nombreProducto,
        estado:         r.estado,
        cliente:        r.cliente,
        comentario:     r.comentario,
        grupoOrden:     r.grupoOrden,
        nServicio,      // ← NUEVO
        abonado,        // ← NUEVO
        contrato,       // ← NUEVO
        fecha:          r.createdAt,
    };
    })),
    });
  } catch (err) { next(err); }
};


// ── POST /api/stock/mi-consumo ───────────────────────────────
// El técnico registra material gastado desde la app móvil
const registrarConsumo = async (req, res, next) => {
  try {
    const usuarioId = req.usuario?.id;
    const tecnico = await prisma.tecnico.findUnique({
      where: { usuarioId },
      select: { id: true, sedeId: true },
    });
    if (!tecnico) return res.status(404).json({ error: 'Técnico no encontrado' });

    let { items, motivo, descripcion, ordenId } = req.body;
    // items: [{ productoId, cantidad }]
    if (!Array.isArray(items) || items.length === 0)
      return res.status(400).json({ error: 'Debe indicar al menos un item' });

    // El código de cada ONU se cambia por el que tiene guardado en el inventario (la app puede mandarlo
    // en minúsculas, con separadores o en 16 hex); si no se encuentra, se normaliza. Nunca rechaza.
    items = await Promise.all(items.map(async (i) => {
      if (!i?.codigoPon) return i;
      const { codigo } = await resolverCodigoOnu(prisma, i.codigoPon, { tecnicoId: tecnico.id, productoId: i.productoId ? Number(i.productoId) : null });
      return { ...i, codigoPon: codigo || i.codigoPon };
    }));

    // La app móvil ya convierte metros→unidades antes de enviar
    // El backend guarda directamente sin reconvertir
    const itemsCrudos = items.filter(i => i.productoId && Number(i.cantidad) > 0)
      .map(i => ({
        productoId: Number(i.productoId),
        cantidad:   Number(i.cantidad),
        codigoPon:  i.codigoPon || null,
        // Cuántas de las unidades consumidas el técnico eligió que sean
        // recicladas (de Recojo en_mano) — el resto se asume normal/asignado.
        // Si no viene, se asume 0 (compatibilidad con clientes viejos).
        unidadesRecicladas: Number(i.unidadesRecicladas) || 0,
      }));

    // ── Idempotencia: descartar items que ya fueron registrados antes ──
    // La app móvil reintenta este endpoint (offline sync + reintentos en
    // paralelo), y sin esta verificación cada reintento duplicaba el
    // ConsumoTecnico y descontaba el stock dos veces. Para ONUs (codigoPon)
    // el identificador natural es el propio código; para material genérico
    // se usa (técnico + producto + cantidad + descripción/orden) como clave.
    const descripcionFinal = descripcion || (ordenId ? `Orden: ${ordenId}` : null);
    const itemsNormalizados = [];
    for (const item of itemsCrudos) {
      const yaExiste = await prisma.consumoTecnico.findFirst({
        where: item.codigoPon
          ? { tecnicoId: tecnico.id, codigoPon: { in: candidatosBusqueda(item.codigoPon), mode: 'insensitive' } }
          : {
              tecnicoId:   tecnico.id,
              productoId:  item.productoId,
              cantidad:    item.cantidad,
              descripcion: descripcionFinal,
            },
      });
      if (yaExiste) continue; // ya se registró en un intento anterior — ignorar duplicado
      itemsNormalizados.push(item);
    }
    if (itemsNormalizados.length === 0) {
      return res.json({ ok: true, mensaje: 'Consumo ya registrado previamente (idempotente)' });
    }

    // ── Validar y resolver recojos ANTES de crear los ConsumoTecnico ──
    // CRÍTICO: este cálculo debe ocurrir antes de crear los registros de
    // consumo, porque calcula "yaUtilizado" sumando ConsumoTecnico existente.
    // Si se calculara después de crear los registros de este mismo consumo,
    // se contaría el consumo actual como "ya gastado previamente", forzando
    // incorrectamente el uso de reciclados aunque el stock normal alcanzara
    // (bug real detectado: con 1 normal + 1 reciclado, al consumir 1 con el
    // checkbox desmarcado, el cálculo creía que ya no quedaba nada normal
    // y gastaba el reciclado en vez del normal).
    const recojosAMarcarPorItem = [];
    for (const item of itemsNormalizados) {
      if (item.codigoPon) continue; // ONUs no usan este flujo de recojos por cantidad

      const producto = await prisma.producto.findUnique({
       where: { id: item.productoId },
       select: { esMedible: true },
     });
     if (producto?.esMedible) continue; // el cable/rollos no usa recojos por serie

     const unidadesConsumidas = Math.floor(Number(item.cantidad));
     if (unidadesConsumidas <= 0) continue;
      // Suma de todas las sedes que le entregaron este material
      const asignacion = await prisma.asignacionTecnico.aggregate({
        where: { tecnicoId: tecnico.id, productoId: item.productoId },
        _sum: { cantidad: true },
      });
      const asignado = Number(asignacion._sum.cantidad || 0);

      const utilizadoPrevio = await prisma.consumoTecnico.aggregate({
        where: { tecnicoId: tecnico.id, productoId: item.productoId },
        _sum: { cantidad: true },
      });
      const yaUtilizado = Number(utilizadoPrevio._sum.cantidad || 0);

      const recojosEnManoCount = await prisma.recojo.count({
        where: { tecnicoId: tecnico.id, estado: 'en_mano', productoId: item.productoId },
      });

      const disponibleNormal = Math.max(0, asignado - yaUtilizado - recojosEnManoCount);
      const totalDisponible = disponibleNormal + recojosEnManoCount;
      if (unidadesConsumidas > totalDisponible) {
        throw new Error(`Stock insuficiente para producto ID ${item.productoId}: disponible ${totalDisponible}, solicitado ${unidadesConsumidas}`);
      }

      const faltanteNormal = Math.max(0, unidadesConsumidas - disponibleNormal);
      const unidadesRecicladasPedidas = Math.max(
        Math.min(Math.floor(Number(item.unidadesRecicladas) || 0), unidadesConsumidas),
        faltanteNormal
      );
      if (unidadesRecicladasPedidas > 0) {
        recojosAMarcarPorItem.push({ productoId: item.productoId, cantidad: unidadesRecicladasPedidas });
      }
    }

    // Sede donde se gasta (la de la orden): para reportes. La sede DE LA QUE SALE el material
    // la elige elegirSedeConsumo (consumo_tecnico.sedeId), sin partir el consumo en dos filas.
    let sedeTrabajoId = null;
    const idOrden = ordenId || descripcionFinal?.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i)?.[0];
    if (idOrden) {
      const ordenTrabajo = await prisma.ordenServicio.findUnique({ where: { id: String(idOrden) }, select: { sedeId: true } }).catch(() => null);
      sedeTrabajoId = ordenTrabajo?.sedeId ?? null;
    }

    const registros = [];
    for (const i of itemsNormalizados) {
      const sedeOrigen = await elegirSedeConsumo(prisma, tecnico, {
        productoId: i.productoId, cantidad: i.cantidad, codigoPon: i.codigoPon, sedeTrabajoId,
      });
      registros.push(await prisma.consumoTecnico.create({
        data: {
          tecnicoId:   tecnico.id,
          sedeId:      sedeOrigen,
          sedeTrabajoId,
          productoId:  i.productoId,
          cantidad:    i.cantidad,
          motivo:      motivo || 'SERVICIO',
          descripcion: descripcionFinal,
          codigoPon:   i.codigoPon || null,
        },
      }));
    }

// Restar de stockTotal SOLO para productos no-ONU (las ONUs no usan stockTotal
// de esta forma — su disponibilidad se calcula por filas de la tabla Onu).
// Esto hace que el ciclo sea simétrico: al consumir/instalar sale de stockTotal;
// si luego se recoge (cambio de equipo, retiro de baja), siempre es correcto
// sumarlo de vuelta — ya no hace falta inferir si "ya estaba contado".
for (const item of itemsNormalizados) {
  const producto = await prisma.producto.findUnique({
    where: { id: item.productoId },
    select: { categoria: true, nombre: true, esMedible: true },
  });


  const esOnu = `${producto?.categoria || ''} ${producto?.nombre || ''}`.toLowerCase().includes('onu')
    || `${producto?.categoria || ''} ${producto?.nombre || ''}`.toLowerCase().includes('ont');
  
    if (!esOnu && !producto?.esMedible) {

    await prisma.producto.updateMany({
      where: { id: item.productoId, stockTotal: { gte: item.cantidad } },
      data:  { stockTotal: { decrement: item.cantidad } },
    });
  }
}
 



// ── Marcar recojos como consumidos — usando lo ya validado ANTES de crear los consumos ──
    for (const { productoId, cantidad } of recojosAMarcarPorItem) {
      const recojosDisponibles = await prisma.recojo.findMany({
        where: {
          tecnicoId:  tecnico.id,
          estado:     'en_mano',
          productoId,
        },
        select: { id: true },
        take: cantidad,
      });

      if (recojosDisponibles.length > 0) {
        await prisma.recojo.updateMany({
          where: { id: { in: recojosDisponibles.map(r => r.id) } },
          data: {
            estado:     'entregado',
            comentario: ordenId ? `Usado en orden: ${ordenId}` : 'Usado en servicio',
          },
        });
      }
    }


    // ── Desvincular ONUs instaladas en cliente ─────────────────
    const itemsConPon = items.filter(i => i.codigoPon);
    if (itemsConPon.length > 0) {
      await prisma.onu.updateMany({
        where: {
          codigoPon: { in: itemsConPon.map(i => i.codigoPon) },
          tecnicoId: tecnico.id,
        },
        data: {
          tecnicoId: null,
          cliente:   ordenId || null,
        },
      });

      // FIX: marcar también el Recojo (en_mano) de estas ONUs como entregado,
      // si no, el material reciclado queda "fantasma" en el inventario.
      await prisma.recojo.updateMany({
        where: {
          tecnicoId: tecnico.id,
          estado:    'en_mano',
          codigoPon: { in: itemsConPon.flatMap(i => candidatosBusqueda(i.codigoPon)), mode: 'insensitive' },
        },
        data: {
          estado:     'entregado',
          comentario: ordenId ? `Usado en orden: ${ordenId}` : 'Usado en servicio',
        },
      });
    }

    res.status(201).json({ ok: true, registrados: registros.length });
  } catch (err) { next(err); }
};


// ── POST /api/stock/mi-retiro ────────────────────────────────
// El técnico registra equipos recuperados de clientes — usa modelo Recojo
// items: [{ productoId, tipoEquipo, codigoPon?, cliente? }]
const registrarRetiro = async (req, res, next) => {
  try {
    const usuarioId = req.usuario?.id;
    const tecnico = await prisma.tecnico.findUnique({
      where: { usuarioId },
      select: { id: true, sedeId: true },
    });
    if (!tecnico) return res.status(404).json({ error: 'Técnico no encontrado' });

    const { items, ordenId } = req.body;
    if (!Array.isArray(items) || items.length === 0)
      return res.status(400).json({ error: 'Debe indicar al menos un item' });

    // ¿A qué sede vuelve lo recogido? A la de la orden si es una sede extra del técnico (quien le dio el
    // material lo recibe de vuelta); en cualquier otro caso (sede propia o apoyada) a su sede base, como siempre.
    let sedeRecojo = tecnico.sedeId;
    if (ordenId) {
      const ordenRetiro = await prisma.ordenServicio.findUnique({ where: { id: String(ordenId) }, select: { sedeId: true } }).catch(() => null);
      if (ordenRetiro?.sedeId && ordenRetiro.sedeId !== tecnico.sedeId && (await sedesExtraDe(tecnico.id)).includes(ordenRetiro.sedeId))
        sedeRecojo = ordenRetiro.sedeId;
    }

    // Códigos de ONU: se usa el que ya está guardado si la ONU existe; si no, el normalizado.
    // Nunca se rechaza por formato (la app reintentaría para siempre): si no cumple, queda para "Códigos por revisar".
    const itemsRetiro = [];
    for (const it of items) {
      if (it?.tipoEquipo === 'ONU' && it.codigoPon) {
        const { codigo, existente, validacion } = await resolverCodigoOnu(prisma, it.codigoPon, { tecnicoId: tecnico.id, productoId: it.productoId ? Number(it.productoId) : null });
        const guardado = codigo || String(it.codigoPon).trim();
        if (!validacion.valido && !existente) anotarFueraDeFormato(req, { origen: 'stock.mi-retiro', entrada: it.codigoPon, guardado, validacion, ordenId, productoId: it.productoId });
        itemsRetiro.push({ ...it, codigoPon: guardado });
      } else itemsRetiro.push(it);
    }

    const registros = await prisma.$transaction(async (tx) => {
      const resultados = [];

      for (const item of itemsRetiro) {
        const productoId = item.productoId ? Number(item.productoId) : null;

        // ── Idempotencia: si ya existe un recojo "en_mano" con este mismo
        // codigoPon para este técnico, no crear otro. Esto evita duplicados
        // cuando el cliente reintenta el mismo envío (p. ej. sincronización
        // offline en carrera con un envío online directo) — sin esto, cada
        // reintento sumaba de nuevo al inventario y creaba otra fila de Recojo.
        if (item.codigoPon) {
          const existente = await tx.recojo.findFirst({
            where: { tecnicoId: tecnico.id, codigoPon: { in: candidatosBusqueda(item.codigoPon), mode: 'insensitive' }, estado: 'en_mano' },
          });
          if (existente) {
            resultados.push(existente);
            continue;
          }
        }

        // 1. Crear el Recojo (historial / trazabilidad para el admin)
        const recojo = await tx.recojo.create({
          data: {
            tecnicoId:     tecnico.id,
            productoId,
            tipoEquipo:    item.tipoEquipo || 'EQUIPO',
            codigoPon:     item.codigoPon  || null,
            cliente:       item.cliente    || null,
            estado:        'en_mano',        // ← ya está en mano del técnico
            grupoOrden:    ordenId          || null,
            sedeId:        sedeRecojo,
            registradoPor: String(usuarioId),
            comentario:    ordenId ? `Retiro orden: ${ordenId}` : 'Retiro de equipo',
          },
        });

        // 2. Sumar al inventario del técnico inmediatamente (si tiene productoId)
        if (productoId) {
          await tx.asignacionTecnico.upsert({
            where: {
              tecnicoId_productoId_sedeId: {
                tecnicoId:  tecnico.id,
                productoId,
                sedeId:     sedeRecojo,
              },
            },
            create: {
              tecnicoId:  tecnico.id,
              productoId,
              sedeId:     sedeRecojo,
              cantidad:   1,
            },
            update: {
              cantidad: { increment: 1 },
            },
          });

          // 3. Si es una ONU con código PON, registrarla como ONU asignada al técnico
          if (item.tipoEquipo === 'ONU' && item.codigoPon) {
            // Buscar si ya existe esa ONU en el sistema
            const onuExistente = await tx.onu.findUnique({
              where: { codigoPon: item.codigoPon },
            });

            if (onuExistente) {
              // Reasignar al técnico que la recogió y limpiar el cliente anterior.
              // Si el retiro fue en una sede extra, la ONU pasa a esa sede (vuelve a quien la dio).
              await tx.onu.update({
                where: { codigoPon: item.codigoPon },
                data:  { tecnicoId: tecnico.id, salidaDirecta: false, cliente: null, ...(sedeRecojo !== tecnico.sedeId && { sedeId: sedeRecojo }) },
              });
            } else {
              // ONU nueva en el sistema (nunca estuvo registrada)
              await tx.onu.create({
                data: {
                  codigoPon:  item.codigoPon,
                  productoId,
                  sedeId:     sedeRecojo,
                  tecnicoId:  tecnico.id,
                  cliente:    null,
                },
              });
            }
          }
        }

        resultados.push(recojo);
      }

      return resultados;
    });

    res.status(201).json({ ok: true, registrados: registros.length });
  } catch (err) { next(err); }
};


// ── GET /api/stock/catalogo ──────────────────────────────────
// Catálogo de productos accesible para técnicos (para retiros)
const catalogoTecnico = async (req, res, next) => {
  try {
    const productos = await prisma.producto.findMany({
      where: { estado: true },
      select: {
        id: true, nombre: true, codigo: true,
        categoria: true, unidad: true,
      },
      orderBy: [{ categoria: 'asc' }, { nombre: 'asc' }],
    });
    res.json(productos);
  } catch (err) { next(err); }
};

// ── GET /api/stock/onus-salida-directa ───────────────────────
// Lista ONUs que salieron por "salida directa" (salidaDirecta=true,
// sin tecnicoId, sin cliente) y por lo tanto pueden reingresarse al
// stock disponible. Distinto de las ONUs malogradas (esas usan la
// tabla onus_recicladas) — aquí son ONUs que simplemente se sacaron
// del inventario manualmente (venta, baja, error, etc.) y vuelven.
const listarOnusSalidaDirecta = async (req, res, next) => {
  try {
    const sedeId = getSedeId(req);
    if (!sedeId) return res.status(400).json({ error: 'Debe indicar una sede' });

    const onus = await prisma.onu.findMany({
      where: {
        sedeId,
        salidaDirecta: true,
        tecnicoId: null,
        cliente: null,
        codigoPon: { not: null },
      },
      include: { producto: { select: { nombre: true, codigo: true } } },
      orderBy: { codigoPon: 'asc' },
    });

    res.json(onus.map(o => ({
      id: o.id,
      codigoPon: o.codigoPon,
      productoId: o.productoId,
      producto: o.producto?.nombre || null,
      codigo: o.producto?.codigo || null,
    })));
  } catch (err) { next(err); }
};

// ── POST /api/stock/onus-salida-directa/:id/reingresar ───────
// Revierte una ONU que salió por salida directa: vuelve a estar
// disponible (salidaDirecta=false) y se suma de vuelta al stock de
// la sede + al stock total del producto. Se registra una EntradaStock
// para que quede trazabilidad de por qué volvió a aparecer el stock.
const reingresarOnuSalidaDirecta = async (req, res, next) => {
  try {
    const onuId = Number(req.params.id);
    const { comentario } = req.body || {};

    const onu = await prisma.onu.findUnique({ where: { id: onuId } });
    if (!onu) return res.status(404).json({ error: 'ONU no encontrada' });
    if (!onu.salidaDirecta)
      return res.status(400).json({ error: 'Esta ONU no está marcada como salida directa' });

    await prisma.$transaction(async (tx) => {
      await tx.onu.update({
        where: { id: onuId },
        data: { salidaDirecta: false },
      });
      await anotarMovimiento(tx, onu, {
        tipo: 'REINGRESO', sedeId: onu.sedeId, detalle: comentario || null, usuarioId: req.usuario?.id,
      });

      await tx.stockSede.upsert({
        where:  { sedeId_productoId: { sedeId: onu.sedeId, productoId: onu.productoId } },
        create: { sedeId: onu.sedeId, productoId: onu.productoId, cantidad: 1 },
        update: { cantidad: { increment: 1 } },
      });

      await tx.producto.update({
        where: { id: onu.productoId },
        data:  { stockTotal: { increment: 1 } },
      });

      await tx.entradaStock.create({
        data: {
          productoId:    onu.productoId,
          cantidad:      1,
          registradoPor: String(req.usuario.id),
          sedeId:        onu.sedeId,
          comentario:    `Reingreso de ONU tras salida directa` + (onu.codigoPon ? ` (${onu.codigoPon})` : '') + (comentario ? ` — ${comentario}` : ''),
        },
      });
    });

    res.json({ ok: true, message: 'ONU reingresada al stock correctamente' });
  } catch (err) { next(err); }
};

// ── POST /api/stock/requerimiento-correo ─────────────────────
// Envía por correo un requerimiento de productos: busca el correoReceptor
// configurado en la sede (panel NOC > Sedes) y envía el detalle con
// cantidad solicitada + stock actual de cada producto, vía SMTP.
const enviarRequerimientoCorreo = async (req, res, next) => {
  try {
    const sedeId = getSedeId(req);
    if (!sedeId) return res.status(400).json({ error: 'Debe indicar una sede' });

    const { items, nota } = req.body;
    if (!Array.isArray(items) || items.length === 0)
      return res.status(400).json({ error: 'Debe incluir al menos un producto' });

    const sede = await prisma.sede.findUnique({ where: { id: sedeId } });
    if (!sede) return res.status(404).json({ error: 'Sede no encontrada' });
    if (!sede.correoReceptor)
      return res.status(400).json({ error: 'Esta sede no tiene un correo receptor configurado. Pídele a un Super Admin que lo agregue desde Sedes en el panel NOC.' });

    // Cruzar con stock actual real (no confiar en lo que mande el cliente)
    const productoIds = items.map(i => Number(i.producto_id)).filter(Boolean);
    const stockActual = await prisma.stockSede.findMany({
      where: { sedeId, productoId: { in: productoIds } },
      include: { producto: { select: { nombre: true } } },
    });
    const stockPorProducto = new Map(stockActual.map(s => [s.productoId, s]));

    // Productos sin registro en stockSede (nunca tuvieron entrada en esta sede)
    // — buscar su nombre en el catálogo para no perderlos del requerimiento.
    const idsSinStock = productoIds.filter(id => !stockPorProducto.has(id));
    const productosCatalogo = idsSinStock.length > 0
      ? await prisma.producto.findMany({
          where: { id: { in: idsSinStock } },
          select: { id: true, nombre: true },
        })
      : [];
    const nombrePorIdCatalogo = new Map(productosCatalogo.map(p => [p.id, p.nombre]));

    const productos = items
      .map(i => {
        const productoId = Number(i.producto_id);
        const cantidadSolicitada = Number(i.cantidad);
        if (!cantidadSolicitada || cantidadSolicitada <= 0) return null;

        const s = stockPorProducto.get(productoId);
        const nombre = s?.producto?.nombre
          || nombrePorIdCatalogo.get(productoId)
          || `Producto #${productoId}`;

        return {
          nombre,
          cantidadSolicitada,
          stockActual: s?.cantidad ?? 0,
        };
      })
      .filter(Boolean);

    if (productos.length === 0)
      return res.status(400).json({ error: 'Ningún producto válido para enviar' });

    const solicitadoPor = req.usuario ? `${req.usuario.nombre || ''} ${req.usuario.apellido || ''}`.trim() : null;

    // Si la sede tiene correo emisor propio, usarlo; si no, usar el global del .env
    if (sede.correoEmisor && sede.correoEmisorPass) {
      const password = decrypt(sede.correoEmisorPass);

      const filas = productos.map(p => ({
        producto:   p.nombre,
        stock:      `pide ${p.cantidadSolicitada} (actual: ${p.stockActual})`,
        stockColor: p.stockActual === 0 ? '#DC2626' : '#111827',
        estado:     p.stockActual === 0
          ? '<span style="background:#FEE2E2;color:#991B1B;padding:2px 8px;border-radius:4px;font-size:11px;font-weight:700;">SIN STOCK</span>'
          : '<span style="background:#DBEAFE;color:#1E40AF;padding:2px 8px;border-radius:4px;font-size:11px;font-weight:700;">SOLICITADO</span>',
      }));

      const extra = [
        solicitadoPor ? `Solicitado por: <strong>${solicitadoPor}</strong>` : null,
        nota?.trim()  ? `Nota: <em>${nota.trim()}</em>` : null,
      ].filter(Boolean).join(' &nbsp;·&nbsp; ');

      await enviarCorreoConSede({
        from:     sede.correoEmisor,
        password,
        to:       sede.correoReceptor,
        subject:  `📦 Requerimiento de stock — ${sede.nombre} (${productos.length} producto${productos.length !== 1 ? 's' : ''})`,
        html:     baseTemplate({
          titulo:    `Requerimiento de stock — ${sede.nombre}`,
          subtitulo: `${productos.length} producto${productos.length !== 1 ? 's' : ''} solicitado${productos.length !== 1 ? 's' : ''}`,
          color:     '#2563EB',
          filas,
          nota: extra || null,
        }),
      });
    } else {
      // Fallback: usar el transporter global del .env
      await notificacionRequerimiento(productos, sede.nombre, sede.correoReceptor, solicitadoPor || null, nota?.trim() || null);
    }

    res.json({ ok: true, message: `Correo enviado a ${sede.correoReceptor}` });
  } catch (err) { next(err); }
};

// ── Traspaso de material entre técnicos ─────────────────────
// Directo (sin aceptación). Reglas de saldo en utils/traspasos.js.
// Se pasa material de UNA sede S y los dos técnicos deben trabajar en S (base o sede extra).
// El material sigue siendo de S: el destino lo recibe con sedeId = S y sus devoluciones vuelven a S.
const nombreTec = (t) => `${t.usuario?.nombre || ''} ${t.usuario?.apellido || ''}`.trim() || 'el técnico';

// Sede S del traspaso: el ADMIN siempre la suya (y el origen debe ser visible en su panel);
// SUPERADMIN / OPERADOR_NOC la eligen (sedeSolicitada) o, si no, la sede base del origen.
async function resolverSedeTraspaso(req, origen, sedeSolicitada) {
  if (req.usuario.rol === 'ADMIN') {
    const miSede = req.usuario.sedeId;
    if (!miSede || !(await puedeVerTecnico(req.usuario, origen)))
      throw errorNegocio('Este técnico no es de tu sede ni tiene material de tu sede');
    return miSede;
  }
  const sedeId = sedeSolicitada || origen.usuario?.sedeId;
  if (!sedeId) throw errorNegocio('El técnico no tiene sede asignada');
  const sede = await prisma.sede.findUnique({ where: { id: sedeId }, select: { id: true } });
  if (!sede) throw errorNegocio('Sede no encontrada');
  return sedeId;
}

// GET /api/stock/traspaso-tecnico/disponible/:tecnicoId?sedeId=
const disponibleTraspaso = async (req, res, next) => {
  try {
    const { tecnicoId } = req.params;
    const tecnico = await prisma.tecnico.findUnique({ where: { id: tecnicoId }, include: { usuario: true } });
    if (!tecnico) return res.status(404).json({ error: 'Técnico no encontrado' });
    const sedeId = await resolverSedeTraspaso(req, tecnico, req.query.sedeId);

    const saldo = await saldoTraspasable(prisma, { tecnicoId, sedeId, sedeBaseId: sedeBaseDe(tecnico) });
    const sede = await prisma.sede.findUnique({ where: { id: sedeId }, select: { id: true, nombre: true } });
    res.json({ ...saldo, sede, tecnico: { id: tecnico.id, nombre: nombreTec(tecnico), sedeId: sedeBaseDe(tecnico) } });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    next(err);
  }
};

// POST /api/stock/traspaso-tecnico
// Body: { tecnicoOrigenId, tecnicoDestinoId, items: [{ productoId, cantidad } | { productoId, metros }], onu_ids: [int], comentario? }
const traspasoTecnico = async (req, res, next) => {
  try {
    const origenId  = req.body.tecnicoOrigenId  || req.body.tecnico_origen_id;
    const destinoId = req.body.tecnicoDestinoId || req.body.tecnico_destino_id;
    const items     = Array.isArray(req.body.items) ? req.body.items : [];
    const onuIds    = uniqueNumericIds(req.body.onu_ids || req.body.onuIds || []);
    const comentario = String(req.body.comentario || '').trim() || null;

    if (!origenId || !destinoId) throw errorNegocio('Elige el técnico que entrega y el que recibe');
    if (origenId === destinoId) throw errorNegocio('No puedes pasar material al mismo técnico');
    if (items.length === 0 && onuIds.length === 0) throw errorNegocio('Elige al menos un material o una ONU');

    const vistos = new Set();
    for (const it of items) {
      const pid = Number(it?.productoId ?? it?.producto_id);
      if (!Number.isInteger(pid)) throw errorNegocio('Hay un material sin identificar');
      if (vistos.has(pid)) throw errorNegocio('Hay un material repetido en la lista');
      vistos.add(pid);
    }

    const [origen, destino] = await Promise.all([
      prisma.tecnico.findUnique({ where: { id: origenId }, include: { usuario: true } }),
      prisma.tecnico.findUnique({ where: { id: destinoId }, include: { usuario: true } }),
    ]);
    if (!origen || !destino) throw errorNegocio('Técnico no encontrado');
    // El que entrega puede estar deshabilitado (se fue y pasa su material); el que recibe no.
    if (!destino.activo || destino.usuario?.activo === false)
      throw errorNegocio('El técnico que recibe está deshabilitado');

    const sedeId = await resolverSedeTraspaso(req, origen, req.body.sedeId || req.body.sede_id);
    if (!(await tecnicoTrabajaEn(destino, sedeId))) {
      const sede = await prisma.sede.findUnique({ where: { id: sedeId }, select: { nombre: true } });
      throw errorNegocio(`${nombreTec(destino)} no trabaja en ${sede?.nombre || 'esa sede'}; solo puede recibir material de las sedes donde trabaja`);
    }
    for (const t of [origen, destino]) {
      if (t.sedeId && t.sedeId !== t.usuario.sedeId)
        throw errorNegocio(`La sede de ${nombreTec(t)} no está bien registrada; revísala antes de traspasar`);
    }
    if (!(await tablaTraspasos()))
      throw errorNegocio('Falta aplicar la migración de traspasos (prisma/sql/20261118_traspasos_tecnicos.sql)');

    const nombreO = nombreTec(origen);
    const nombreD = nombreTec(destino);

    const resultado = await prisma.$transaction(async (tx) => {
      // 1. Bloqueo igual para A→B y B→A (ids ordenados): sin deadlock entre ellos
      for (const id of [origenId, destinoId].sort()) {
        await tx.$queryRaw`SELECT 1 AS ok FROM pg_advisory_xact_lock(hashtext(${'traspaso:' + id}))`;
      }
      const onusPedidas = onuIds.length
        ? await tx.onu.findMany({ where: { id: { in: onuIds } }, select: { id: true, codigoPon: true, productoId: true } })
        : [];
      const productosBloqueo = [...new Set([...items.map(it => Number(it.productoId ?? it.producto_id)), ...onusPedidas.map(o => o.productoId)])];
      if (productosBloqueo.length) {
        await tx.$queryRaw`SELECT id FROM asignaciones_tecnicos WHERE tecnico_id = ${origenId} AND sede_id = ${sedeId} AND producto_id IN (${Prisma.join(productosBloqueo)}) FOR UPDATE`;
      }

      // 2. Saldo ya con lo confirmado por otros traspasos
      const saldo = await saldoTraspasable(tx, { tecnicoId: origenId, sedeId, sedeBaseId: sedeBaseDe(origen) });

      const traspaso = await tx.traspasoTecnico.create({
        data: { sedeId, tecnicoOrigenId: origenId, tecnicoDestinoId: destinoId, registradoPor: req.usuario.id, comentario },
      });

      const subir = (productoId, n) => tx.asignacionTecnico.upsert({
        where: { tecnicoId_productoId_sedeId: { tecnicoId: destinoId, productoId, sedeId } },
        update: { cantidad: { increment: n } },
        create: { tecnicoId: destinoId, productoId, sedeId, cantidad: n },
      });
      const bajar = async (productoId, n) => (await tx.asignacionTecnico.updateMany({
        where: { tecnicoId: origenId, productoId, sedeId, cantidad: { gte: n } },
        data: { cantidad: { decrement: n } },
      })).count;

      const resumenItems = [];
      const detallesLog = [];
      for (const it of items) {
        const productoId = Number(it.productoId ?? it.producto_id);
        const s = saldo.items.find(x => x.productoId === productoId);
        if (!s) {
          const prod = await tx.producto.findUnique({ where: { id: productoId }, select: { nombre: true } });
          const nombreProd = prod?.nombre || `producto ${productoId}`;
          if (saldo.productosOnu.includes(productoId))
            throw errorNegocio(`${nombreProd} se pasa eligiendo los códigos de las ONUs`);
          throw errorNegocio(`${nombreO} no tiene ${nombreProd}`);
        }
        const medible = s.tipo === 'METROS';
        const crudo = medible ? it.metros : it.cantidad;
        if (medible && (crudo === undefined || crudo === null || crudo === ''))
          throw errorNegocio(`Indica los metros de ${s.nombre}`);
        const n = Number(crudo);
        if (!Number.isInteger(n) || n <= 0)
          throw errorNegocio(medible
            ? `Los metros de ${s.nombre} deben ser un número entero mayor a 0`
            : `La cantidad de ${s.nombre} debe ser un número entero mayor a 0`);
        const u = medible ? 'm' : s.unidad;
        if (n > s.disponible) {
          if (s.deuda > 0) throw errorNegocio(`${nombreO} tiene deuda de ${s.deuda} ${u} de ${s.nombre}; no puede pasar`);
          throw errorNegocio(`${nombreO} solo puede pasar ${s.disponible} ${u} de ${s.nombre}`);
        }

        let k = n;
        let sueltos = 0;
        if (medible) {
          const mpu = s.metrosPorUnidad;
          k = Math.min(Math.floor(n / mpu), Math.max(0, Math.floor(s.asignado - s.enDevolucionRollos)));
          sueltos = n - k * mpu;
        }
        if (k > 0 && (await bajar(productoId, k)) !== 1)
          throw errorNegocio(`${nombreO} ya no tiene ${n} ${u} de ${s.nombre}`);
        // La fila del destino tiene que existir aunque k=0: los inventarios recorren las asignaciones
        await subir(productoId, k);

        await tx.traspasoTecnicoDetalle.create({
          data: { traspasoId: traspaso.id, productoId, tipo: medible ? 'METROS' : 'CANTIDAD', cantidad: n, rollosCompletos: medible ? k : 0, metrosSueltos: sueltos },
        });
        resumenItems.push(`${n} ${u} de ${s.nombre}`);
        detallesLog.push({ productoId, producto: s.nombre, tipo: medible ? 'METROS' : 'CANTIDAD', cantidad: n, unidad: u, rollosCompletos: medible ? k : 0, metrosSueltos: sueltos });
      }

      const onusMovidas = [];
      for (const onuId of onuIds) {
        const o = saldo.onus.find(x => x.id === onuId);
        if (!o) {
          const bloqueada = saldo.onusBloqueadas.find(x => x.id === onuId);
          if (bloqueada) throw errorNegocio(`La ONU ${bloqueada.codigoPon} es un equipo retirado de un cliente; primero debe devolverse y revisarse`);
          const pedida = onusPedidas.find(x => x.id === onuId);
          throw errorNegocio(`La ONU ${pedida?.codigoPon || `ID ${onuId}`} no está en manos de ${nombreO} o ya no está disponible`);
        }
        const mov = await tx.onu.updateMany({
          where: { id: onuId, tecnicoId: origenId, sedeId, cliente: null, salidaDirecta: false },
          data: { tecnicoId: destinoId },
        });
        if (mov.count !== 1) throw errorNegocio(`La ONU ${o.codigoPon} ya no está disponible`);
        // Dato viejo inconsistente: si la asignación del origen ya está en 0 no se falla
        const ajuste = (await bajar(o.productoId, 1)) === 1;
        await subir(o.productoId, 1);
        await tx.traspasoTecnicoDetalle.create({
          data: { traspasoId: traspaso.id, productoId: o.productoId, tipo: 'ONU', cantidad: 1, onuId, codigoPon: o.codigoPon },
        });
        onusMovidas.push({ id: onuId, codigoPon: o.codigoPon, ajusteAsignacion: ajuste });
      }

      await anotarMovimientos(tx, onusMovidas, {
        tipo: 'TRASPASO_TECNICO', sedeId, referencia: traspaso.id,
        detalle: `de ${nombreO} a ${nombreD}`, usuarioId: req.usuario.id,
      });

      await tx.logActividad.create({
        data: {
          usuarioId:  req.usuario.id,
          accion:     'TRASPASO_TECNICO',
          tabla:      'traspasos_tecnicos',
          registroId: String(traspaso.id),
          detalles:   {
            sedeId,
            origen: { id: origenId, nombre: nombreO },
            destino: { id: destinoId, nombre: nombreD },
            items: detallesLog,
            onus: onusMovidas.map(o => o.codigoPon),
            ...(onusMovidas.some(o => !o.ajusteAsignacion) && { ajusteAsignacion: false }),
          },
          ip: req.ip,
        },
      });

      const resumen = [...(onusMovidas.length ? [`${onusMovidas.length} ONU${onusMovidas.length > 1 ? 's' : ''} (${onusMovidas.map(o => o.codigoPon).join(', ')})`] : []), ...resumenItems];
      return { traspasoId: traspaso.id, resumen };
    }, { timeout: 20000 });

    res.json({ ok: true, ...resultado });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    next(err);
  }
};

module.exports = {
  verStock,
  catalogoTecnico,
  entradaStock,
  salidaStock,
  salidaStockMultiple,
  salidaDirecta,
  asignarCompleto,
  enviarProductosSede,
  listarEnviosPendientes,
  verConfigRecepcion,
  guardarConfigRecepcion,
  listarEnviosOrigen,
  confirmarEnvio,
  cancelarEnvio,
  statsControlador,
  inventarioTecnico,
  recomponerInventario,
  disponibleTraspaso,
  traspasoTecnico,
  auditoriaControlador,
  miInventario,
  registrarConsumo,
  registrarRetiro,
  listarOnusSalidaDirecta,
  reingresarOnuSalidaDirecta,
  enviarRequerimientoCorreo,
};