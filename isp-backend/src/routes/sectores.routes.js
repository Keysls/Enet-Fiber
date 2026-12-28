const router = require('express').Router();
const ctrl   = require('../controllers/sectores.controller');
const { authMiddleware, requireRol } = require('../middleware/auth.middleware');

router.use(authMiddleware);

// Cualquier usuario autenticado ve los sectores (un NOC con sectores asignados solo los suyos)
router.get('/',      ctrl.listar);
router.patch('/:id', requireRol('SUPERADMIN'), ctrl.actualizar);

module.exports = router;
