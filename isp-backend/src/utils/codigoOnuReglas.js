// Reglas de formato del código PON de las ONUs (núcleo sin BD).
// MISMO archivo en isp-backend/src/utils/codigoOnuReglas.js (CommonJS, generado), isp-admin y isp-noc (ESM).
// Una regla: { id, nombre, prefijo, largoTotal, caracteres: 'HEX'|'ALFANUM'|'DIGITOS', ejemplo,
//              convertirHex16, activo, productoIds: [] }
// Si el producto de la ONU tiene reglas vinculadas, el código debe cumplir una de ESAS; si no, cualquier regla activa.

const CHARSET = { HEX: /^[0-9A-F]*$/, ALFANUM: /^[0-9A-Z]*$/, DIGITOS: /^[0-9]*$/ };
const DESC = { HEX: '(0-9, A-F)', ALFANUM: '(letras y números)', DIGITOS: '(solo dígitos)' };

// Reglas de respaldo si la tabla todavía no existe en la BD
const REGLAS_SEMILLA = [
  { id: -1, nombre: 'OpticTimes', prefijo: 'OPTI', largoTotal: 12, caracteres: 'HEX', ejemplo: 'OPTI577A015F', convertirHex16: false, activo: true, productoIds: [] },
  { id: -2, nombre: 'ZTE', prefijo: 'ZTEG', largoTotal: 12, caracteres: 'HEX', ejemplo: 'ZTEGD91FDFB2', convertirHex16: false, activo: true, productoIds: [] },
  { id: -3, nombre: 'Huawei', prefijo: 'HWTC', largoTotal: 12, caracteres: 'HEX', ejemplo: 'HWTC058003B7', convertirHex16: true, activo: true, productoIds: [] },
  { id: -4, nombre: 'XPON', prefijo: 'XPON', largoTotal: 12, caracteres: 'HEX', ejemplo: 'XPON23833AA0', convertirHex16: false, activo: true, productoIds: [] },
  { id: -5, nombre: 'FiberHome', prefijo: 'FHTT', largoTotal: 12, caracteres: 'HEX', ejemplo: 'FHTT6A91C6C8', convertirHex16: false, activo: true, productoIds: [] },
  { id: -6, nombre: 'MAC (12 hex)', prefijo: '', largoTotal: 12, caracteres: 'HEX', ejemplo: '70A56A320CED', convertirHex16: false, activo: false, productoIds: [] },
];

function normalizarCodigoOnu(v) {
  return String(v ?? '').toUpperCase().replace(/[\s\-:.]/g, '');
}

function cumpleRegla(cod, r) {
  return cod.length === r.largoTotal && cod.startsWith(r.prefijo)
    && (CHARSET[r.caracteres] || CHARSET.ALFANUM).test(cod.slice(r.prefijo.length));
}

// 'HWTC058003B7' -> '48575443058003B7'
function codigoA16Hex(cod) {
  if (!/^[A-Z]{4}[0-9A-F]{8}$/.test(cod)) return null;
  return [...cod.slice(0, 4)].map(c => c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')).join('') + cod.slice(4);
}

// '48575443058003B7' -> 'HWTC058003B7' si hay una regla con convertirHex16 cuyo prefijo coincide
function convertir16Hex(cod, reglas) {
  if (!/^[0-9A-F]{16}$/.test(cod)) return null;
  const pref = (cod.slice(0, 8).match(/../g) || []).map(h => parseInt(h, 16));
  if (!pref.every(b => b >= 0x41 && b <= 0x5A)) return null;
  const letras = String.fromCharCode(...pref);
  const cand = letras + cod.slice(8);
  const r = reglas.find(x => x.convertirHex16 && x.prefijo === letras && cumpleRegla(cand, x));
  return r ? cand : null;
}

// Reglas que aplican según el producto: las vinculadas a él, o todas las activas si no tiene
function reglasDeAlcance(reglas, productoId) {
  const activas = (reglas || []).filter(r => r.activo !== false);
  const pid = productoId == null ? null : Number(productoId);
  if (pid != null) {
    const vinc = activas.filter(r => (r.productoIds || []).map(Number).includes(pid));
    if (vinc.length) return { alcance: vinc, activas, vinculadas: true };
  }
  return { alcance: activas, activas, vinculadas: false };
}

function puntaje(cod, r) {
  let p = 0;
  if (r.prefijo && cod.startsWith(r.prefijo)) p += 10;
  let comun = 0;
  while (comun < r.prefijo.length && cod[comun] === r.prefijo[comun]) comun++;
  p += comun;
  if (cod.length === r.largoTotal) p += 3;
  if (!r.prefijo) {
    if (/^[0-9A-F]{4}/.test(cod)) p += 4;
    if (cod.length === 12) p += 3;
  }
  return p;
}

function mejorRegla(cod, reglas) {
  return [...reglas].sort((a, b) => puntaje(cod, b) - puntaje(cod, a) || b.prefijo.length - a.prefijo.length)[0];
}

function formatoRegla(r) {
  const n = r.largoTotal - r.prefijo.length;
  const desc = DESC[r.caracteres] || '';
  return r.prefijo ? `${r.prefijo} + ${n} caracteres ${desc}` : `${r.largoTotal} caracteres ${desc}`;
}

function mensajeRegla(r) {
  return `${r.nombre}: debe ser ${formatoRegla(r)}. Ej.: ${r.ejemplo}`;
}

// Valida un código contra las reglas. reglas = lista completa (activas e inactivas).
function validarCodigoOnu(entrada, reglas, { productoId = null } = {}) {
  let cod = normalizarCodigoOnu(entrada);
  if (!cod) return { valido: false, normalizado: '', error: 'Escribe el código de la ONU (ej. OPTI577A015F).' };

  const { alcance, activas, vinculadas } = reglasDeAlcance(reglas, productoId);
  if (activas.length === 0) return { valido: true, normalizado: cod, regla: null, convertido: false };

  let convertido = false;
  const conv = convertir16Hex(cod, alcance);
  if (conv) { cod = conv; convertido = true; }

  const ordenadas = [...alcance].sort((a, b) => b.prefijo.length - a.prefijo.length);
  const ok = ordenadas.find(r => cumpleRegla(cod, r));
  if (ok) return { valido: true, normalizado: cod, regla: { id: ok.id, nombre: ok.nombre, prefijo: ok.prefijo }, convertido };

  const raro = cod.match(/[^A-Z0-9]/);
  if (raro) return { valido: false, normalizado: cod, error: `Solo letras y números; sobra "${raro[0]}".` };

  const cercana = mejorRegla(cod, alcance);
  const marcaCercana = { nombre: cercana.nombre, prefijo: cercana.prefijo, ejemplo: cercana.ejemplo };
  const resto = cod.slice(cercana.prefijo.length);
  let detalle;
  if (!cod.startsWith(cercana.prefijo)) detalle = `empieza con "${cod.slice(0, Math.max(cercana.prefijo.length, 1))}" y no con "${cercana.prefijo}"`;
  else if (cod.length !== cercana.largoTotal) detalle = `tiene ${cod.length} caracteres y deben ser ${cercana.largoTotal}`;
  else detalle = `tiene caracteres no válidos${cercana.prefijo ? ` después de ${cercana.prefijo}` : ''}: ${[...new Set([...resto].filter(c => !(CHARSET[cercana.caracteres] || CHARSET.ALFANUM).test(c)))].join(' ')}`;

  let error = `${mensajeRegla(cercana)}. Este código ${detalle}.`;

  // El código sirve para otra regla activa, pero no para las de este modelo
  if (vinculadas) {
    const otra = activas.find(r => !alcance.includes(r) && cumpleRegla(cod, r));
    if (otra) {
      const prefs = [...new Set(alcance.map(r => r.prefijo || r.nombre))].join(' / ');
      error += ` Ojo: este modelo usa ${prefs}…, y el código escrito parece de ${otra.nombre}.`;
    }
  } else if (/^[A-Z]{4}[0-9A-F]{8}$/.test(cod) && !activas.some(r => r.prefijo === cod.slice(0, 4))) {
    error = `La marca "${cod.slice(0, 4)}" no está registrada. Permitidas: ${[...new Set(activas.map(r => r.prefijo).filter(Boolean))].join(', ')}. Si es una marca nueva, pide a un SUPERADMIN que la agregue en Reglas de códigos ONU.`;
  }

  // O → 0, I/L → 1 en la parte que debe ser hex
  let sugerencia = null;
  if (cod.startsWith(cercana.prefijo) && cod.length === cercana.largoTotal && cercana.caracteres === 'HEX') {
    const arreglado = cercana.prefijo + resto.replace(/O/g, '0').replace(/[IL]/g, '1');
    if (arreglado !== cod && cumpleRegla(arreglado, cercana)) {
      sugerencia = arreglado;
      error += ` ¿Quisiste decir ${arreglado}? La letra O se confunde con el cero.`;
    }
  }
  return { valido: false, normalizado: cod, error, sugerencia, marcaCercana };
}

// Formas con las que puede estar guardado un código (para buscar sin reescribir lo guardado)
function candidatosBusqueda(entrada, reglas = []) {
  const crudo = String(entrada ?? '').trim().toUpperCase();
  const norm = normalizarCodigoOnu(entrada);
  const set = new Set([crudo, norm]);
  const conv = convertir16Hex(norm, (reglas || []).filter(r => r.activo !== false));
  if (conv) set.add(conv);
  const base = conv || norm;
  const h = codigoA16Hex(base);
  if (h) set.add(h);
  set.delete('');
  return [...set];
}

function mismoCodigoOnu(a, b, reglas = REGLAS_SEMILLA) {
  const ca = candidatosBusqueda(a, reglas);
  const cb = new Set(candidatosBusqueda(b, reglas));
  return ca.some(x => cb.has(x));
}

// Para crear o editar una regla. Devuelve el mensaje de error o null.
function validarRegla(r) {
  const nombre = String(r?.nombre ?? '').trim();
  const prefijo = String(r?.prefijo ?? '');
  const largo = Number(r?.largoTotal);
  if (nombre.length < 2 || nombre.length > 60) return 'El nombre debe tener entre 2 y 60 caracteres.';
  if (!/^[A-Z0-9]{0,8}$/.test(prefijo)) return 'El prefijo solo admite letras mayúsculas y números (máximo 8).';
  if (!Number.isInteger(largo) || largo < 4 || largo > 32) return 'El largo total debe estar entre 4 y 32.';
  if (prefijo.length >= largo) return 'El largo total debe ser mayor que el prefijo.';
  if (!CHARSET[r?.caracteres]) return 'Los caracteres deben ser HEX, ALFANUM o DIGITOS.';
  const ejemplo = normalizarCodigoOnu(r?.ejemplo);
  if (!ejemplo) return 'Escribe un ejemplo.';
  if (!cumpleRegla(ejemplo, { prefijo, largoTotal: largo, caracteres: r.caracteres })) return 'El ejemplo no cumple la propia regla.';
  if (r.convertirHex16 && prefijo.length !== 4) return 'Convertir desde 16 hex solo aplica a prefijos de 4 letras.';
  return null;
}

module.exports = { REGLAS_SEMILLA, normalizarCodigoOnu, cumpleRegla, codigoA16Hex, convertir16Hex, reglasDeAlcance, formatoRegla, mensajeRegla, validarCodigoOnu, candidatosBusqueda, mismoCodigoOnu, validarRegla };
