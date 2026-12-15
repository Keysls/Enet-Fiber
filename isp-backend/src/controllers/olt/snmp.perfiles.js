// src/controllers/olt/snmp.perfiles.js
// Perfiles SNMP por familia de OLT ZTE (solo lectura) y conversiones puras.

const { esC600Plus } = require('./zte.commands');

const OID_ESTANDAR = {
  sysDescr:     '1.3.6.1.2.1.1.1.0',
  sysName:      '1.3.6.1.2.1.1.5.0',
  ifName:       '1.3.6.1.2.1.31.1.1.1.1',
  ifOperStatus: '1.3.6.1.2.1.2.2.1.8',
};

// Estados de fase de la ONU (ZXAN). Confirmados con la CLI: 1, 3, 4, 6.
// Sin confirmar: 0 (logging), 2 (syncMib), 5 (authFailed).
const ESTADOS_ZXAN = {
  0: { estado: 'logging',    grupo: 'sincronizando', confirmado: false },
  1: { estado: 'LOS',        grupo: 'los',           confirmado: true  },
  2: { estado: 'syncMib',    grupo: 'sincronizando', confirmado: false },
  3: { estado: 'working',    grupo: 'working',       confirmado: true  },
  4: { estado: 'DyingGasp',  grupo: 'dyingGasp',     confirmado: true  },
  5: { estado: 'authFailed', grupo: 'otros',         confirmado: false },
  6: { estado: 'OffLine',    grupo: 'offline',       confirmado: true  },
};

// Estados de fase de la ONU (TITAN). Confirmados con la CLI: 4 working, 5 DyingGasp.
// Sin confirmar: 1, 2, 3, 6, 7.
const ESTADOS_TITAN = {
  1: { estado: 'logging',    grupo: 'sincronizando', confirmado: false },
  2: { estado: 'LOS',        grupo: 'los',           confirmado: false },
  3: { estado: 'syncMib',    grupo: 'sincronizando', confirmado: false },
  4: { estado: 'working',    grupo: 'working',       confirmado: true  },
  5: { estado: 'DyingGasp',  grupo: 'dyingGasp',     confirmado: true  },
  6: { estado: 'authFailed', grupo: 'otros',         confirmado: false },
  7: { estado: 'OffLine',    grupo: 'offline',       confirmado: false },
};

// Rx OLT (dBm*1000, -80000 = sin dato) indexado <ifIndex>.<onuId>. Hallado y confirmado con la CLI (ONU 1 = -25554, ONU 4 = -27239).
const RXOLT_TITAN = '1.3.6.1.4.1.3902.1082.500.1.2.4.2.1.2';

const PERFILES = {
  ZXAN: {
    familia: 'ZXAN',
    validado: true,
    sufijoPotencia: '.1', // las potencias se indexan <ponIdx>.<onuId>.1
    potenciasRapidas: false, // ~55 s por tabla: se leen en segundo plano
    // GETBULK: 25, 50 y 100 dieron las mismas filas (probado en Naranjillo). Las tablas por ONU ya son rápidas
    // (<0,5 s); se queda en 50 por prudencia con paquetes UDP grandes por internet.
    maxRepeticiones: 50,
    oids: {
      nombre:      '1.3.6.1.4.1.3902.1012.3.28.1.1.2',
      descripcion: '1.3.6.1.4.1.3902.1012.3.28.1.1.3',
      tipo:        '1.3.6.1.4.1.3902.1012.3.28.1.1.1',
      serie:       '1.3.6.1.4.1.3902.1012.3.28.1.1.5',
      fase:        '1.3.6.1.4.1.3902.1012.3.28.2.1.4',
      rxOnu:       '1.3.6.1.4.1.3902.1012.3.50.12.1.1.10', // + .<ponIdx>.<onuId>.1
      txOnu:       '1.3.6.1.4.1.3902.1012.3.50.12.1.1.14', // + .<ponIdx>.<onuId>.1
      rxOlt:       '1.3.6.1.4.1.3902.1015.1010.11.2.1.2',  // + .<ponIdx>.<onuId>
    },
    estados: ESTADOS_ZXAN,
  },
  // Familia C600/C620 (rama 1082). Validada contra la CLI en la TITAN de Nueva Cajamarca (puerto 1/3/1).
  TITAN: {
    familia: 'TITAN',
    validado: true,
    sufijoPotencia: '.1', // las potencias se indexan <ifIndex>.<onuId>.1
    potenciasRapidas: true,
    // GETBULK: 25, 50 y 100 dieron las mismas filas en Nueva Cajamarca (1222 ONUs); con 100 cada tabla tarda ~40 % menos.
    maxRepeticiones: 100,
    oids: {
      nombre:      '1.3.6.1.4.1.3902.1082.500.10.2.3.3.1.2',
      descripcion: '1.3.6.1.4.1.3902.1082.500.10.2.3.3.1.3',
      tipo:        '1.3.6.1.4.1.3902.1082.500.10.2.3.3.1.1',
      serie:       '1.3.6.1.4.1.3902.1082.500.10.2.3.3.1.6',
      fase:        '1.3.6.1.4.1.3902.1082.500.10.2.3.8.1.4',
      rxOnu:       '1.3.6.1.4.1.3902.1082.500.20.2.2.2.1.10', // + .<ifIndex>.<onuId>.1
      txOnu:       '1.3.6.1.4.1.3902.1082.500.20.2.2.2.1.14', // + .<ifIndex>.<onuId>.1
      rxOlt:       RXOLT_TITAN,
    },
    estados: ESTADOS_TITAN,
  },
};

const familiaDeModelo = (nombreModelo) => {
  const n = String(nombreModelo || '').toUpperCase();
  if (esC600Plus(n)) return 'TITAN';
  if (['C300', 'C320'].includes(n)) return 'ZXAN';
  return null;
};

// ponIdx ZXAN: slot en el byte 2, puerto en el byte 1 (rack/shelf = 1).
const decodificarPonIdx = (ponIdx) => {
  const v = Number(ponIdx);
  return { rack: 1, slot: (v >> 16) & 0xFF, puerto: (v >> 8) & 0xFF };
};

// ifIndex TITAN: 0x11 SS PP.. → slot en el byte 2, puerto en el byte 1 (ej. 285278977 = 0x11010301 → 1/3/1).
const decodificarIfIndexTitan = (idx) => {
  const v = Number(idx);
  return { rack: 1, slot: (v >> 8) & 0xFF, puerto: v & 0xFF };
};

// Decodifica el índice de puerto según la familia del perfil.
const decodificarIdx = (perfil, idx) =>
  (perfil.familia === 'TITAN' ? decodificarIfIndexTitan(idx) : decodificarPonIdx(idx));

// Operación inversa: índice SNMP del puerto a partir de slot/puerto.
const ponIdxDe = (perfil, slot, puerto) =>
  (perfil.familia === 'TITAN' ? 0x11010000 + (slot << 8) + puerto : 0x10000000 + (slot << 16) + (puerto << 8));

// OID de una tabla acotada a un solo puerto: <OID base>.<índice del puerto>
const oidDePuerto = (perfil, tabla, slot, puerto) => `${perfil.oids[tabla]}.${ponIdxDe(perfil, slot, puerto)}`;

// Grupo (working, los, ...) a partir del nombre del estado guardado (onu_estado_actual.estado).
const grupoDeEstado = (perfil, nombreEstado) => {
  for (const e of Object.values(perfil.estados)) if (e.estado === nombreEstado) return e.grupo;
  return 'otros';
};

// Nombre del puerto cuando no hay ifName.
const nombrePuerto = (perfil, slot, puerto) =>
  (perfil.familia === 'TITAN' ? `gpon_olt-1/${slot}/${puerto}` : `gpon_1/${slot}/${puerto}`);

// SN: 8 bytes → 4 ASCII + 4 en hex MAYÚSCULAS. Siempre por bytes.
const decodificarSerie = (valor) => {
  if (valor == null) return null;
  const buf = Buffer.isBuffer(valor) ? valor : Buffer.from(String(valor), 'latin1');
  if (buf.length !== 8) {
    const txt = buf.toString('latin1').replace(/[^\x20-\x7E]/g, '').trim();
    return txt ? txt.toUpperCase() : null;
  }
  const vendor = buf.subarray(0, 4).toString('latin1').replace(/[^\x20-\x7E]/g, '?');
  return vendor + buf.subarray(4).toString('hex').toUpperCase();
};

// Formas equivalentes de una serie: 4 ASCII + 8 hex <-> 16 hex.
const variantesSerie = (serie) => {
  const s = String(serie || '').toUpperCase();
  const out = new Set();
  if (!s) return [];
  out.add(s);
  if (/^[A-Z]{4}[0-9A-F]{8}$/.test(s)) {
    out.add(Buffer.from(s.slice(0, 4), 'latin1').toString('hex').toUpperCase() + s.slice(4));
  } else if (/^[0-9A-F]{16}$/.test(s)) {
    const ascii = Buffer.from(s.slice(0, 8), 'hex').toString('latin1');
    if (/^[A-Za-z]{4}$/.test(ascii)) out.add(ascii.toUpperCase() + s.slice(8));
  }
  return [...out];
};

const redondear = (n) => Math.round(n * 100) / 100;

const potenciaOnu = (v) => {
  if (v == null || !Number.isFinite(Number(v)) || Number(v) === 65535) return null;
  // La OLT lo guarda como entero con signo de 16 bits: por debajo de -30 dBm el crudo es
  // negativo y llega "envuelto" (ej. 65310 = -226 → -30.45 dBm). 65535 (-1) = sin dato.
  let n = Number(v);
  if (n > 32767) n -= 65536;
  return redondear(n * 0.002 - 30);
};

const potenciaOlt = (v) => {
  if (v == null || !Number.isFinite(Number(v)) || Number(v) <= -70000 || Number(v) === 65535) return null;
  return redondear(Number(v) / 1000);
};

const mapearEstado = (perfil, codigo) => {
  const e = perfil.estados[codigo];
  if (e) return { estado: e.estado, grupo: e.grupo };
  return { estado: 'desconocido', grupo: 'otros' };
};

module.exports = {
  OID_ESTANDAR, PERFILES, ESTADOS_ZXAN, ESTADOS_TITAN,
  familiaDeModelo, decodificarPonIdx, decodificarIfIndexTitan, decodificarIdx, ponIdxDe, oidDePuerto, grupoDeEstado, nombrePuerto, decodificarSerie, variantesSerie,
  potenciaOnu, potenciaOlt, mapearEstado,
};
