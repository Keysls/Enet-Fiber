// Aviso automático de limpieza de ONUs caídas. NO borra nada: genera una propuesta pendiente que un
// administrador autoriza desde Monitoreo OLT (ver limpieza.service.js).
//
// Cada hora revisa la config 'monitoreo_olt': si limpiezaActiva, pasaron limpiezaCadaDias desde la última revisión
// y la hora de Lima está entre 03:00 y 05:00, genera la propuesta (y avisa por Telegram y por la campana del NOC).
// Se enciende igual que el monitoreo (MONITOREO_OLT; por defecto solo en producción). Un advisory lock de
// Postgres evita que dos instancias lo hagan a la vez.
const { conCandado } = require('../utils/siscadreLock');
const { habilitado } = require('./monitoreoOlt');

const CANDADO = 'limpieza-onus-aviso';
const CADA_MS = 60 * 60 * 1000;
let timer = null;

// `servicios` se puede inyectar (pruebas)
async function revisar({ ahora = new Date(), mon = require('../controllers/olt/monitoreo.service'), limpieza = require('../controllers/olt/limpieza.service'), logica = require('../controllers/olt/limpieza.logica') } = {}) {
  try {
    const cfg = await mon.leerConfig({ fresco: true });
    if (!logica.debeAvisar(cfg, ahora)) return { corrio: false };
    const r = await conCandado(CANDADO, async () => {
      const x = await limpieza.generarPropuesta({ ahora });
      await mon.marcarLimpiezaUltima(ahora);
      return x;
    });
    if (r.ocupado) return { corrio: false, motivo: 'otra instancia lo está haciendo' };
    console.log(`[limpieza-onus] revisión lista: ${r.valor.creada ? `propuesta con ${r.valor.items} ONUs en ${r.valor.olts} OLT` : r.valor.motivo}`);
    return { corrio: true, ...r.valor };
  } catch (e) {
    console.error('[limpieza-onus] ERROR:', e.message);
    return { corrio: false, motivo: `error: ${e.message}` };
  }
}

function iniciarLimpiezaOnus() {
  if (!habilitado()) return false;
  if (timer) return true;
  timer = setInterval(() => { revisar(); }, CADA_MS);
  timer.unref?.();
  console.log('[limpieza-onus] activo: revisa cada hora si toca generar el aviso de limpieza (config monitoreo_olt)');
  return true;
}

function detenerLimpiezaOnus() { if (timer) clearInterval(timer); timer = null; }

module.exports = { iniciarLimpiezaOnus, detenerLimpiezaOnus, revisar };
