// Sincronizacion AUTOMATICA con Siscadre (ademas del boton manual).
//
// Cada SISCADRE_AUTO_MIN minutos (alineado a :00/:15/:30/:45) y solo dentro del
// horario DESDE <= hora < HASTA (hora de Lima, America/Lima), recorre TODAS las
// conexiones activas, una sola vez cada una y de forma secuencial.
//
// Variables de entorno (todas opcionales):
//   SISCADRE_AUTO=off        apaga la sincronizacion automatica (por defecto encendida)
//   SISCADRE_AUTO_MIN=15     cada cuantos minutos (1-60)
//   SISCADRE_AUTO_DESDE=8    hora de inicio, inclusive (hora Lima)
//   SISCADRE_AUTO_HASTA=18   hora de fin, exclusiva (ultima corrida 17:45)
//
// Candados: un flag en memoria evita solapar ciclos en este proceso y un
// advisory lock de Postgres evita que dos instancias corran el ciclo a la vez.
// Ademas cada conexion se bloquea con el mismo candado que usa el boton manual.
const prisma = require('../utils/prisma');
const { conCandado, candadoConexion, CANDADO_CICLO } = require('../utils/siscadreLock');

const ZONA = 'America/Lima';

const aEntero = (v, def, min, max) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) && n >= min && n <= max ? n : def;
};

const leerConfig = (env = process.env) => ({
  activo:  String(env.SISCADRE_AUTO || '').toLowerCase() !== 'off',
  cadaMin: aEntero(env.SISCADRE_AUTO_MIN, 15, 1, 60),
  desde:   aEntero(env.SISCADRE_AUTO_DESDE, 8, 0, 23),
  hasta:   aEntero(env.SISCADRE_AUTO_HASTA, 18, 1, 24),
});

// Hora y minuto en Lima, sin depender de la zona de la PC
const horaLima = (fecha = new Date()) => {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: ZONA, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(fecha);
  return { h: Number(p.find(x => x.type === 'hour').value), m: Number(p.find(x => x.type === 'minute').value) };
};

const dentroDeHorario = (fecha, cfg) => {
  const { h } = horaLima(fecha);
  return h >= cfg.desde && h < cfg.hasta;
};

const hhmm = ({ h, m }) => `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;

let corriendo = false;

// Un ciclo completo. `ahora`, `forzarHorario` y `sincronizarFn` se pueden inyectar (pruebas).
async function correrCicloAhora({ ahora = new Date(), cfg = leerConfig(), forzarHorario = false, sincronizarFn } = {}) {
  const resumen = { corrio: false, motivo: null, conexiones: 0, nuevas: 0, existentes: 0, errores: 0, saltadas: 0 };
  if (!forzarHorario && !dentroDeHorario(ahora, cfg)) { resumen.motivo = 'fuera de horario'; return resumen; }
  if (corriendo) {
    resumen.motivo = 'ciclo anterior en curso';
    console.log('[siscadre-auto] ciclo anterior sigue en curso, se salta');
    return resumen;
  }

  corriendo = true;
  try {
    const sincronizar = sincronizarFn || require('../controllers/siscadre.controller').sincronizarConexion;
    const r = await conCandado(CANDADO_CICLO, async () => {
      const conexiones = await prisma.siscadreConexion.findMany({
        where: { activo: true },
        include: { sede: { select: { nombre: true } } },
        orderBy: [{ sedeId: 'asc' }, { tipoServicio: 'asc' }],
      });
      resumen.corrio = true;
      for (const c of conexiones) {
        const etiqueta = `${hhmm(horaLima(new Date()))} sede ${c.sede?.nombre || c.sedeId} (${c.tipoServicio})`;
        try {
          const lock = await conCandado(candadoConexion(c.id), () => sincronizar(c, c.sedeId));
          if (lock.ocupado) {
            resumen.saltadas++;
            console.log(`[siscadre-auto] ${etiqueta}: ya se estaba sincronizando, se salta`);
            continue;
          }
          const res = lock.valor;
          resumen.conexiones++;
          resumen.nuevas += res.nuevas; resumen.existentes += res.existentes; resumen.errores += res.errores;
          if (res.errorConexion) {
            resumen.errores++;
            console.error(`[siscadre-auto] ${etiqueta}: ERROR ${res.errorConexion}`);
          } else {
            console.log(`[siscadre-auto] ${etiqueta}: ${res.nuevas} nuevas, ${res.existentes} existentes${res.errores ? `, ${res.errores} con error` : ''}`);
          }
        } catch (err) {
          resumen.errores++;
          console.error(`[siscadre-auto] ${etiqueta}: ERROR ${err.message}`);
        }
      }
      console.log(`[siscadre-auto] ${hhmm(horaLima(new Date()))} ciclo listo: ${conexiones.length} conexiones, ${resumen.nuevas} nuevas`);
    });
    if (r.ocupado) {
      resumen.motivo = 'otra instancia esta corriendo el ciclo';
      console.log('[siscadre-auto] otra instancia corre el ciclo, se salta');
    }
  } catch (err) {
    console.error('[siscadre-auto] ERROR en el ciclo:', err.message);
    resumen.motivo = `error: ${err.message}`;
  } finally {
    corriendo = false;
  }
  return resumen;
}

let timer = null;

// Programa el siguiente tick en el proximo multiplo de cadaMin.
// Se usan minutos UTC: Lima tiene offset de horas enteras, asi que coinciden con :00/:15/:30/:45 de Lima
// y no dependen de la zona de la PC.
function iniciarSiscadreAuto() {
  const cfg = leerConfig();
  if (!cfg.activo) { console.log('[siscadre-auto] apagada (SISCADRE_AUTO=off)'); return false; }
  if (timer) return true;

  const programar = () => {
    const ahora = new Date();
    const dentro = ((ahora.getUTCMinutes() % cfg.cadaMin) * 60 + ahora.getUTCSeconds()) * 1000 + ahora.getUTCMilliseconds();
    const espera = cfg.cadaMin * 60 * 1000 - dentro;
    timer = setTimeout(async () => {
      try { await correrCicloAhora({ cfg }); } catch (e) { console.error('[siscadre-auto]', e.message); }
      programar();
    }, espera);
  };
  programar();
  console.log(`[siscadre-auto] activa: cada ${cfg.cadaMin} min, de ${cfg.desde}:00 a ${cfg.hasta}:00 (hora Lima)`);
  return true;
}

function detenerSiscadreAuto() { if (timer) clearTimeout(timer); timer = null; }

module.exports = { iniciarSiscadreAuto, detenerSiscadreAuto, correrCicloAhora, leerConfig, horaLima, dentroDeHorario };
