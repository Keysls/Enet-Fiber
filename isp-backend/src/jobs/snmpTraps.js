// Receptor de traps SNMP de las OLT (ZTE). El trap es solo la SEÑAL de que algo cambió: no se interpreta
// su contenido (formato ZTE aún desconocido); se guarda crudo en olt_traps para analizarlo después y se
// dispara una lectura liviana de estados de las OLT asociadas, con debounce.
//
// Variables de entorno:
//   SNMP_TRAPS=1|0        fuerza encendido/apagado (por defecto: encendido solo en producción y si config trapsActivos)
//   SNMP_TRAP_PORT=162    puerto UDP donde escucha (en local, p. ej. 1162)
//
// Si el puerto no se puede abrir, se registra el error y el backend sigue funcionando.
const snmp = require('net-snmp');
const prisma = require('../utils/prisma');
const OC = require('../controllers/olt/olt.compartidas');

const OID_TRAP = '1.3.6.1.6.3.1.1.4.1.0';       // snmpTrapOID.0
const OID_SYSNAME = '1.3.6.1.2.1.1.5';
const DEBOUNCE_MS = 20 * 1000;                   // espera desde el primer trap para agrupar los que lleguen
const MAX_TRAPS_POR_MIN_IP = 120;                // anti-abuso: más allá no se guardan
const MAX_DISPAROS_POR_MIN_IP = 1;               // anti-abuso: lecturas disparadas por IP

const habilitado = (env = process.env) => {
  const v = String(env.SNMP_TRAPS ?? '').trim();
  if (v === '0' || v.toLowerCase() === 'off') return false;
  if (v === '1' || v.toLowerCase() === 'on') return true;
  return env.NODE_ENV === 'production'; // y config.trapsActivos (se revisa al iniciar)
};

const limpiarIp = (ip) => String(ip || '').replace(/^::ffff:/, '');

// Varbinds a JSON: Buffers en hex (y texto si es imprimible), BigInt como cadena
const serializarVarbinds = (vbs) => (vbs || []).map((vb) => {
  const o = { oid: vb.oid, tipo: snmp.ObjectType?.[vb.type] || String(vb.type) };
  const v = vb.value;
  if (Buffer.isBuffer(v)) {
    o.valor = v.toString('hex');
    o.hex = true;
    const txt = v.toString('latin1');
    if (v.length && /^[\x20-\x7E]+$/.test(txt)) o.texto = txt;
  } else if (typeof v === 'bigint') o.valor = v.toString();
  else o.valor = v ?? null;
  return o;
});

const oidDelTrap = (pdu, varbinds) => {
  const vb = varbinds.find(v => v.oid === OID_TRAP);
  if (vb) return String(vb.valor);
  if (pdu.enterprise) return `${pdu.enterprise}.0.${pdu.specificTrap ?? 0}`; // trap v1
  return null;
};

// ── Asociación con OLT (puro, testeable) ──────────────────────
// olts: [{id, nombre, direccionIp, snmpCommunity}]. Por IP (varias OLT pueden compartir IP pública por NAT).
// Se afina con sysName / nombre en los varbinds, y se prefieren las de comunidad coincidente.
const asociarOlts = (olts, ip, varbinds, community) => {
  let c = olts.filter(o => o.direccionIp === ip);
  if (c.length > 1) {
    const textos = varbinds.flatMap(v => [v.texto, typeof v.valor === 'string' && !v.hex ? v.valor : null]).filter(Boolean).map(s => s.toLowerCase());
    const porNombre = c.filter(o => textos.some(t => t === o.nombre.toLowerCase() || t.includes(o.nombre.toLowerCase())));
    if (porNombre.length) c = porNombre;
  }
  if (c.length > 1 && community) {
    const porCom = c.filter(o => o.snmpCommunity === community);
    if (porCom.length) c = porCom;
  }
  return c;
};

// Asociadas → una por OLT física (la canónica del grupo, entre TODAS las de esa IP): una OLT registrada
// en varias sedes dispara una sola lectura.
const canonicasDeAsociadas = (todas, asociadas) => {
  const claves = new Set(asociadas.map(OC.claveFisica));
  return [...claves].map(k => OC.oltCanonica(todas.filter(o => OC.claveFisica(o) === k))).filter(Boolean);
};

// ── Debounce de lecturas ──────────────────────────────────────
const pendientes = new Map();   // oltId → timer
const ventanaIp = new Map();    // ip → { desde, traps, disparos }

const contarIp = (ip, ahora = Date.now()) => {
  let v = ventanaIp.get(ip);
  if (!v || ahora - v.desde > 60_000) { v = { desde: ahora, traps: 0, disparos: 0 }; ventanaIp.set(ip, v); }
  return v;
};

const programarLectura = (oltId, servicio = require('../controllers/olt/monitoreo.service')) => {
  if (pendientes.has(oltId)) return false; // ya hay una lectura esperando: este trap se agrupa
  const t = setTimeout(async () => {
    pendientes.delete(oltId);
    try {
      const olt = await prisma.olt.findUnique({ where: { id: oltId }, include: { modelo: true, sede: { select: { id: true, nombre: true } } } });
      if (!olt || !olt.activo) return;
      await servicio.leerYProcesar(olt, 'trap', { limitar: true }); // como máximo 1 lectura por OLT cada 60 s
    } catch (e) {
      console.error(`[snmp-traps] lectura por trap falló: ${e.message}`);
    }
  }, DEBOUNCE_MS);
  t.unref?.();
  pendientes.set(oltId, t);
  return true;
};

const alRecibir = async (notificacion, servicio = require('../controllers/olt/monitoreo.service')) => {
  const ip = limpiarIp(notificacion.rinfo?.address);
  const pdu = notificacion.pdu || {};
  const v = contarIp(ip);
  v.traps += 1;
  if (v.traps > MAX_TRAPS_POR_MIN_IP) return; // flood: se descarta
  const varbinds = serializarVarbinds(pdu.varbinds);
  const cfg = await servicio.leerConfig();
  const olts = await prisma.olt.findMany({
    where: { activo: true, direccionIp: ip }, select: { id: true, nombre: true, direccionIp: true, snmpCommunity: true, puertoSnmp: true, createdAt: true, activo: true },
  });
  const asociadas = asociarOlts(olts, ip, varbinds, pdu.community);
  const fisicas = canonicasDeAsociadas(olts, asociadas);
  await prisma.oltTrap.create({
    data: { ipOrigen: ip, oidTrap: oidDelTrap(pdu, varbinds), varbinds, oltIds: asociadas.map(o => o.id) },
  });
  if (!cfg.trapsActivos || !asociadas.length) return;
  if (v.disparos >= MAX_DISPAROS_POR_MIN_IP && !fisicas.some(o => pendientes.has(o.id))) {
    // ya se disparó una lectura por esta IP en el último minuto: el respaldo de 20 min cubre el resto
    return;
  }
  let nuevo = false;
  for (const o of fisicas) nuevo = programarLectura(o.id, servicio) || nuevo;
  if (nuevo) v.disparos += 1;
};

let receptor = null;

async function iniciarSnmpTraps() {
  if (!habilitado()) { console.log('[snmp-traps] apagado (SNMP_TRAPS=1 lo enciende; por defecto solo en producción)'); return false; }
  if (receptor) return true;
  const puerto = parseInt(process.env.SNMP_TRAP_PORT, 10) || 162;
  try {
    if (!process.env.SNMP_TRAPS) {
      const cfg = await require('../controllers/olt/monitoreo.service').leerConfig();
      if (!cfg.trapsActivos) { console.log('[snmp-traps] desactivado en la configuración'); return false; }
    }
    receptor = snmp.createReceiver(
      // includeAuthentication: solo para poder comparar la comunidad; no se guarda.
      { port: puerto, transport: 'udp4', disableAuthorization: true, includeAuthentication: true },
      (error, notificacion) => {
        if (error) {
          // También llegan aquí los errores de bind (puerto ocupado o sin permiso): se registra y se sigue.
          console.error(`[snmp-traps] ${error.code || error.name}: ${error.message}`);
          return;
        }
        alRecibir(notificacion).catch(e => console.error('[snmp-traps] error procesando trap:', e.message));
      },
    );
    console.log(`[snmp-traps] escuchando traps en UDP ${puerto}`);
    return true;
  } catch (e) {
    console.error(`[snmp-traps] no se pudo abrir el puerto ${puerto}: ${e.message}`);
    receptor = null;
    return false;
  }
}

function detenerSnmpTraps() {
  for (const t of pendientes.values()) clearTimeout(t);
  pendientes.clear();
  try { receptor?.close(); } catch { /* ya cerrado */ }
  receptor = null;
}

module.exports = { iniciarSnmpTraps, detenerSnmpTraps, habilitado, asociarOlts, canonicasDeAsociadas, serializarVarbinds, alRecibir, programarLectura, OID_TRAP, OID_SYSNAME };
