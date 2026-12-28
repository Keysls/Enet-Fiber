const bcrypt = require('bcryptjs');
const prisma  = require('../utils/prisma');
const { anotarMovimientos } = require('../utils/onuMovimientos');
const { saldosPorSede } = require('../utils/inventarioSedes');
const { sedesVisibles } = require('../utils/sectores');
const {
  puedeAtender, apoyosDeSedes, tablaSedesExtra, sedeBaseDe, sedesExtraDe, sedesExtraDeVarios,
  visitantesDeSede, puedeVerTecnico,
} = require('../utils/sedeApoyo');

// ─────────────────────────────────────────────────────────────
// GET /api/tecnicos
// SUPERADMIN → todos (puede filtrar por sedeId)
// ADMIN       → solo los de su sede
// ─────────────────────────────────────────────────────────────
const listar = async (req, res, next) => {
  try {
    const { activo, zona, sedeId, tipo } = req.query;

    const where = {
      ...(activo !== undefined && { activo: activo === 'true' }),
      ...(zona && { zonaAsignada: { contains: zona, mode: 'insensitive' } }),
    };

    // Sede cuyo panel se está viendo: la del admin/supervisor/secretaria, o la elegida por el superadmin
    const sedeVista = ['ADMIN','SECRETARIA','SUPERVISOR'].includes(req.usuario.rol) ? req.usuario.sedeId : (sedeId || null);
    // NOC con sectores: solo técnicos de las sedes de sus sectores
    const visibles = await sedesVisibles(req);
    if (visibles) {
      if (sedeVista && !visibles.includes(sedeVista)) return res.json([]);
      if (!sedeVista) where.usuario = { sedeId: { in: visibles } };
    }
    // Técnicos de OTRA sede que trabajan aquí (sede extra) o que aún tienen material de esta sede
    const visitantes = sedeVista ? await visitantesDeSede(sedeVista) : new Map();
    if (sedeVista) {
      const propios = { usuario: { sedeId: sedeVista } };
      const idsVisitantes = { id: { in: [...visitantes.keys()] } };
      if (tipo === 'propios') Object.assign(where, propios);
      else if (tipo === 'visitantes') Object.assign(where, idsVisitantes);
      else where.OR = [propios, idsVisitantes];
    }

    const tecnicos = await prisma.tecnico.findMany({
      where,
      include: {
        usuario: {
          select: {
            id: true, nombre: true, apellido: true,
            email: true, telefono: true, activo: true, sedeId: true,
            sede: { select: { id: true, nombre: true, ciudad: true } },
          },
        },
        _count: {
          select: {
            ordenes: { where: { estado: { in: ['PENDIENTE_TECNICO', 'ACEPTADA', 'EN_PROCESO'] } } },
          },
        },
      },
      orderBy: { usuario: { nombre: 'asc' } },
    });

    // Sedes extra y sedes cuyas órdenes atiende cada técnico (base + las que apoya + extra)
    const bases = [...new Set(tecnicos.map(t => t.usuario.sedeId).filter(Boolean))];
    const [apoyos, extras] = await Promise.all([
      bases.length ? apoyosDeSedes(bases) : {},
      sedesExtraDeVarios(tecnicos.map(t => t.id)),
    ]);

    res.json(tecnicos.map(t => {
      const baseId = t.usuario.sedeId;
      const v = visitantes.get(t.id);
      const sedesExtra = extras[t.id] || [];
      return {
        ...t,
        visitante:    !!v,
        soloMaterial: !!v?.soloMaterial,
        sedeBase:     t.usuario.sede ? { id: t.usuario.sede.id, nombre: t.usuario.sede.nombre } : null,
        sedesExtra,
        sedesAtiende: [...new Set([baseId, ...(apoyos[baseId] || []).map(s => s.id), ...sedesExtra.map(s => s.id)].filter(Boolean))],
        puedeGestionar: puedeGestionarTecnico(req.usuario, baseId),
      };
    }));
  } catch (err) { next(err); }
};

// GET /api/tecnicos/:id
const obtener = async (req, res, next) => {
  try {
    const tecnico = await prisma.tecnico.findUnique({
      where:   { id: req.params.id },
      include: {
        usuario: {
          select: {
            id: true, nombre: true, apellido: true, email: true, telefono: true,
            sede: { select: { id: true, nombre: true, ciudad: true } },
          },
        },
        ordenes: {
          where:   { estado: { in: ['PENDIENTE_TECNICO', 'ACEPTADA', 'EN_PROCESO'] } },
          orderBy: { fechaServicio: 'asc' },
          take:    10,
        },
      },
    });

    if (!tecnico) return res.status(404).json({ error: 'Técnico no encontrado' });

    // ADMIN no puede ver técnicos de otra sede (salvo los que trabajan en la suya)
    if (!(await puedeVerTecnico(req.usuario, { id: tecnico.id, usuario: { sedeId: tecnico.usuario.sede?.id } })))
      return res.status(403).json({ error: 'No tienes acceso a este técnico' });

    const sedesExtra = (await sedesExtraDeVarios([tecnico.id]))[tecnico.id] || [];
    res.json({ ...tecnico, sedesExtra, puedeGestionar: puedeGestionarTecnico(req.usuario, tecnico.usuario.sede?.id) });
  } catch (err) { next(err); }
};

// ─────────────────────────────────────────────────────────────
// POST /api/tecnicos
// ADMIN crea técnico → hereda automáticamente la sede del admin
// SUPERADMIN puede crear técnico en cualquier sede (requiere sedeId en body)
// ─────────────────────────────────────────────────────────────
const crear = async (req, res, next) => {
  try {
    const { nombre, apellido, email, password, telefono, dni, zonaAsignada, vehiculo, sedeId: sedeIdBody } = req.body;

    if (!nombre || !apellido || !email || !password || !dni)
      return res.status(400).json({ error: 'Faltan campos requeridos' });

    // Determinar sede
    let sedeId;
    if (['ADMIN','SECRETARIA','SUPERVISOR'].includes(req.usuario.rol)) {
      sedeId = req.usuario.sedeId;
    } else {
      // SUPERADMIN debe indicar la sede
      sedeId = sedeIdBody;
    }

    if (!sedeId)
      return res.status(400).json({ error: 'Se requiere una sede para crear el técnico' });

    const sede = await prisma.sede.findUnique({ where: { id: sedeId } });
    if (!sede || !sede.activo)
      return res.status(404).json({ error: 'Sede no encontrada o inactiva' });

    const emailExiste = await prisma.usuario.findUnique({ where: { email: email.toLowerCase() } });
    if (emailExiste) return res.status(409).json({ error: 'El email ya está registrado' });

    const dniExiste = await prisma.tecnico.findFirst({
      where: { dni, sedeId },
    });
    if (dniExiste) return res.status(409).json({ error: 'El DNI ya está registrado en esta sede' });

    const hash = await bcrypt.hash(password, 12);

    const resultado = await prisma.$transaction(async (tx) => {
      const usuario = await tx.usuario.create({
        data: {
          nombre, apellido,
          email:    email.toLowerCase().trim(),
          password: hash,
          telefono,
          rol:      'TECNICO',
          sedeId,
        },
      });
      return tx.tecnico.create({
        data: { usuarioId: usuario.id, dni, sedeId, zonaAsignada, vehiculo },
        include: {
          usuario: {
            select: {
              id: true, nombre: true, apellido: true, email: true, telefono: true,
              sede: { select: { id: true, nombre: true } },
            },
          },
        },
      });
    });

    await prisma.logActividad.create({
      data: {
        usuarioId:  req.usuario.id,
        accion:     'CREAR_TECNICO',
        tabla:      'tecnicos',
        registroId: resultado.id,
        detalles:   { dni, sedeId },
        ip:         req.ip,
      },
    });

    res.status(201).json(resultado);
  } catch (err) { next(err); }
};

// PUT /api/tecnicos/:id
const actualizar = async (req, res, next) => {
  try {
    const { nombre, apellido, telefono, zonaAsignada, vehiculo, activo } = req.body;

    const tecnico = await prisma.tecnico.findUnique({
      where:   { id: req.params.id },
      include: { usuario: true },
    });
    if (!tecnico) return res.status(404).json({ error: 'Técnico no encontrado' });

    // ADMIN no puede modificar técnicos de otra sede
    if (['ADMIN','SECRETARIA','SUPERVISOR'].includes(req.usuario.rol) && tecnico.usuario.sedeId !== req.usuario.sedeId)
      return res.status(403).json({ error: 'No tienes acceso a este técnico' });

    const resultado = await prisma.$transaction(async (tx) => {
      // 1. Actualizar Usuario (datos personales + activo si vino)
      await tx.usuario.update({
        where: { id: tecnico.usuarioId },
        data:  {
          ...(nombre   && { nombre }),
          ...(apellido && { apellido }),
          ...(telefono !== undefined && { telefono }),
          ...(typeof activo === 'boolean' && { activo }),
        },
      });

      // 2. Si se está desactivando, invalidar sesiones activas (logout forzado)
      if (activo === false) {
        await tx.tokenSesion.updateMany({
          where: { usuarioId: tecnico.usuarioId, activo: true },
          data:  { activo: false, fechaCierre: new Date() },
        });
      }

      // 3. Actualizar Tecnico (zona, vehículo, activo)
      return tx.tecnico.update({
        where: { id: req.params.id },
        data:  {
          ...(zonaAsignada !== undefined && { zonaAsignada }),
          ...(vehiculo     !== undefined && { vehiculo }),
          ...(typeof activo === 'boolean' && { activo }),
        },
        include: {
          usuario: {
            select: {
              id: true, nombre: true, apellido: true, email: true, telefono: true,
              activo: true,
              sede: { select: { id: true, nombre: true } },
            },
          },
        },
      });
    });

    // Log de auditoría si hubo cambio de estado activo
    if (typeof activo === 'boolean') {
      await prisma.logActividad.create({
        data: {
          usuarioId:  req.usuario.id,
          accion:     activo ? 'ACTIVAR_TECNICO' : 'DESACTIVAR_TECNICO',
          tabla:      'tecnicos',
          registroId: req.params.id,
          detalles:   { tecnicoId: req.params.id, nuevoEstado: activo },
          ip:         req.ip,
        },
      });
    }

    res.json(resultado);
  } catch (err) { next(err); }
};

// ─────────────────────────────────────────────────────────────
// POST /api/tecnicos/:id/reset-password
// ADMIN  → solo puede resetear técnicos de su sede
// SUPERADMIN → puede resetear cualquier técnico
// ─────────────────────────────────────────────────────────────
const resetPassword = async (req, res, next) => {
  try {
    const { password } = req.body;

    if (!password || password.length < 6)
      return res.status(400).json({ error: 'La contraseña debe tener al menos 6 caracteres' });

    const tecnico = await prisma.tecnico.findUnique({
      where:   { id: req.params.id },
      include: { usuario: true },
    });
    if (!tecnico) return res.status(404).json({ error: 'Técnico no encontrado' });

    // ADMIN solo puede tocar técnicos de su sede
    if (['ADMIN','SECRETARIA','SUPERVISOR'].includes(req.usuario.rol) && tecnico.usuario.sedeId !== req.usuario.sedeId)
      return res.status(403).json({ error: 'No tienes acceso a este técnico' });

    const hash = await bcrypt.hash(password, 12);

    await prisma.$transaction(async (tx) => {
      // 1. Actualizar contraseña
      await tx.usuario.update({
        where: { id: tecnico.usuarioId },
        data:  { password: hash },
      });

      // 2. Invalidar todas las sesiones activas (forzar relogin con nueva pass)
      await tx.tokenSesion.updateMany({
        where: { usuarioId: tecnico.usuarioId, activo: true },
        data:  { activo: false, fechaCierre: new Date() },
      });
    });

    await prisma.logActividad.create({
      data: {
        usuarioId:  req.usuario.id,
        accion:     'RESET_PASSWORD_TECNICO',
        tabla:      'tecnicos',
        registroId: req.params.id,
        detalles:   { tecnicoId: req.params.id, usuarioId: tecnico.usuarioId },
        ip:         req.ip,
      },
    });

    res.json({ ok: true, message: 'Contraseña restablecida. El técnico deberá volver a iniciar sesión.' });
  } catch (err) { next(err); }
};

// ─────────────────────────────────────────────────────────────
// PATCH /api/tecnicos/mi-ubicacion
// El técnico reporta su posición actual (desde la app móvil)
// ─────────────────────────────────────────────────────────────
const reportarUbicacion = async (req, res, next) => {
  try {
    const { lat, lng } = req.body;

    if (lat === undefined || lng === undefined)
      return res.status(400).json({ error: 'lat y lng son obligatorios' });

    const latNum = Number(lat);
    const lngNum = Number(lng);

    if (isNaN(latNum) || isNaN(lngNum) || latNum < -90 || latNum > 90 || lngNum < -180 || lngNum > 180)
      return res.status(400).json({ error: 'Coordenadas inválidas' });

    const tecnico = await prisma.tecnico.findUnique({
      where:  { usuarioId: req.usuario.id },
      select: { id: true },
    });

    if (!tecnico) return res.status(403).json({ error: 'Tu usuario no tiene perfil de técnico' });

    await prisma.tecnico.update({
      where: { id: tecnico.id },
      data: {
        ultimaLat:         latNum,
        ultimaLng:         lngNum,
        ultimaUbicacionAt: new Date(),
      },
    });

    res.json({ ok: true });
  } catch (err) { next(err); }
};

// ─────────────────────────────────────────────────────────────
// GET /api/tecnicos/ubicaciones
// SUPERADMIN → todos los técnicos activos (puede filtrar por sedeId)
// ADMIN       → solo los técnicos activos de su sede
// ─────────────────────────────────────────────────────────────
const obtenerUbicaciones = async (req, res, next) => {
  try {
    const { sedeId } = req.query;

    const where = { activo: true, ultimaLat: { not: null } };

    const sedeVista = ['ADMIN','SECRETARIA','SUPERVISOR'].includes(req.usuario.rol) ? req.usuario.sedeId : (sedeId || null);
    // NOC con sectores: solo técnicos de las sedes de sus sectores
    const visibles = await sedesVisibles(req);
    if (visibles) {
      if (sedeVista && !visibles.includes(sedeVista)) return res.json([]);
      if (!sedeVista) where.usuario = { sedeId: { in: visibles } };
    }
    // También los técnicos de otra sede que trabajan en esta (sede extra activa)
    let visitantes = new Map();
    if (sedeVista) {
      visitantes = await visitantesDeSede(sedeVista);
      for (const [id, v] of visitantes) if (v.soloMaterial) visitantes.delete(id);
      where.OR = [{ usuario: { sedeId: sedeVista } }, { id: { in: [...visitantes.keys()] } }];
    }

    const tecnicos = await prisma.tecnico.findMany({
      where,
      select: {
        id: true,
        ultimaLat: true,
        ultimaLng: true,
        ultimaUbicacionAt: true,
        usuario: {
          select: { id: true, nombre: true, apellido: true, telefono: true, sede: { select: { id: true, nombre: true } } },
        },
      },
    });

    res.json(tecnicos.map(t => ({ ...t, visitante: visitantes.has(t.id), sedeBase: t.usuario.sede })));
  } catch (err) { next(err); }
};

// ─────────────────────────────────────────────────────────────
// Técnico en varias sedes (prisma/sql/20261201_tecnico_multisede.sql)
// ─────────────────────────────────────────────────────────────

// Quién puede configurar sedes extra / cambiar de sede a un técnico:
// SUPERADMIN, OPERADOR_NOC y el ADMIN de su sede BASE (el admin de una sede extra solo lo ve y le asigna).
const puedeGestionarTecnico = (usuario, sedeBaseId) =>
  ['SUPERADMIN', 'OPERADOR_NOC'].includes(usuario.rol) || (usuario.rol === 'ADMIN' && !!sedeBaseId && sedeBaseId === usuario.sedeId);

const cargarTecnicoSedes = (id) => prisma.tecnico.findUnique({
  where:   { id },
  include: { usuario: { select: { id: true, nombre: true, apellido: true, sedeId: true } } },
});
const nombreDe = (t) => `${t.usuario?.nombre || ''} ${t.usuario?.apellido || ''}`.trim() || 'El técnico';

// PUT /api/tecnicos/:id/sedes-extra   body { sedeIds: [] }  → reemplaza el conjunto
const actualizarSedesExtra = async (req, res, next) => {
  try {
    const { sedeIds } = req.body;
    if (!Array.isArray(sedeIds)) return res.status(400).json({ error: 'sedeIds debe ser una lista' });

    const tecnico = await cargarTecnicoSedes(req.params.id);
    if (!tecnico) return res.status(404).json({ error: 'Técnico no encontrado' });
    const baseId = sedeBaseDe(tecnico);
    if (!puedeGestionarTecnico(req.usuario, baseId))
      return res.status(403).json({ error: 'Solo el administrador de la sede del técnico puede cambiar sus sedes' });
    if (!(await tablaSedesExtra()))
      return res.status(400).json({ error: 'Falta aplicar la migración de sedes del técnico (prisma/sql/20261201_tecnico_multisede.sql)' });

    const nuevas = [...new Set(sedeIds.map(String))];
    if (nuevas.includes(baseId)) return res.status(400).json({ error: 'La sede base del técnico no puede ser una sede extra' });
    const sedes = await prisma.sede.findMany({ where: { id: { in: nuevas } }, select: { id: true, nombre: true, activo: true } });
    if (sedes.length !== nuevas.length) return res.status(400).json({ error: 'Alguna sede no existe' });
    if (sedes.some(s => !s.activo)) return res.status(400).json({ error: 'Alguna sede está inactiva' });

    const antes = await prisma.tecnicoSedeExtra.findMany({ where: { tecnicoId: tecnico.id }, select: { sedeId: true, sede: { select: { nombre: true } } } });
    const quitadas = antes.filter(a => !nuevas.includes(a.sedeId));

    await prisma.$transaction(async (tx) => {
      await tx.tecnicoSedeExtra.deleteMany({ where: { tecnicoId: tecnico.id, sedeId: { notIn: nuevas } } });
      if (nuevas.length) {
        await tx.tecnicoSedeExtra.createMany({
          data: nuevas.map(sedeId => ({ tecnicoId: tecnico.id, sedeId, creadoPor: req.usuario.id })),
          skipDuplicates: true,
        });
      }
    });

    // Al quitar una sede donde aún tiene material: se permite, pero se avisa (esa sede lo seguirá viendo hasta que lo devuelva)
    const avisos = [];
    for (const q of quitadas) {
      const filas = await saldosPorSede(prisma, tecnico, { sedeId: q.sedeId });
      const recojos = await prisma.recojo.count({ where: { tecnicoId: tecnico.id, sedeId: q.sedeId, estado: { in: ['en_mano', 'en_revision'] } } });
      if (recojos > 0 || filas.some(f => f.saldo > 0 || f.onus.length > 0))
        avisos.push({ sedeId: q.sedeId, mensaje: `${nombreDe(tecnico)} todavía tiene material de ${q.sede.nombre}; ${q.sede.nombre} lo seguirá viendo hasta que lo devuelva` });
    }

    await prisma.logActividad.create({
      data: {
        usuarioId:  req.usuario.id,
        accion:     'SEDES_EXTRA_TECNICO',
        tabla:      'tecnicos',
        registroId: tecnico.id,
        detalles:   { tecnicoId: tecnico.id, antes: antes.map(a => a.sedeId), despues: nuevas },
        ip:         req.ip,
      },
    });

    res.json({ sedesExtra: sedes.map(s => ({ id: s.id, nombre: s.nombre })), avisos });
  } catch (err) { next(err); }
};

// Qué se mueve y qué lo bloquea al pasar a un técnico de su sede base a otra.
// db = prisma o tx. Devuelve { de, a, items, onus, recojos, bloqueos, hayBloqueos } (o { error, status })
async function planCambioSede(db, tecnico, nuevaSedeId) {
  const viejaId = sedeBaseDe(tecnico);
  if (!nuevaSedeId) return { status: 400, error: 'Elige la sede a la que pasa el técnico' };
  if (nuevaSedeId === viejaId) return { status: 400, error: 'El técnico ya es de esa sede' };
  const [vieja, nueva] = await Promise.all([
    viejaId ? db.sede.findUnique({ where: { id: viejaId }, select: { id: true, nombre: true } }) : null,
    db.sede.findUnique({ where: { id: nuevaSedeId }, select: { id: true, nombre: true, activo: true } }),
  ]);
  if (!nueva) return { status: 400, error: 'La sede de destino no existe' };
  if (!nueva.activo) return { status: 400, error: 'La sede de destino está inactiva' };
  if (!vieja) return { status: 400, error: 'El técnico no tiene sede asignada' };

  const filas = await saldosPorSede(db, tecnico, { sedeId: vieja.id });
  const items = [];
  const onus = [];
  for (const f of filas) {
    const p = f.producto;
    if (f.esOnu) {
      const k = f.onus.length;
      if (k === 0) continue;
      onus.push(...f.onus.map(o => ({ id: o.id, codigoPon: o.codigoPon, productoId: f.productoId })));
      items.push({ productoId: f.productoId, producto: p.nombre, tipo: 'ONU', unidades: k, mover: Math.min(k, Math.floor(f.asignado)), moverNueva: k, resto: 0 });
      continue;
    }
    const s = Math.floor(f.saldo);
    const asignado = Math.floor(f.asignado);
    let k;
    if (f.medible) k = s > 0 ? Math.min(Math.floor(s / f.metrosPorUnidad), asignado) : 0;
    else k = s > 0 ? Math.min(s, asignado) : 0;
    const r = s - k * (f.medible ? f.metrosPorUnidad : 1);
    if (k === 0 && r === 0) continue;
    items.push({
      productoId: f.productoId, producto: p.nombre,
      tipo: f.medible ? 'METROS' : 'CANTIDAD',
      ...(f.medible ? { metros: s, rollos: k, sueltos: r } : { unidades: s }),
      deuda: s < 0 ? -s : 0,
      mover: k, moverNueva: k, resto: r,
    });
  }
  const recojosEnMano = await db.recojo.count({
    where: { tecnicoId: tecnico.id, estado: 'en_mano', OR: [{ sedeId: vieja.id }, { sedeId: null }] },
  });

  // ── Bloqueos ──
  const devoluciones = await db.devolucionTecnico.findMany({
    where: { tecnicoId: tecnico.id, estado: 'pendiente', sedeId: vieja.id }, select: { id: true, createdAt: true },
  });
  const recojosRev = await db.recojo.findMany({
    where: { tecnicoId: tecnico.id, estado: 'en_revision', OR: [{ sedeId: vieja.id }, { sedeId: null }] },
    select: { id: true, tipoEquipo: true, codigoPon: true },
  });
  const extras = (await sedesExtraDe(tecnico.id, db)).filter(s => s !== nueva.id);
  const activas = await db.ordenServicio.findMany({
    where: { tecnicoId: tecnico.id, deletedAt: null, estado: { in: ['PENDIENTE_NOC', 'PENDIENTE_TECNICO', 'ACEPTADA', 'EN_PROCESO'] } },
    select: { id: true, nServicio: true, abonado: true, estado: true, sedeId: true, sede: { select: { nombre: true } } },
  });
  const ordenes = [];
  for (const o of activas) {
    if ((await puedeAtender(nueva.id, o.sedeId)) || extras.includes(o.sedeId)) continue;
    ordenes.push({ id: o.id, nServicio: o.nServicio, abonado: o.abonado, estado: o.estado, sede: o.sede?.nombre || null });
  }
  const dniRepetido = await db.tecnico.findFirst({ where: { dni: tecnico.dni, sedeId: nueva.id, id: { not: tecnico.id } }, select: { id: true } });
  const bloqueos = {
    devoluciones: devoluciones.map(d => ({ id: d.id })),
    recojosEnRevision: recojosRev,
    ordenes,
    dni: dniRepetido ? `Ya hay un técnico con el DNI ${tecnico.dni} en ${nueva.nombre}` : null,
  };
  const hayBloqueos = devoluciones.length > 0 || recojosRev.length > 0 || ordenes.length > 0 || !!dniRepetido;
  return { de: vieja, a: { id: nueva.id, nombre: nueva.nombre }, items, onus, recojos: recojosEnMano, bloqueos, hayBloqueos };
}

// GET /api/tecnicos/:id/cambio-sede?sedeId=X  → resumen para el modal (no cambia nada)
const resumenCambioSede = async (req, res, next) => {
  try {
    const tecnico = await cargarTecnicoSedes(req.params.id);
    if (!tecnico) return res.status(404).json({ error: 'Técnico no encontrado' });
    if (!puedeGestionarTecnico(req.usuario, sedeBaseDe(tecnico)))
      return res.status(403).json({ error: 'Solo el administrador de la sede del técnico puede cambiarlo de sede' });
    const plan = await planCambioSede(prisma, tecnico, req.query.sedeId);
    if (plan.error) return res.status(plan.status).json({ error: plan.error });
    res.json(plan);
  } catch (err) { next(err); }
};

// POST /api/tecnicos/:id/cambio-sede   body { sedeId, motivo }
// Pasa al técnico a otra sede base moviendo TODO su material de la sede vieja (saldo neto) a la nueva.
const cambiarSede = async (req, res, next) => {
  try {
    const nuevaSedeId = req.body.sedeId;
    const motivo = String(req.body.motivo || '').trim();
    if (motivo.length < 3) return res.status(400).json({ error: 'Escribe el motivo del cambio de sede' });

    const tecnico = await cargarTecnicoSedes(req.params.id);
    if (!tecnico) return res.status(404).json({ error: 'Técnico no encontrado' });
    if (!puedeGestionarTecnico(req.usuario, sedeBaseDe(tecnico)))
      return res.status(403).json({ error: 'Solo el administrador de la sede del técnico puede cambiarlo de sede' });

    const resultado = await prisma.$transaction(async (tx) => {
      // Mismo bloqueo que los traspasos: no se cruzan con un traspaso en curso
      await tx.$queryRaw`SELECT 1 AS ok FROM pg_advisory_xact_lock(hashtext(${'traspaso:' + tecnico.id}))`;

      const plan = await planCambioSede(tx, tecnico, nuevaSedeId);
      if (plan.error) throw Object.assign(new Error(plan.error), { status: plan.status });
      if (plan.hayBloqueos)
        throw Object.assign(new Error('Hay pendientes que impiden el cambio de sede'), { status: 409, bloqueos: plan.bloqueos });

      const viejaId = plan.de.id;
      const nuevaId = plan.a.id;

      // Material: la asignación baja en la sede vieja y sube en la nueva (la fila nueva se crea aunque
      // sea 0: los inventarios recorren las asignaciones); lo suelto o la deuda va como par de consumos CAMBIO_SEDE
      const onusAMover = plan.onus;
      if (onusAMover.length) {
        await tx.onu.updateMany({ where: { id: { in: onusAMover.map(o => o.id) }, tecnicoId: tecnico.id }, data: { sedeId: nuevaId } });
        await anotarMovimientos(tx, onusAMover, {
          tipo: 'CAMBIO_SEDE_TECNICO', sedeId: viejaId, sedeDestinoId: nuevaId,
          referencia: tecnico.id, detalle: nombreDe(tecnico), usuarioId: req.usuario.id,
        });
      }
      for (const it of plan.items) {
        if (it.mover > 0) {
          const baja = await tx.asignacionTecnico.updateMany({
            where: { tecnicoId: tecnico.id, productoId: it.productoId, sedeId: viejaId },
            data:  { cantidad: { decrement: it.mover } },
          });
          if (baja.count !== 1) throw Object.assign(new Error(`${nombreDe(tecnico)} ya no tiene ${it.producto} en la sede anterior`), { status: 409 });
        }
        if (it.moverNueva > 0 || it.resto !== 0) {
          await tx.asignacionTecnico.upsert({
            where:  { tecnicoId_productoId_sedeId: { tecnicoId: tecnico.id, productoId: it.productoId, sedeId: nuevaId } },
            create: { tecnicoId: tecnico.id, productoId: it.productoId, sedeId: nuevaId, cantidad: it.moverNueva },
            update: { cantidad: { increment: it.moverNueva } },
          });
        }
        if (it.resto !== 0) {
          await tx.consumoTecnico.createMany({
            data: [
              { tecnicoId: tecnico.id, productoId: it.productoId, cantidad: it.resto, motivo: 'CAMBIO_SEDE', sedeId: viejaId, descripcion: `Cambio de sede a ${plan.a.nombre}` },
              { tecnicoId: tecnico.id, productoId: it.productoId, cantidad: -it.resto, motivo: 'CAMBIO_SEDE', sedeId: nuevaId, descripcion: `Cambio de sede desde ${plan.de.nombre}` },
            ],
          });
        }
      }

      // Equipos recogidos que tiene en mano: pasan con él
      await tx.recojo.updateMany({
        where: { tecnicoId: tecnico.id, estado: 'en_mano', OR: [{ sedeId: viejaId }, { sedeId: null }] },
        data:  { sedeId: nuevaId },
      });

      // Las dos columnas de sede siempre iguales
      await tx.usuario.update({ where: { id: tecnico.usuarioId }, data: { sedeId: nuevaId } });
      await tx.tecnico.update({ where: { id: tecnico.id }, data: { sedeId: nuevaId } });
      // Las sedes extra se conservan; si la nueva base era una de ellas, ya no es "extra"
      if (await tablaSedesExtra()) await tx.tecnicoSedeExtra.deleteMany({ where: { tecnicoId: tecnico.id, sedeId: nuevaId } });

      await tx.logActividad.create({
        data: {
          usuarioId:  req.usuario.id,
          accion:     'CAMBIO_SEDE_TECNICO',
          tabla:      'tecnicos',
          registroId: tecnico.id,
          detalles:   {
            tecnicoId: tecnico.id,
            de: plan.de, a: plan.a, motivo,
            items: plan.items.map(({ productoId, producto, tipo, unidades, metros, rollos, sueltos }) => ({ productoId, producto, tipo, unidades, metros, rollos, sueltos })),
            onus: onusAMover.map(o => o.codigoPon),
            recojos: plan.recojos,
          },
          ip: req.ip,
        },
      });

      return { de: plan.de, a: plan.a, items: plan.items.length, onus: onusAMover.length, recojos: plan.recojos };
    }, { timeout: 20000 });

    res.json({ ok: true, ...resultado });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message, ...(err.bloqueos && { bloqueos: err.bloqueos }) });
    next(err);
  }
};

module.exports = { listar, obtener, crear, actualizar, resetPassword, reportarUbicacion, obtenerUbicaciones, actualizarSedesExtra, resumenCambioSede, cambiarSede };