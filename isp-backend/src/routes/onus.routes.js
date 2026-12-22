const router = require('express').Router();
const ctrl = require('../controllers/onus-inventario.controller');
const reglas = require('../controllers/onus-reglas.controller');
const { buscarHistorial } = require('../controllers/onus-historial.controller');
const { authMiddleware, requireRol } = require('../middleware/auth.middleware');

router.use(authMiddleware);

router.get('/', requireRol('SUPERADMIN', 'ADMIN', 'OPERADOR_NOC', 'GERENTE'), ctrl.listar);
router.get('/historial', requireRol('SUPERADMIN', 'ADMIN', 'OPERADOR_NOC', 'SECRETARIA', 'GERENTE'), buscarHistorial);
router.get('/reglas', reglas.listar);
router.get('/reglas/productos', requireRol('SUPERADMIN'), reglas.productosOnu);
router.post('/reglas/probar', requireRol('SUPERADMIN', 'ADMIN', 'OPERADOR_NOC'), reglas.probar);
router.post('/reglas', requireRol('SUPERADMIN'), reglas.crear);
router.patch('/reglas/:id', requireRol('SUPERADMIN'), reglas.editar);
router.get('/codigos-por-revisar', requireRol('SUPERADMIN', 'ADMIN', 'OPERADOR_NOC', 'GERENTE'), reglas.porRevisar);
router.get('/estado-codigo', requireRol('SUPERADMIN', 'ADMIN', 'OPERADOR_NOC'), ctrl.estadoCodigo);
router.post('/reingresar', requireRol('SUPERADMIN', 'ADMIN', 'OPERADOR_NOC'), ctrl.reingresar);
router.post('/', requireRol('SUPERADMIN', 'ADMIN', 'OPERADOR_NOC'), ctrl.crear);
router.patch('/:id/codigo', requireRol('SUPERADMIN', 'ADMIN', 'OPERADOR_NOC'), ctrl.actualizarCodigo);

module.exports = router;