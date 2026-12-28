const router = require('express').Router();
const bcrypt = require('bcryptjs');
const prisma = require('../utils/prisma');
const { authMiddleware, requireRol } = require('../middleware/auth.middleware');
const { validarSectorIds, SELECT_SECTORES, aplanarSectores } = require('../utils/sectores');

router.use(authMiddleware);

// ═════════════════════════════════════════════════════════════
// RUTAS LITERALES PRIMERO (deben ir ANTES de las paramétricas)
// ═════════════════════════════════════════════════════════════

// ─────────────────────────────────────────────────────────────
// PATCH /api/usuarios/perfil — el propio usuario edita su perfil
// ─────────────────────────────────────────────────────────────
router.patch('/perfil', async (req, res, next) => {
  console.log('🟢 [PERFIL] Llegó la request, usuario:', req.usuario?.id);

  try {
    const { nombre, apellido, telefono } = req.body;
    const actualizado = await prisma.usuario.update({
      where: { id: req.usuario.id },
      data: {
        ...(nombre   && { nombre }),
        ...(apellido && { apellido }),
        ...(telefono !== undefined && { telefono }),
      },
      select: {
        id: true, nombre: true, apellido: true, email: true,
        rol: true, telefono: true, activo: true, createdAt: true,
        totpActivo: true,
        sede: { select: { id: true, nombre: true, ciudad: true } },
      },
    });
    res.json(actualizado);
  } catch (err) { next(err); }
});

// ═════════════════════════════════════════════════════════════
// LISTAR / CREAR
// ═════════════════════════════════════════════════════════════

// ─────────────────────────────────────────────────────────────
// GET /api/usuarios
// SUPERADMIN → ve ADMIN, OPERADOR_NOC, SUPERADMIN (con sus sedes)
// ADMIN      → ve solo los TECNICO de su sede
// ─────────────────────────────────────────────────────────────
router.get('/', requireRol('SUPERADMIN', 'ADMIN'), async (req, res, next) => {
  try {
    let where = {};

    if (req.usuario.rol === 'ADMIN') {
      where = { sedeId: req.usuario.sedeId, rol: 'TECNICO' };
    } else {
      const { roles, sedeId } = req.query;
      where = {
        rol: roles
          ? { in: roles.split(',') }
          : { in: ['SUPERADMIN', 'OPERADOR_NOC', 'ADMIN', 'GERENTE'] },
        ...(sedeId && { sedeId }),
      };
    }

    const usuarios = await prisma.usuario.findMany({
      where,
      select: {
        id: true, nombre: true, apellido: true, email: true,
        rol: true, telefono: true, activo: true, createdAt: true,
        totpActivo: true,
        sede: { select: { id: true, nombre: true, ciudad: true } },
        sectores: SELECT_SECTORES,
      },
      orderBy: { nombre: 'asc' },
    });

    res.json(usuarios.map(aplanarSectores));
  } catch (err) { next(err); }
});

// ─────────────────────────────────────────────────────────────
// POST /api/usuarios
// Solo SUPERADMIN puede crear: SUPERADMIN, OPERADOR_NOC, ADMIN
// ─────────────────────────────────────────────────────────────
router.post('/', requireRol('SUPERADMIN'), async (req, res, next) => {
  try {
    const { nombre, apellido, email, password, telefono, rol, sedeId, sectorIds } = req.body;

    if (!nombre || !apellido || !email || !password || !rol)
      return res.status(400).json({ error: 'Faltan campos requeridos' });

    // Validar fortaleza de contraseña
    if (password.length < 8)
      return res.status(400).json({ error: 'La contraseña debe tener al menos 8 caracteres' });
    if (!/[A-Z]/.test(password))
      return res.status(400).json({ error: 'La contraseña debe contener al menos una mayúscula' });
    if (!/[0-9]/.test(password))
      return res.status(400).json({ error: 'La contraseña debe contener al menos un número' });

    const rolesPermitidos = ['SUPERADMIN', 'OPERADOR_NOC', 'ADMIN', 'GERENTE'];
    if (!rolesPermitidos.includes(rol))
      return res.status(400).json({ error: `Rol inválido. Permitidos: ${rolesPermitidos.join(', ')}` });

    if (rol === 'ADMIN' && !sedeId)
      return res.status(400).json({ error: 'Un ADMIN debe tener una sede asignada' });

    if (['SUPERADMIN', 'OPERADOR_NOC', 'GERENTE'].includes(rol) && sedeId)
      return res.status(400).json({ error: `El rol ${rol} no puede tener sede asignada` });

    if (sedeId) {
      const sede = await prisma.sede.findUnique({ where: { id: sedeId } });
      if (!sede || !sede.activo)
        return res.status(404).json({ error: 'Sede no encontrada o inactiva' });
    }

    // Sectores: solo aplican a un OPERADOR_NOC (en otro rol se ignoran)
    let sectoresNuevos = [];
    if (rol === 'OPERADOR_NOC' && sectorIds !== undefined) {
      const v = await validarSectorIds(sectorIds);
      if (v.error) return res.status(400).json({ error: v.error });
      sectoresNuevos = v.ids;
    }

    const hash    = await bcrypt.hash(password, 12);
    const usuario = aplanarSectores(await prisma.usuario.create({
      data: {
        nombre:   nombre.trim(),
        apellido: apellido.trim(),
        email:    email.toLowerCase().trim(),
        password: hash,
        telefono,
        rol,
        sedeId: sedeId || null,
        ...(sectoresNuevos.length && { sectores: { create: sectoresNuevos.map(sectorId => ({ sectorId })) } }),
      },
      select: {
        id: true, nombre: true, apellido: true, email: true,
        rol: true, telefono: true, activo: true, createdAt: true,
        sede: { select: { id: true, nombre: true, ciudad: true } },
        sectores: SELECT_SECTORES,
      },
    }));

    await prisma.logActividad.create({
      data: {
        usuarioId:  req.usuario.id,
        accion:     'CREAR_USUARIO',
        tabla:      'usuarios',
        registroId: usuario.id,
        detalles:   { rol, sedeId, email, ...(sectoresNuevos.length && { sectorIds: sectoresNuevos }) },
        ip:         req.ip,
      },
    });

    res.status(201).json(usuario);
  } catch (err) {
    if (err.code === 'P2002') return res.status(409).json({ error: 'El email ya está registrado' });
    next(err);
  }
});


// ═════════════════════════════════════════════════════════════
// SECRETARIOS — ADMIN gestiona secretarios de su sede
// ═════════════════════════════════════════════════════════════

// Cuentas que el ADMIN gestiona en su sede: /secretarios → SECRETARIA, /supervisores → SUPERVISOR
const ROL_DE_RUTA = { secretarios: 'SECRETARIA', supervisores: 'SUPERVISOR' };
const ROLES_GESTIONADOS_POR_ADMIN = Object.values(ROL_DE_RUTA);

// GET /api/usuarios/secretarios | /supervisores — lista las cuentas de ese rol en la sede del admin
router.get(['/secretarios', '/supervisores'], requireRol('ADMIN'), async (req, res, next) => {
  try {
    const rol = ROL_DE_RUTA[req.path.replace(/\//g, '')];
    const secretarios = await prisma.usuario.findMany({
      where: { sedeId: req.usuario.sedeId, rol },
      select: {
        id: true, nombre: true, apellido: true, email: true,
        telefono: true, activo: true, createdAt: true, totpActivo: true,
      },
      orderBy: { nombre: 'asc' },
    });
    res.json(secretarios);
  } catch (err) { next(err); }
});

// POST /api/usuarios/secretarios | /supervisores — ADMIN crea la cuenta en su sede
router.post(['/secretarios', '/supervisores'], requireRol('ADMIN'), async (req, res, next) => {
  try {
    const rol = ROL_DE_RUTA[req.path.replace(/\//g, '')];
    const { nombre, apellido, email, password, telefono, dni } = req.body;
    const sedeId = req.usuario.sedeId;

    if (!nombre || !apellido || !email || !password)
      return res.status(400).json({ error: 'Faltan campos requeridos' });

    const hash    = await bcrypt.hash(password, 12);
    const usuario = await prisma.usuario.create({
      data: {
        nombre:   nombre.trim(),
        apellido: apellido.trim(),
        email:    email.toLowerCase().trim(),
        password: hash,
        telefono: telefono || null,
        rol,
        sedeId,
      },
      select: {
        id: true, nombre: true, apellido: true, email: true,
        telefono: true, activo: true, createdAt: true,
      },
    });

    res.status(201).json(usuario);
  } catch (err) {
    if (err.code === 'P2002') return res.status(409).json({ error: 'El email ya está registrado' });
    next(err);
  }
});

// PATCH /api/usuarios/:id — ADMIN edita secretarios de su sede
// (reemplaza el requireRol de SUPERADMIN para este caso)

// ═════════════════════════════════════════════════════════════
// RUTAS PARAMÉTRICAS (deben ir DESPUÉS de las literales)
// ═════════════════════════════════════════════════════════════


// PATCH /api/usuarios/:id/cerrar-sesion — SUPERADMIN fuerza logout
// PATCH /api/usuarios/:id/desactivar-2fa — SUPERADMIN desactiva 2FA de emergencia
router.patch('/:id/desactivar-2fa', requireRol('SUPERADMIN', 'ADMIN'), async (req, res, next) => {
  try {
    const usuario = await prisma.usuario.findUnique({ where: { id: req.params.id } });
    if (!usuario) return res.status(404).json({ error: 'Usuario no encontrado' });

    // ADMIN solo puede desactivar 2FA de secretarios y supervisores de su propia sede
    if (req.usuario.rol === 'ADMIN') {
      if (usuario.sedeId !== req.usuario.sedeId || !ROLES_GESTIONADOS_POR_ADMIN.includes(usuario.rol))
        return res.status(403).json({ error: 'Solo puedes gestionar secretarios de tu sede' });
    }

    if (!usuario.totpActivo)
      return res.status(400).json({ error: 'El usuario no tiene 2FA activo' });

    await prisma.usuario.update({
      where: { id: req.params.id },
      data:  { totpSecret: null, totpActivo: false },
    });

    // ... resto del log de actividad
    res.json({ ok: true, mensaje: '2FA desactivado correctamente' });
  } catch (err) { next(err); }
});

router.patch('/:id/cerrar-sesion', requireRol('SUPERADMIN'), async (req, res, next) => {
  try {
    await prisma.tokenSesion.updateMany({
      where: { usuarioId: req.params.id, activo: true },
      data:  { activo: false },
    });
    await prisma.logActividad.create({
      data: {
        usuarioId:  req.usuario.id,
        accion:     'CERRAR_SESION_FORZADO',
        tabla:      'usuarios',
        registroId: req.params.id,
        detalles:   { motivo: 'Forzado por SUPERADMIN' },
        ip:         req.ip,
      },
    });
    res.json({ ok: true, mensaje: 'Sesión cerrada correctamente' });
  } catch (err) { next(err); }
});

// ─────────────────────────────────────────────────────────────
// PATCH /api/usuarios/:id/activar — SUPERADMIN activa/desactiva
// ─────────────────────────────────────────────────────────────
router.patch('/:id/activar', requireRol('SUPERADMIN', 'ADMIN'), async (req, res, next) => {
  try {
    const { activo } = req.body;
    // ADMIN solo activa/desactiva secretarios y supervisores de su propia sede
    if (req.usuario.rol === 'ADMIN') {
      const target = await prisma.usuario.findUnique({ where: { id: req.params.id } });
      if (!target || target.sedeId !== req.usuario.sedeId || !ROLES_GESTIONADOS_POR_ADMIN.includes(target.rol))
        return res.status(403).json({ error: 'Solo puedes gestionar secretarios y supervisores de tu sede' });
    }
    const usuario = await prisma.usuario.update({
      where: { id: req.params.id },
      data:  { activo },
      select: { id: true, nombre: true, apellido: true, activo: true, rol: true },
    });
    res.json(usuario);
  } catch (err) { next(err); }
});

// ─────────────────────────────────────────────────────────────
// PATCH /api/usuarios/:id/password
// El propio usuario cambia su contraseña / SUPERADMIN la resetea
// ─────────────────────────────────────────────────────────────
router.patch('/:id/password', async (req, res, next) => {
  try {
    const { passwordActual, passwordNueva } = req.body;

    const esPropioUsuario = req.usuario.id === req.params.id;
    const esSuperAdmin    = req.usuario.rol === 'SUPERADMIN';
    const esAdmin         = req.usuario.rol === 'ADMIN';

    // ADMIN puede resetear password de secretarios de su sede
    let esAdminDeSede = false;
    if (esAdmin && !esPropioUsuario) {
      const target = await prisma.usuario.findUnique({ where: { id: req.params.id } });
      esAdminDeSede = target?.sedeId === req.usuario.sedeId && ROLES_GESTIONADOS_POR_ADMIN.includes(target?.rol);
    }

    if (!esPropioUsuario && !esSuperAdmin && !esAdminDeSede)
      return res.status(403).json({ error: 'No autorizado' });

    const usuario = await prisma.usuario.findUnique({ where: { id: req.params.id } });
    if (!usuario) return res.status(404).json({ error: 'Usuario no encontrado' });

    if (esPropioUsuario && !esSuperAdmin) {
      const ok = await bcrypt.compare(passwordActual, usuario.password);
      if (!ok) return res.status(401).json({ error: 'Contraseña actual incorrecta' });
    }

    const hash = await bcrypt.hash(passwordNueva || req.body.password, 12);
    await prisma.usuario.update({ where: { id: req.params.id }, data: { password: hash } });

    res.json({ mensaje: 'Contraseña actualizada correctamente' });
  } catch (err) { next(err); }
});


// ─────────────────────────────────────────────────────────────
// PATCH /api/usuarios/:id — SUPERADMIN edita cualquier usuario
// ─────────────────────────────────────────────────────────────
router.patch('/:id', requireRol('SUPERADMIN', 'ADMIN'), async (req, res, next) => {
  try {
    const { nombre, apellido, telefono, sedeId, activo, dni, sectorIds } = req.body;

    // ADMIN solo puede editar usuarios de su propia sede
    if (req.usuario.rol === 'ADMIN') {
      const target = await prisma.usuario.findUnique({ where: { id: req.params.id } });
      if (!target || target.sedeId !== req.usuario.sedeId)
        return res.status(403).json({ error: 'No autorizado' });
    }

    // El gerente no tiene sede propia: se ignora cualquier sedeId que llegue
    const objetivo = sedeId !== undefined
      ? await prisma.usuario.findUnique({ where: { id: req.params.id }, select: { rol: true, sedeId: true } })
      : null;
    const ignorarSede = objetivo?.rol === 'GERENTE';

    // La sede de un técnico no se cambia por aquí: su inventario y sus devoluciones se quedarían en la sede vieja.
    if (objetivo?.rol === 'TECNICO' && (sedeId || null) !== (objetivo.sedeId || null))
      return res.status(400).json({ error: 'La sede de un técnico se cambia en Técnicos → Cambiar de sede (así se lleva su material)' });

    // Sectores: solo los fija un SUPERADMIN y solo en un OPERADOR_NOC (en otro caso se ignoran)
    let sectoresNuevos = null;
    if (sectorIds !== undefined && req.usuario.rol === 'SUPERADMIN') {
      const dest = await prisma.usuario.findUnique({ where: { id: req.params.id }, select: { rol: true } });
      if (dest?.rol === 'OPERADOR_NOC') {
        const v = await validarSectorIds(sectorIds);
        if (v.error) return res.status(400).json({ error: v.error });
        sectoresNuevos = v.ids;
      }
    }

    const actualizar = (db) => db.usuario.update({
      where: { id: req.params.id },
      data: {
        ...(nombre   && { nombre }),
        ...(apellido && { apellido }),
        ...(telefono !== undefined && { telefono }),
        ...(sedeId   !== undefined && !ignorarSede && { sedeId }),
        ...(activo   !== undefined && { activo }),
      },
      select: {
        id: true, nombre: true, apellido: true, email: true,
        rol: true, telefono: true, activo: true,
        sede: { select: { id: true, nombre: true } },
        sectores: SELECT_SECTORES,
      },
    });

    // Reemplaza el conjunto de sectores en una transacción
    const usuario = sectoresNuevos
      ? await prisma.$transaction(async (tx) => {
        await tx.usuarioSector.deleteMany({ where: { usuarioId: req.params.id } });
        if (sectoresNuevos.length) await tx.usuarioSector.createMany({ data: sectoresNuevos.map(sectorId => ({ usuarioId: req.params.id, sectorId })) });
        return actualizar(tx);
      })
      : await actualizar(prisma);

    if (sectoresNuevos) {
      await prisma.logActividad.create({
        data: { usuarioId: req.usuario.id, accion: 'ASIGNAR_SECTORES_USUARIO', tabla: 'usuarios', registroId: req.params.id, detalles: { sectorIds: sectoresNuevos }, ip: req.ip },
      });
    }

    res.json(aplanarSectores(usuario));
  } catch (err) { next(err); }
});

module.exports = router;