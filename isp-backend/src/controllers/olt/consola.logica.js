// src/controllers/olt/consola.logica.js
// Lógica pura (sin BD ni red) de la consola SSH del panel Monitoreo OLT y de la búsqueda por MAC.

const { esC600Plus } = require('./zte.commands');

const MAX_LINEAS    = 40;
const MAX_LARGO_LIN = 300;

// ── Comandos que se calibran con la OLT real (ZTE). Cambiar aquí si la versión de firmware usa otra sintaxis. ──
// C600+ (TITAN): verificados con salida real. C300/C320: sin verificar aún.
const CMD_MACS_ONU_C600       = 'show mac interface';           // MACs de equipos detrás de la ONU (C600+, verificado)
const CMD_MACS_ONU_C300       = 'show mac gpon onu';            // (C300/C320, sin verificar)
const CMD_MAC_ONU_PROPIA_C600 = 'show gpon remote-onu ip-host'; // bloques 'MAC address:' de la ONU (C600+, verificado)
const CMD_MAC_ONU_PROPIA_C300 = 'show gpon remote-onu wan-ip';  // (C300/C320, sin verificar)
const CMD_MACS_ONU       = CMD_MACS_ONU_C300;       // alias histórico (familia C300)
const CMD_MAC_ONU_PROPIA = CMD_MAC_ONU_PROPIA_C300; // alias histórico (familia C300)
const CMD_BUSCAR_MAC     = 'show mac';              // tabla de MACs de la OLT; 'show mac <mac>' busca una

// ── dividirComandos: texto → { lineas } | { error } ──
const dividirComandos = (texto) => {
  const crudo = String(texto ?? '');
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(crudo.replace(/\r/g, '')))
    return { error: 'Los comandos tienen caracteres no permitidos (de control).' };

  const lineas = crudo.replace(/\r/g, '').split('\n')
    .map(l => l.trim())
    .filter(l => l && !l.startsWith('!') && !l.startsWith('#'));

  if (lineas.length === 0) return { error: 'Escribe al menos un comando.' };
  if (lineas.length > MAX_LINEAS) return { error: `Máximo ${MAX_LINEAS} líneas por envío.` };
  if (lineas.some(l => l.length > MAX_LARGO_LIN)) return { error: `Cada línea puede tener como máximo ${MAX_LARGO_LIN} caracteres.` };
  return { lineas };
};

// ── comandosPeligrosos: líneas que piden confirmación ──
const RE_PELIGROSO = /(^\s*(no|configure|conf)\b)|\b(reboot|reload|restart|delete|erase|format|shutdown|restore|reset|clear|write)\b/i;
const comandosPeligrosos = (lineas) => (lineas || []).filter(l => RE_PELIGROSO.test(String(l)));

// ── limpiarSalida: quita ANSI, \r, aplica retrocesos, --More-- y el eco de 'terminal length 0' ──
const limpiarSalida = (texto) => {
  let t = String(texto ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')
    // eslint-disable-next-line no-control-regex
    .replace(/\x1b[()][A-Za-z0-9]/g, '')
    // eslint-disable-next-line no-control-regex
    .replace(/\x1b[=>78MDEHc]/g, '')
    .replace(/\r\n/g, '\n').replace(/\r/g, '');
  // Retrocesos: borran el carácter anterior (no cruzan saltos de línea)
  if (t.includes('\b')) {
    const out = [];
    for (const ch of t) {
      if (ch === '\b') { if (out.length && out[out.length - 1] !== '\n') out.pop(); }
      else out.push(ch);
    }
    t = out.join('');
  }
  return t.split('\n')
    .filter(l => !/--More--/i.test(l) && !/terminal length 0\s*$/i.test(l))
    .join('\n');
};

// ── MAC ──
const normalizarMac = (texto) => {
  const t = String(texto ?? '').trim();
  if (!/^[0-9a-f]{2}([:-][0-9a-f]{2}){5}$/i.test(t) && !/^[0-9a-f]{4}\.[0-9a-f]{4}\.[0-9a-f]{4}$/i.test(t) && !/^[0-9a-f]{12}$/i.test(t)) return null;
  return t.replace(/[:.\-]/g, '').toLowerCase();
};
const macZte     = (m) => `${m.slice(0, 4)}.${m.slice(4, 8)}.${m.slice(8, 12)}`;
const macLegible = (m) => m.toUpperCase().match(/.{2}/g).join(':');

const RE_MAC_PUNTOS = /\b[0-9a-f]{4}\.[0-9a-f]{4}\.[0-9a-f]{4}\b/gi;
const RE_MAC_PARES  = /\b(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}\b/gi;

// Todas las MAC del texto → [{ mac (12 hex minúscula), vlan|null, linea }], sin duplicados
const extraerMacs = (salida) => {
  const vistas = new Set(), out = [];
  for (const linea of String(salida ?? '').split(/\r?\n/)) {
    for (const re of [RE_MAC_PUNTOS, RE_MAC_PARES]) {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(linea))) {
        const mac = normalizarMac(m[0]);
        if (!mac || mac === 'ffffffffffff' || mac === '000000000000' || vistas.has(mac)) continue;
        vistas.add(mac);
        const despues = linea.slice(m.index + m[0].length).trim().split(/\s+/)[0];
        const vlan = /^\d{1,4}$/.test(despues) ? Number(despues) : null;
        out.push({ mac, vlan, linea: linea.trim() });
      }
    }
  }
  return out;
};

// Referencias a ONU en la salida → [{ slot, pon, onuId }] sin duplicados
const extraerPuertosOnu = (salida) => {
  const vistos = new Set(), out = [];
  const texto = String(salida ?? '');
  const agregar = (slot, pon, onuId) => {
    const k = `${slot}/${pon}:${onuId}`;
    if (vistos.has(k)) return;
    vistos.add(k); out.push({ slot: Number(slot), pon: Number(pon), onuId: Number(onuId) });
  };
  let m;
  const reOnu = /gpon[-_]onu[-_]\d+\/(\d+)\/(\d+):(\d+)/gi;
  while ((m = reOnu.exec(texto))) agregar(m[1], m[2], m[3]);
  const reVport = /vport-\d+\/(\d+)\/(\d+)\.(\d+):\d+/gi;
  while ((m = reVport.exec(texto))) agregar(m[1], m[2], m[3]);
  return out;
};

// ── Constructores de comandos ──
const valida = (n) => { const x = (n === null || n === '' || typeof n === 'boolean') ? NaN : Number(n); if (!Number.isInteger(x) || x < 0 || x > 255) throw new Error('Slot, puerto o ID de ONU no válido'); return x; };
const puertoOnu = ({ slot, pon, onuId, modeloOlt }) => {
  const s = valida(slot), p = valida(pon), id = valida(onuId);
  return esC600Plus(modeloOlt) ? `gpon_onu-1/${s}/${p}:${id}` : `gpon-onu_1/${s}/${p}:${id}`;
};

const buildComandoMacsOnu      = (params) => [`${esC600Plus(params.modeloOlt) ? CMD_MACS_ONU_C600 : CMD_MACS_ONU_C300} ${puertoOnu(params)}`];
const buildComandoMacOnuPropia = (params) => [`${esC600Plus(params.modeloOlt) ? CMD_MAC_ONU_PROPIA_C600 : CMD_MAC_ONU_PROPIA_C300} ${puertoOnu(params)}`];

// Líneas de la tabla 'show mac' cuyo puerto es exactamente esa ONU (vport-1/S/P.ID:n, gpon-onu_1/S/P:ID, gpon_onu-1/S/P:ID).
// Los límites evitan que la ONU 1 coincida con 10/11/12 o que slot/pon coincidan parcialmente.
const filtrarLineasDeOnu = (salida, { slot, pon, onuId }) => {
  const s = valida(slot), p = valida(pon), id = valida(onuId);
  const re = new RegExp(`(?:vport-\\d+/${s}/${p}\\.${id}:\\d+|gpon[-_]onu[-_]\\d+/${s}/${p}:${id})(?!\\d)`, 'i');
  return String(salida ?? '').split(/\r?\n/).filter(l => re.test(l));
};
const filtrarMacsDeOnu = (salida, params) => extraerMacs(filtrarLineasDeOnu(salida, params).join('\n'));
const buildComandoBuscarMac    = ({ mac12 }) => [`${CMD_BUSCAR_MAC} ${macZte(mac12)}`];

module.exports = {
  MAX_LINEAS, MAX_LARGO_LIN, CMD_MACS_ONU, CMD_MAC_ONU_PROPIA, CMD_BUSCAR_MAC,
  CMD_MACS_ONU_C600, CMD_MACS_ONU_C300, CMD_MAC_ONU_PROPIA_C600, CMD_MAC_ONU_PROPIA_C300,
  filtrarLineasDeOnu, filtrarMacsDeOnu,
  dividirComandos, comandosPeligrosos, limpiarSalida,
  normalizarMac, macZte, macLegible, extraerMacs, extraerPuertosOnu,
  buildComandoMacsOnu, buildComandoMacOnuPropia, buildComandoBuscarMac,
};
