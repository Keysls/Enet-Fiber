const router = require('express').Router();
const prisma = require('../utils/prisma');
const { authMiddleware, requireRol } = require('../middleware/auth.middleware');
const { PREDETERMINADO, navidadActiva, validarNavidad } = require('../utils/navidad');

// Configuración general (tabla config_sistema, clave → JSON).
// GET /api/config/navidad es PÚBLICO: lo necesita la pantalla de login.

let cache = { valor: null, hasta: 0 };
const CACHE_MS = 60_000;

async function leerNavidad() {
  try {
    const fila = await prisma.configSistema.findUnique({ where: { clave: 'navidad' } });
    return fila ? fila.valor : PREDETERMINADO;
  } catch {
    return null; // tabla inexistente o BD caída → se muestra como apagado
  }
}

router.get('/navidad', async (req, res) => {
  try {
    if (Date.now() >= cache.hasta) {
      cache = { valor: await leerNavidad(), hasta: Date.now() + CACHE_MS };
    }
    if (!cache.valor) return res.json({ activo: false });
    res.json(navidadActiva(cache.valor));
  } catch {
    res.json({ activo: false });
  }
});

router.put('/navidad', authMiddleware, requireRol('SUPERADMIN'), async (req, res, next) => {
  try {
    const v = validarNavidad(req.body);
    if (!v.ok) return res.status(400).json({ error: v.error });
    const quien = req.usuario.email || req.usuario.id;
    await prisma.configSistema.upsert({
      where:  { clave: 'navidad' },
      create: { clave: 'navidad', valor: v.valor, actualizadoPor: quien },
      update: { valor: v.valor, actualizadoPor: quien },
    });
    cache = { valor: null, hasta: 0 };
    try {
      await prisma.logActividad.create({
        data: { usuarioId: req.usuario.id, accion: 'CONFIG_NAVIDAD', detalles: v.valor, ip: req.ip },
      });
    } catch { /* el log no debe tumbar el guardado */ }
    res.json(navidadActiva(v.valor));
  } catch (err) { next(err); }
});

module.exports = router;
