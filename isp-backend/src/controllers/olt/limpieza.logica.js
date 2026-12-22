// src/controllers/olt/limpieza.logica.js
// Lógica PURA (sin BD ni red) de "Limpiar ONUs caídas": qué ONUs son candidatas, qué puertos se protegen,
// comandos de respaldo/borrado por SSH y cuándo toca generar el aviso automático.
// Se prueba con test/limpieza.test.js.

const HORAS_MIN_PREDETERMINADO = 42;
const UMBRAL_PUERTO = 0.5;          // si más de la mitad del puerto está caído, se protege (puede ser una falla)
const MAX_PREDETERMINADO = 30;      // ONUs por aviso automático
const MAX_SELECCION = 200;          // ONUs por ejecución manual
const VENTANA_LIMA = { desde: 3, hasta: 5 }; // hora de Lima [desde, hasta) en la que se genera el aviso
const OFFSET_LIMA_H = -5;

// Mismo criterio que el NOC: isp-noc/src/utils/potenciaOnu.js (ESTADOS_CAIDA) y el filtro "Solo caídas"
const ESTADOS_CAIDA = ['LOS', 'DyingGasp', 'OffLine'];
const esCaida = (estado) => ESTADOS_CAIDA.includes(estado);

const HORA_MS = 3600 * 1000;
const entero255 = (n) => Number.isInteger(n) && n >= 0 && n <= 255;
const ms = (d) => (d instanceof Date ? d.getTime() : new Date(d).getTime());

// filas: onu_estado_actual [{puerto, onuId, serie, nombre, estado, desde}]
// Devuelve las caídas con desde <= ahora - horasMin, con horasCaida (entero, hacia abajo).
const candidatas = (filas, { ahora = new Date(), horasMin = HORAS_MIN_PREDETERMINADO } = {}) => {
  const corte = ms(ahora) - horasMin * HORA_MS;
  return (filas || [])
    .filter(f => esCaida(f.estado) && f.desde && ms(f.desde) <= corte)
    .map(f => ({ ...f, horasCaida: Math.floor((ms(ahora) - ms(f.desde)) / HORA_MS) }));
};

// Separa las candidatas de puertos donde (caídas del puerto / total del puerto) > umbral.
// Las "caídas del puerto" cuentan TODAS las ONUs caídas (no solo las que superan las horas mínimas).
const evaluarPuertos = (filasDeLaOlt, cands, { umbral = UMBRAL_PUERTO } = {}) => {
  const total = new Map(), caidas = new Map();
  for (const f of filasDeLaOlt || []) {
    total.set(f.puerto, (total.get(f.puerto) || 0) + 1);
    if (esCaida(f.estado)) caidas.set(f.puerto, (caidas.get(f.puerto) || 0) + 1);
  }
  const sobre = new Set();
  const puertosOmitidos = [];
  for (const [puerto, t] of total) {
    const c = caidas.get(puerto) || 0;
    if (t > 0 && c / t > umbral && cands.some(x => x.puerto === puerto)) {
      sobre.add(puerto);
      puertosOmitidos.push({ puerto, caidas: c, total: t });
    }
  }
  puertosOmitidos.sort((a, b) => a.puerto.localeCompare(b.puerto, undefined, { numeric: true }));
  return {
    aLimpiar: cands.filter(x => !sobre.has(x.puerto)),
    sobreUmbral: cands.filter(x => sobre.has(x.puerto)),
    puertosOmitidos,
  };
};

// Ordena por horasCaida desc y corta en max
const aplicarTope = (lista, max) => [...lista].sort((a, b) => b.horasCaida - a.horasCaida).slice(0, Math.max(0, max));

// ── Comandos ZTE ──
const params = ({ slot, pon, onuId, modeloOlt }) => {
  if (![slot, pon, onuId].every(entero255)) throw new Error('Slot, puerto o ID de ONU no válido');
  return { s: slot, p: pon, id: onuId, c600: ['C600', 'C610', 'C620'].includes(String(modeloOlt || '').toUpperCase()) };
};

const buildComandosRespaldo = (x) => {
  const { s, p, id, c600 } = params(x);
  const onu = c600 ? `gpon_onu-1/${s}/${p}:${id}` : `gpon-onu_1/${s}/${p}:${id}`;
  return [`show running-config interface ${onu}`, `show onu running config ${onu}`];
};

// Borra varias ONUs del mismo puerto en una sola sesión (onuIds: lista)
const buildComandosBorrarPuerto = ({ slot, pon, onuIds, modeloOlt }) => {
  if (!Array.isArray(onuIds) || !onuIds.length) throw new Error('Sin ONUs para borrar');
  for (const id of onuIds) params({ slot, pon, onuId: id, modeloOlt });
  const { s, p, c600 } = params({ slot, pon, onuId: onuIds[0], modeloOlt });
  const iface = c600 ? `interface gpon_olt-1/${s}/${p}` : `interface gpon-olt_1/${s}/${p}`;
  return ['configure terminal', iface, ...onuIds.map(id => `no onu ${id}`), 'exit', 'exit'];
};
const buildComandosBorrar = ({ slot, pon, onuId, modeloOlt }) => buildComandosBorrarPuerto({ slot, pon, onuIds: [onuId], modeloOlt });
// Se guarda UNA sola vez al final de cada OLT
const buildComandoGuardar = () => ['write'];

// Quita eco de comandos, prompts y líneas vacías de la salida SSH
const sinEcoNiPrompt = (texto) => String(texto || '').split('\n').map(l => l.trim()).filter(l =>
  l && !/show |terminal length/i.test(l) && !/[#>]$/.test(l) && !/^\S+[#>]\s*/.test(l));

// El respaldo es válido si, tras quitar eco y prompts, aparece EXACTAMENTE la interfaz de esa ONU
// (mismo formato que buildComandosRespaldo) y al menos una línea de configuración más (name, tcont, gemport...).
const respaldoValido = (texto, rechazada, onu) => {
  if (rechazada || !onu) return false;
  let p;
  try { p = params(onu); } catch { return false; }
  const iface = (p.c600 ? `interface gpon_onu-1/${p.s}/${p.p}:${p.id}` : `interface gpon-onu_1/${p.s}/${p.p}:${p.id}`).toLowerCase();
  const lineas = sinEcoNiPrompt(texto);
  if (!lineas.some(l => l.toLowerCase() === iface)) return false;
  return lineas.some(l => !/^interface\b/i.test(l) && !['!', 'end', '$'].includes(l.toLowerCase()));
};

const norm = (s) => String(s || '').replace(/\s+/g, '').toLowerCase();
// Serie en vivo vs guardada: si alguna falta no se puede comparar (se acepta); si ambas existen deben coincidir
const mismaSerie = (a, b) => !norm(a) || !norm(b) || norm(a) === norm(b);

const partirPuerto = (puerto) => {
  const m = /^1\/(\d+)\/(\d+)$/.exec(String(puerto || ''));
  return m ? { slot: Number(m[1]), pon: Number(m[2]) } : null;
};

// ── Propuesta de limpieza (aviso automático) ──
// grupos: [{ oltId, oltNombre, filas }] (filas = onu_estado_actual de la OLT). Devuelve los items de la propuesta:
// primero las de puertos sanos, luego (si cabe en `max`) las de puertos sobre el umbral marcadas sobreUmbral.
const armarPropuesta = (grupos, { ahora = new Date(), horasMin = HORAS_MIN_PREDETERMINADO, max = MAX_PREDETERMINADO } = {}) => {
  const sanas = [], sobre = [], puertosOmitidos = [];
  for (const g of grupos || []) {
    const cands = candidatas(g.filas, { ahora, horasMin });
    if (!cands.length) continue;
    const ev = evaluarPuertos(g.filas, cands);
    const lite = (f, sobreUmbral) => ({
      oltId: g.oltId, oltNombre: g.oltNombre, puerto: f.puerto, onuId: f.onuId, serie: f.serie || null,
      nombre: f.nombre || null, estado: f.estado, desde: new Date(f.desde).toISOString(), horasCaida: f.horasCaida, sobreUmbral,
    });
    sanas.push(...ev.aLimpiar.map(f => lite(f, false)));
    sobre.push(...ev.sobreUmbral.map(f => lite(f, true)));
    puertosOmitidos.push(...ev.puertosOmitidos.map(p => ({ ...p, oltId: g.oltId, oltNombre: g.oltNombre })));
  }
  const total = sanas.length + sobre.length;
  const items = [...aplicarTope(sanas, max), ...aplicarTope(sobre, max - Math.min(max, sanas.length))].slice(0, max);
  return { items, puertosOmitidos, total, recortadas: total - items.length };
};

// Qué hacer con una propuesta nueva. pendientes: propuestas PENDIENTE existentes [{id}]
const decidirPropuesta = ({ items, pendientes = [] }) =>
  (!items || !items.length
    ? { crear: false, vencer: [] }
    : { crear: true, vencer: pendientes.map(p => p.id) });

const textoAvisoTelegram = ({ total, olts, horasMin }) =>
  `Limpieza de ONUs pendiente de autorización: ${total} ONUs caídas más de ${horasMin} h en ${olts} OLT${olts === 1 ? '' : 's'}. Revisa en Monitoreo OLT.`;

// ── Programación del aviso ──
const horaLima = (fecha) => (new Date(ms(fecha) + OFFSET_LIMA_H * HORA_MS).getUTCHours());
const TOLERANCIA_MS = 3 * HORA_MS; // la revisión cae a distinta hora dentro de la ventana de 2 h

// cfg: configuración de monitoreo (limpiezaActiva, limpiezaCadaDias, limpiezaUltima)
const debeAvisar = (cfg, ahora = new Date()) => {
  if (!cfg || !cfg.limpiezaActiva) return false;
  const h = horaLima(ahora);
  if (h < VENTANA_LIMA.desde || h >= VENTANA_LIMA.hasta) return false;
  if (!cfg.limpiezaUltima) return true;
  return ms(ahora) - ms(cfg.limpiezaUltima) >= cfg.limpiezaCadaDias * 24 * HORA_MS - TOLERANCIA_MS;
};

module.exports = {
  HORAS_MIN_PREDETERMINADO, UMBRAL_PUERTO, MAX_PREDETERMINADO, MAX_SELECCION, VENTANA_LIMA,
  ESTADOS_CAIDA, esCaida, candidatas, evaluarPuertos, aplicarTope,
  buildComandosRespaldo, buildComandosBorrar, buildComandosBorrarPuerto, buildComandoGuardar,
  respaldoValido, mismaSerie, partirPuerto, armarPropuesta, decidirPropuesta, textoAvisoTelegram, horaLima, debeAvisar, entero255,
};
