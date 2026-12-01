const router = require('express').Router();
const ctrl   = require('../controllers/tecnicos.controller');
const { authMiddleware, requireRol } = require('../middleware/auth.middleware');

router.use(authMiddleware);

router.get('/ubicaciones', requireRol('SUPERADMIN', 'ADMIN', 'OPERADOR_NOC', 'SECRETARIA', 'SUPERVISOR', 'GERENTE'), ctrl.obtenerUbicaciones);
router.patch('/mi-ubicacion', requireRol('TECNICO'), ctrl.reportarUbicacion);

router.get('/',    requireRol('SUPERADMIN', 'ADMIN', 'SECRETARIA', 'SUPERVISOR', 'GERENTE', 'OPERADOR_NOC'), ctrl.listar);

// Técnico en varias sedes y cambio de sede (antes de /:id)
router.put('/:id/sedes-extra',     requireRol('SUPERADMIN', 'OPERADOR_NOC', 'ADMIN'), ctrl.actualizarSedesExtra);
router.get('/:id/cambio-sede',     requireRol('SUPERADMIN', 'OPERADOR_NOC', 'ADMIN'), ctrl.resumenCambioSede);
router.post('/:id/cambio-sede',    requireRol('SUPERADMIN', 'OPERADOR_NOC', 'ADMIN'), ctrl.cambiarSede);

router.get('/:id', requireRol('SUPERADMIN', 'ADMIN', 'SECRETARIA', 'SUPERVISOR', 'OPERADOR_NOC'), ctrl.obtener);
router.post('/',                   requireRol('SUPERADMIN', 'ADMIN'), ctrl.crear);
router.put('/:id',                 requireRol('SUPERADMIN', 'ADMIN'), ctrl.actualizar);
router.post('/:id/reset-password', requireRol('SUPERADMIN', 'ADMIN'), ctrl.resetPassword);

module.exports = router;