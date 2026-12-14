// Monitoreo de caídas de ONUs: lectura de RESPALDO de estados por SNMP (solo lectura).
//
// Los traps avisan al momento (ver snmpTraps.js); esta lectura cubre lo que un trap no haya avisado.
// Cada intervaloMin minutos (config 'monitoreo_olt', por defecto 20), alineado al reloj, recorre las OLT activas
// con perfil SNMP validado, de a pocas en paralelo. Solo tablas de estado: nunca las potencias.
//
// Variables de entorno:
//   MONITOREO_OLT=1|0   fuerza encendido/apagado (por defecto: encendido solo si NODE_ENV=production)
//
// Un advisory lock de Postgres evita que dos instancias del backend corran el ciclo a la vez.
const { conCandado } = require('../utils/siscadreLock');

const MAX_PARALELO = 3;
const CANDADO = 'monitoreo-olt-ciclo';

const habilitado = (env = process.env) => {
  const v = String(env.MONITOREO_OLT ?? '').trim();
  if (v === '0' || v.toLowerCase() === 'off') return false;
  if (v === '1' || v.toLowerCase() === 'on') return true;
  return env.NODE_ENV === 'production';
};

let corriendo = false;
let ultimaLimpieza = 0;

// Un ciclo completo. `servicio` se puede inyectar (pruebas).
async function correrCiclo({ servicio = require('../controllers/olt/monitoreo.service'), forzar = false } = {}) {
  const resumen = { corrio: false, motivo: null, olts: 0, errores: 0, eventos: 0, alertas: 0 };
  if (corriendo) { resumen.motivo = 'ciclo anterior en curso'; return resumen; }
  corriendo = true;
  try {
    const cfg = await servicio.leerConfig({ fresco: true });
    if (!cfg.activo && !forzar) { resumen.motivo = 'monitoreo desactivado en la configuración'; return resumen; }
    const r = await conCandado(CANDADO, async () => {
      const olts = await servicio.oltsMonitoreables();
      resumen.corrio = true;
      resumen.olts = olts.length;
      const cola = [...olts];
      const trabajador = async () => {
        while (cola.length) {
          const olt = cola.shift();
          try {
            const x = await servicio.leerYProcesar(olt, 'lectura');
            resumen.eventos += x.eventos || 0;
            resumen.alertas += x.alertasNuevas || 0;
          } catch (e) {
            resumen.errores++;
            console.error(`[monitoreo-olt] ${olt.nombre}: ${e.message}`);
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(MAX_PARALELO, olts.length) }, trabajador));
      // Limpieza de retención una vez al día
      if (Date.now() - ultimaLimpieza > 23 * 3600 * 1000) {
        ultimaLimpieza = Date.now();
        try {
          const l = await servicio.limpiarRetencion();
          console.log(`[monitoreo-olt] limpieza: ${l.eventos} eventos, ${l.resumen} resúmenes, ${l.traps} traps`);
        } catch (e) { console.error('[monitoreo-olt] limpieza falló:', e.message); }
      }
      console.log(`[monitoreo-olt] ciclo listo: ${resumen.olts} OLT, ${resumen.eventos} cambios, ${resumen.alertas} alertas nuevas, ${resumen.errores} con error`);
    });
    if (r.ocupado) { resumen.motivo = 'otra instancia corre el ciclo'; }
  } catch (e) {
    console.error('[monitoreo-olt] ERROR en el ciclo:', e.message);
    resumen.motivo = `error: ${e.message}`;
  } finally {
    corriendo = false;
  }
  return resumen;
}

let timer = null;

// Siguiente tick en el próximo múltiplo de intervaloMin (minutos UTC; Lima tiene offset de horas enteras).
function iniciarMonitoreoOlt() {
  if (!habilitado()) { console.log('[monitoreo-olt] apagado (MONITOREO_OLT=1 lo enciende; por defecto solo en producción)'); return false; }
  if (timer) return true;
  const servicio = require('../controllers/olt/monitoreo.service');
  const programar = async () => {
    let cada = 20;
    try { cada = (await servicio.leerConfig()).intervaloMin; } catch { /* usa 20 */ }
    const ahora = new Date();
    const dentro = ((ahora.getUTCMinutes() % cada) * 60 + ahora.getUTCSeconds()) * 1000 + ahora.getUTCMilliseconds();
    timer = setTimeout(async () => {
      try { await correrCiclo({ servicio }); } catch (e) { console.error('[monitoreo-olt]', e.message); }
      programar();
    }, cada * 60 * 1000 - dentro);
  };
  programar();
  console.log('[monitoreo-olt] activo: lectura de respaldo de estados cada intervaloMin minutos (config monitoreo_olt)');
  return true;
}

function detenerMonitoreoOlt() { if (timer) clearTimeout(timer); timer = null; }

module.exports = { iniciarMonitoreoOlt, detenerMonitoreoOlt, correrCiclo, habilitado };
