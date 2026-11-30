// Candados para que dos sincronizaciones de Siscadre no se pisen
// (boton manual vs. automatica, o dos instancias del backend).
//
// Dos capas:
//  1. Un Set en memoria (mismo proceso).
//  2. Un advisory lock de Postgres con pg_try_advisory_xact_lock dentro de una
//     transaccion que dura mientras corre la tarea (entre procesos). Al ser de
//     transaccion se libera solo, aunque el proceso muera: no puede quedar colgado.
const prisma = require('./prisma');

const enMemoria = new Set();
const TOPE_MS = 60 * 60 * 1000; // la transaccion no pasa de 1 h

// Clave estable de 32 bits
const claveInt = (texto) => {
  let h = 0;
  for (let i = 0; i < texto.length; i++) h = (Math.imul(h, 31) + texto.charCodeAt(i)) | 0;
  return h;
};
const ESPACIO = 7301; // identifica "siscadre" en pg_try_advisory_xact_lock(int, int)

// Ejecuta fn() solo si nadie mas tiene el candado `nombre`.
// Devuelve { ocupado: true } si estaba tomado; si no, { ocupado: false, valor }.
async function conCandado(nombre, fn) {
  if (enMemoria.has(nombre)) return { ocupado: true };
  enMemoria.add(nombre);
  try {
    let resultado;
    const tomado = await prisma.$transaction(async (tx) => {
      const [{ ok }] = await tx.$queryRaw`SELECT pg_try_advisory_xact_lock(${ESPACIO}::int, ${claveInt(nombre)}::int) AS ok`;
      if (!ok) return false;
      resultado = await fn();
      return true;
    }, { timeout: TOPE_MS, maxWait: 10000 });
    return tomado ? { ocupado: false, valor: resultado } : { ocupado: true };
  } finally {
    enMemoria.delete(nombre);
  }
}

const candadoConexion = (id) => `conexion:${id}`;
const CANDADO_CICLO = 'ciclo-auto';

module.exports = { conCandado, candadoConexion, CANDADO_CICLO };
