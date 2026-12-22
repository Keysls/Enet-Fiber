// src/routes/olt/olt.routes.js

const router       = require('express').Router();
const ctrl         = require('../../controllers/olt/olt.controller');
const onuCtrl      = require('../../controllers/onu.controller');
const fabricantes  = require('../../controllers/olt/fabricantes.controller');
const snmpCtrl     = require('../../controllers/olt/snmp.controller');
const monCtrl      = require('../../controllers/olt/monitoreo.controller');
const gestionCtrl  = require('../../controllers/olt/onu-gestion.controller');
const consolaCtrl  = require('../../controllers/olt/consola.controller');
const limpiezaCtrl = require('../../controllers/olt/limpieza.controller');
const { authMiddleware, requireRol } = require('../../middleware/auth.middleware');

router.use(authMiddleware);

// ── Fabricantes y modelos ─────────────────────────────────────
router.get('/fabricantes', requireRol('SUPERADMIN', 'ADMIN'), fabricantes.listar);

// ── ONUs — para panel NOC (replica Authorization.tsx) ─────────
router.get('/pendientes',        requireRol('SUPERADMIN', 'OPERADOR_NOC'), onuCtrl.pendientes);
router.get('/next-id',           requireRol('SUPERADMIN', 'OPERADOR_NOC'), onuCtrl.nextId);
router.post('/autorizar',        requireRol('SUPERADMIN', 'OPERADOR_NOC'), onuCtrl.autorizar);
router.get('/tcont/:oltId',      requireRol('SUPERADMIN', 'OPERADOR_NOC'), onuCtrl.tcontPerfiles);
router.get('/onutype/:oltId',    requireRol('SUPERADMIN', 'OPERADOR_NOC'), onuCtrl.onuTypes);

// ── Monitoreo SNMP (solo lectura) ─────────────────────────────
const rolesSnmp = requireRol('SUPERADMIN', 'ADMIN', 'OPERADOR_NOC');
router.get('/snmp/olts',                          rolesSnmp, snmpCtrl.listarOlts);
router.get('/:id/snmp/test',                      rolesSnmp, snmpCtrl.probar);
router.get('/:id/snmp/arbol',                     rolesSnmp, snmpCtrl.arbol);
router.get('/:id/snmp/puerto/:slot/:puerto',      rolesSnmp, snmpCtrl.puerto);
router.post('/:id/snmp/potencias',                rolesSnmp, snmpCtrl.potencias);
router.get('/:id/snmp/onu/:slot/:puerto/:onuId',  rolesSnmp, snmpCtrl.detalleOnu);

// ── Monitoreo de caídas de ONUs (alertas, eventos, historial, gráficos) ──
// Rutas fijas antes de las genéricas /:id.
const rolesMon  = requireRol('SUPERADMIN', 'ADMIN', 'OPERADOR_NOC'); // ADMIN solo ve su sede
const rolesNoc  = requireRol('SUPERADMIN', 'OPERADOR_NOC');
router.get('/buscar-mac',                         rolesNoc, consolaCtrl.buscarMac); // antes de /:id
// Limpiar ONUs caídas (rutas fijas, antes de /:id). La config del aviso automático va en /monitoreo/config.
router.get('/limpieza/vista-previa',              rolesNoc, limpiezaCtrl.vistaPrevia);
router.post('/limpieza/ejecutar',                 rolesNoc, limpiezaCtrl.ejecutar);
router.get('/limpieza/historial',                 rolesNoc, limpiezaCtrl.historial);
router.get('/limpieza/propuesta',                 rolesNoc, limpiezaCtrl.propuesta);
router.post('/limpieza/propuesta/:id/autorizar',  rolesNoc, limpiezaCtrl.autorizar);
router.post('/limpieza/propuesta/:id/rechazar',   rolesNoc, limpiezaCtrl.rechazar);
router.get('/monitoreo/config',                   rolesNoc, monCtrl.obtenerConfig);
router.put('/monitoreo/config',                   requireRol('SUPERADMIN'), monCtrl.guardarConfig);
router.get('/monitoreo/whatsapp',                 requireRol('SUPERADMIN'), monCtrl.whatsappEstado);
router.post('/monitoreo/whatsapp/probar',         requireRol('SUPERADMIN'), monCtrl.whatsappProbar);
router.get('/monitoreo/whatsapp/grupos',          requireRol('SUPERADMIN'), monCtrl.whatsappGrupos);
router.get('/monitoreo/alertas/resumen',          rolesMon, monCtrl.resumenAlertas);
router.get('/monitoreo/alertas',                  rolesMon, monCtrl.listarAlertas);
router.patch('/monitoreo/alertas/:id/vista',      rolesNoc, monCtrl.marcarVista);
router.patch('/monitoreo/alertas/:id/resolver',   rolesNoc, monCtrl.resolverAlerta);
router.get('/:id/monitoreo/eventos',              rolesMon, monCtrl.eventos);
router.get('/:id/monitoreo/onu/:slot/:puerto/:onuId/historial', rolesMon, monCtrl.historialOnu);
router.get('/:id/monitoreo/estado-actual',       rolesMon, monCtrl.estadoActual);
router.get('/:id/monitoreo/caidas',              rolesMon, monCtrl.caidas);
router.get('/:id/monitoreo/graficos',             rolesMon, monCtrl.graficos);
router.post('/:id/monitoreo/leer-ahora',          rolesNoc, monCtrl.leerAhora);

// Panel Monitoreo OLT: cambiar nombre de una ONU (SSH, mismos roles que autorizar) y sincronizar (mismos roles que "Leer ahora")
router.put('/:id/onus/:slot/:puerto/:onuId/nombre', rolesNoc, gestionCtrl.renombrarOnu);
router.post('/:id/sincronizar',                   rolesNoc, gestionCtrl.sincronizar);

// Consola SSH (solo SUPERADMIN) y MACs (de una ONU y búsqueda por MAC)
router.post('/:id/consola',                       requireRol('SUPERADMIN'), consolaCtrl.ejecutarConsola);
router.get('/:id/onus/:slot/:puerto/:onuId/macs', rolesNoc, consolaCtrl.macsOnu);

// ── CRUD OLTs ─────────────────────────────────────────────────
router.get('/',             requireRol('SUPERADMIN', 'ADMIN'), ctrl.listar);
router.get('/sede/:sedeId', requireRol('SUPERADMIN', 'ADMIN'), ctrl.listarPorSede);
router.post('/',            requireRol('SUPERADMIN', 'ADMIN'), ctrl.crear);
router.put('/:id',          requireRol('SUPERADMIN', 'ADMIN'), ctrl.actualizar);
router.delete('/:id',       requireRol('SUPERADMIN'),          ctrl.eliminar);
router.post('/:id/test',    requireRol('SUPERADMIN', 'ADMIN'), ctrl.test);

module.exports = router;
