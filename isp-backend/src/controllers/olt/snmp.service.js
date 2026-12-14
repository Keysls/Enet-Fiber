// src/controllers/olt/snmp.service.js
// Lectura SNMP (SOLO lectura) de OLTs ZTE. Las acciones siguen por SSH/Telnet.
// La comunidad SNMP nunca se registra en logs ni se devuelve en respuestas.

const snmp   = require('net-snmp');
const prisma = require('../../utils/prisma');
const P      = require('./snmp.perfiles');

const TIMEOUT_SESION_MS = 4000;
const REINTENTOS        = 1;
const MAX_REPETICIONES  = 25;
const CACHE_MS          = 2 * 60 * 1000;
const TIMEOUT_LECTURA   = 90 * 1000;
const MAX_OLTS_PARALELO = 3;
const REINTENTOS_TABLA  = 3;
const TIMEOUT_POTENCIAS = 5 * 60 * 1000;

const crearSesion = (olt) => snmp.createSession(olt.direccionIp, olt.snmpCommunity, {
  port:           olt.puertoSnmp || 161,
  version:        snmp.Version2c,
  timeout:        TIMEOUT_SESION_MS,
  retries:        REINTENTOS,
});

// ── Test de conexión ──────────────────────────────────────────
const probar = (olt) => new Promise((resolve) => {
  const t0 = Date.now();
  let session;
  try { session = crearSesion(olt); }
  catch (e) {
    return resolve({ estado: 'sin_respuesta', sysDescr: null, sysName: null, latenciaMs: 0, mensaje: 'No se pudo abrir la sesión SNMP' });
  }
  session.on('error', () => {});
  session.get([P.OID_ESTANDAR.sysDescr, P.OID_ESTANDAR.sysName], (err, vbs) => {
    const latenciaMs = Date.now() - t0;
    session.close();
    if (err) {
      return resolve({
        estado: 'sin_respuesta', sysDescr: null, sysName: null, latenciaMs,
        mensaje: 'Sin respuesta SNMP. Revisar GESTION-PERMITIDA, NAT UDP o comunidad',
      });
    }
    const limitada = vbs.some(v => v.type === snmp.ObjectType.NoSuchObject
      || v.type === snmp.ObjectType.NoSuchInstance || v.type === snmp.ObjectType.EndOfMibView);
    const txt = (v) => (v && !snmp.isVarbindError(v) && v.value != null) ? v.value.toString() : null;
    if (limitada) {
      return resolve({
        estado: 'vista_limitada', sysDescr: txt(vbs[0]), sysName: txt(vbs[1]), latenciaMs,
        mensaje: 'Responde, pero la comunidad tiene una vista limitada',
      });
    }
    resolve({ estado: 'ok', sysDescr: txt(vbs[0]), sysName: txt(vbs[1]), latenciaMs, mensaje: 'SNMP responde correctamente' });
  });
});

// ── Lectura de tablas ─────────────────────────────────────────
const leerTabla = (session, oid) => new Promise((resolve, reject) => {
  const out = [];
  session.subtree(oid, MAX_REPETICIONES,
    (vbs) => { for (const vb of vbs) if (!snmp.isVarbindError(vb)) out.push(vb); },
    (err) => (err ? reject(err) : resolve(out)));
});

// Varbinds → Map(sufijo del OID → valor)
const aMapa = (prefijo, varbinds) => {
  const m = new Map();
  const corte = prefijo.length + 1;
  for (const vb of varbinds) m.set(vb.oid.slice(corte), vb.value);
  return m;
};

const texto = (v) => (v == null ? '' : Buffer.isBuffer(v) ? v.toString('latin1') : String(v)).replace(/\0+$/g, '').trim();

// ── Armado del árbol (puro, testeable) ────────────────────────
// tablas: { nombre, descripcion, tipo, serie, fase, rxOnu, txOnu, rxOlt } → Map('<ponIdx>.<onuId>' [+ '.1'] → valor)
// ifNames: Map(ifIndex → nombre), ifOper: Map(ifIndex → 1|2|...)
const armarArbol = (perfil, tablas, ifNames, ifOper) => {
  const puertos = new Map(); // 'slot/puerto' → { slot, puerto, nombre, estado, onus: [] }
  const clave = (slot, p) => `${slot}/${p}`;
  const sufPot = perfil.sufijoPotencia || '.1';

  for (const [idx, nombre] of ifNames) {
    const m = /^gpon[_-](?:olt[_-])?\d+\/(\d+)\/(\d+)$/i.exec(texto(nombre));
    if (!m) continue;
    const slot = Number(m[1]), p = Number(m[2]);
    puertos.set(clave(slot, p), {
      slot, puerto: p, nombre: texto(nombre),
      estado: Number(ifOper.get(idx)) === 1 ? 'up' : 'down', onus: [], ponIdx: P.ponIdxDe(perfil, slot, p),
    });
  }

  for (const [suf, faseRaw] of tablas.fase) {
    const [ponIdx, onuIdStr] = suf.split('.');
    const onuId = Number(onuIdStr);
    const { slot, puerto } = P.decodificarIdx(perfil, ponIdx);
    const k = clave(slot, puerto);
    if (!puertos.has(k)) {
      puertos.set(k, { slot, puerto, nombre: P.nombrePuerto(perfil, slot, puerto), estado: 'up', onus: [], ponIdx: Number(ponIdx) });
    }
    const sufijo = `${ponIdx}.${onuIdStr}`;
    const nombreRaw = texto(tablas.nombre.get(sufijo));
    const codigo = Number(faseRaw);
    const { estado, grupo } = P.mapearEstado(perfil, codigo);
    puertos.get(k).onus.push({
      onuId,
      nombre:      nombreRaw && nombreRaw !== String(onuId) ? nombreRaw : null,
      descripcion: texto(tablas.descripcion.get(sufijo)) || null,
      tipo:        texto(tablas.tipo.get(sufijo)) || null,
      serie:       P.decodificarSerie(tablas.serie.get(sufijo)),
      estado,
      estadoCodigo: codigo,
      grupo,
      rxOnu:       P.potenciaOnu(tablas.rxOnu?.get(`${sufijo}${sufPot}`)),
      txOnu:       P.potenciaOnu(tablas.txOnu?.get(`${sufijo}${sufPot}`)),
      rxOlt:       P.potenciaOlt(tablas.rxOlt?.get(sufijo)),
      cliente:     null,
    });
  }

  const slots = new Map();
  for (const pt of [...puertos.values()].sort((a, b) => a.slot - b.slot || a.puerto - b.puerto)) {
    pt.onus.sort((a, b) => a.onuId - b.onuId);
    const c = { working: 0, sincronizando: 0, los: 0, dyingGasp: 0, offline: 0, otros: 0, total: pt.onus.length };
    for (const o of pt.onus) c[o.grupo] += 1;
    if (!slots.has(pt.slot)) slots.set(pt.slot, { slot: pt.slot, puertos: [] });
    slots.get(pt.slot).puertos.push({
      puerto: `1/${pt.slot}/${pt.puerto}`, nombre: pt.nombre, estado: pt.estado, contadores: c, onus: pt.onus,
    });
    // Índice SNMP del puerto, solo para leer potencias; no se serializa.
    Object.defineProperty(slots.get(pt.slot).puertos.at(-1), 'ponIdx', { value: pt.ponIdx, enumerable: false });
  }
  return [...slots.values()];
};

// ── Cruce con clientes ────────────────────────────────────────
// series (lista de SN) → Map(SERIE EN MAYÚSCULAS → {abonado, contrato}) vía ConfigOnu → Instalacion → Orden.
// Se consulta en bloques de 5000. Compartido con el listado de caídas del monitoreo.
const clientesPorSerie = async (listaSeries) => {
  const series = new Set();
  for (const s of listaSeries) if (s) P.variantesSerie(s).forEach(v => { series.add(v); series.add(v.toLowerCase()); });
  const mapa = new Map();
  if (!series.size) return mapa;
  const lista = [...series];
  for (let i = 0; i < lista.length; i += 5000) {
    const filas = await prisma.configOnu.findMany({
      where:  { serialNumber: { in: lista.slice(i, i + 5000) } },
      select: { serialNumber: true, instalacion: { select: { orden: { select: { abonado: true, contrato: true } } } } },
    });
    for (const f of filas) {
      const o = f.instalacion?.orden;
      if (!o) continue;
      for (const v of P.variantesSerie(f.serialNumber)) mapa.set(v, { abonado: o.abonado, contrato: o.contrato || null });
    }
  }
  return mapa;
};

const cruzarClientes = async (slots) => {
  const todas = slots.flatMap(s => s.puertos.flatMap(p => p.onus));
  const mapa = await clientesPorSerie(todas.map(o => o.serie));
  for (const o of todas) o.cliente = o.serie ? (mapa.get(o.serie) || null) : null;
};

// ── Cola global y caché ───────────────────────────────────────
const cache     = new Map(); // oltId → { en, datos }
const enCurso   = new Map(); // oltId → Promise
let activas = 0;
const espera = [];

const conCupo = (fn) => new Promise((resolve, reject) => {
  const correr = () => {
    activas += 1;
    Promise.resolve().then(fn).then(resolve, reject).finally(() => {
      activas -= 1;
      const sig = espera.shift();
      if (sig) sig();
    });
  };
  if (activas < MAX_OLTS_PARALELO) correr(); else espera.push(correr);
});

const errorSnmp = (mensaje, codigo, status) => Object.assign(new Error(mensaje), { codigo, status });


// ── Potencias ópticas ONU (Rx/Tx) en segundo plano, por puerto ──
// Solo ONUs en 'working' (el resto no tiene potencia útil). Se rellenan en el objeto cacheado.
const leerPotenciasPuerto = async (session, perfil, pt) => {
  const o = perfil.oids;
  const rx = aMapa(o.rxOnu, await leerTabla(session, `${o.rxOnu}.${pt.ponIdx}`));
  for (const on of pt.onus) if (on.grupo === 'working') on.rxOnu = P.potenciaOnu(rx.get(`${pt.ponIdx}.${on.onuId}${perfil.sufijoPotencia}`));
};
const leerTxPuerto = async (session, perfil, pt) => {
  const o = perfil.oids;
  const tx = aMapa(o.txOnu, await leerTabla(session, `${o.txOnu}.${pt.ponIdx}`));
  for (const on of pt.onus) if (on.grupo === 'working') on.txOnu = P.potenciaOnu(tx.get(`${pt.ponIdx}.${on.onuId}${perfil.sufijoPotencia}`));
};

const lanzarPotencias = (olt, perfil, datos) => {
  datos.potenciasOnu = 'pendiente';
  const puertos = datos.slots.flatMap(s => s.puertos).filter(p => p.onus.some(o => o.grupo === 'working'));
  const vigente = () => cache.get(olt.id)?.datos === datos;
  conCupo(async () => {
    const session = crearSesion(olt);
    session.on('error', () => {});
    const limite = Date.now() + TIMEOUT_POTENCIAS;
    let fallos = 0;
    try {
      // Primero Rx de todos los puertos (lo más importante), luego Tx.
      for (const leer of [leerPotenciasPuerto, leerTxPuerto]) {
        for (const pt of puertos) {
          if (!vigente() || Date.now() > limite) { datos.potenciasOnu = 'parcial'; return; }
          try { await leer(session, perfil, pt); } catch { fallos += 1; }
        }
      }
      datos.potenciasOnu = fallos ? 'parcial' : 'completa';
      const c = cache.get(olt.id);
      if (c && c.datos === datos) c.en = Date.now();
    } finally {
      try { session.close(); } catch { /* ya cerrada */ }
    }
  }).catch(() => { datos.potenciasOnu = 'parcial'; });
};

const leerDeOlt = async (olt, familia, perfil, { soloEstados = false } = {}) => {
  const session = crearSesion(olt);
  session.on('error', () => {});
  let temporizador;
  const timeout = new Promise((_, rej) => {
    temporizador = setTimeout(() => rej(errorSnmp('La OLT tardó demasiado en responder por SNMP', 'timeout', 504)), TIMEOUT_LECTURA);
  });
  try {
    const o = perfil.oids;
    // ZXAN: Rx/Tx ONU NO van aquí: el agente tarda ~0,2 s por ONU en esas tablas (≈55 s por tabla); se leen aparte, por puerto.
    // TITAN: esas tablas son rápidas (~3 s), se leen junto con el resto.
    // soloEstados (monitoreo): nombre, serie y fase; nunca potencias ni tablas pesadas.
    const nombres = soloEstados ? ['nombre', 'serie', 'fase'] : ['nombre', 'descripcion', 'tipo', 'serie', 'fase', 'rxOlt'];
    if (!soloEstados && perfil.potenciasRapidas) nombres.push('rxOnu', 'txOnu');
    // Las tablas se leen EN SECUENCIA: el agente SNMP de la OLT trunca o devuelve vacío
    // cuando recibe varios walks en paralelo sobre la misma sesión.
    const lectura = (async () => {
      const crudo = {};
      for (const n of nombres) crudo[n] = await leerTabla(session, o[n]);
      crudo.ifName = await leerTabla(session, P.OID_ESTANDAR.ifName);
      crudo.ifOper = await leerTabla(session, P.OID_ESTANDAR.ifOperStatus);
      // La tabla de nombres tiene una fila por ONU. El agente de la OLT a veces corta un walk
      // (o responde vacío tras una pérdida de paquete): si una tabla por ONU trae menos filas, se reintenta.
      const esperadas = crudo.nombre.length;
      for (const n of ['serie', 'fase', 'rxOlt'].filter(x => nombres.includes(x))) {
        for (let intento = 0; crudo[n].length < esperadas && intento < REINTENTOS_TABLA; intento++) {
          await new Promise(r => setTimeout(r, 1500));
          const otra = await leerTabla(session, o[n]);
          if (otra.length > crudo[n].length) crudo[n] = otra;
        }
      }
      return crudo;
    })();
    const crudo = await Promise.race([lectura, timeout]);
    const tablas = {};
    nombres.forEach((n) => { tablas[n] = aMapa(o[n], crudo[n]); });
    for (const n of ['descripcion', 'tipo', 'rxOlt']) if (!tablas[n]) tablas[n] = new Map();
    const ifNames = aMapa(P.OID_ESTANDAR.ifName, crudo.ifName);
    const ifOper  = aMapa(P.OID_ESTANDAR.ifOperStatus, crudo.ifOper);
    return armarArbol(perfil, tablas, ifNames, ifOper);
  } catch (e) {
    if (e.codigo) throw e;
    throw errorSnmp('Sin respuesta SNMP de la OLT. Revisar GESTION-PERMITIDA, NAT UDP o comunidad', 'sin_respuesta', 504);
  } finally {
    clearTimeout(temporizador);
    try { session.close(); } catch { /* sesión ya cerrada */ }
  }
};

const leerArbol = async (olt, { refrescar = false } = {}) => {
  const familia = P.familiaDeModelo(olt.modelo?.nombre);
  if (!familia) throw errorSnmp('Modelo de OLT sin perfil SNMP', 'sin_perfil', 501);
  const perfil = P.PERFILES[familia];
  if (!perfil.validado) throw errorSnmp('Perfil SNMP de TITAN aún no validado', 'perfil_no_validado', 501);

  const hit = cache.get(olt.id);
  // Mientras las potencias se siguen leyendo, la caché no expira (evita reiniciar la lectura lenta).
  if (!refrescar && hit && (Date.now() - hit.en < CACHE_MS || hit.datos.potenciasOnu === 'pendiente')) return hit.datos;
  if (enCurso.has(olt.id)) return enCurso.get(olt.id);

  const p = conCupo(async () => {
    const slots = await leerDeOlt(olt, familia, perfil);
    await cruzarClientes(slots);
    const datos = {
      olt: { id: olt.id, nombre: olt.nombre, modelo: olt.modelo?.nombre || null, familia },
      leidoEn: new Date().toISOString(),
      slots,
    };
    // Conserva las potencias de la lectura anterior hasta que lleguen las nuevas.
    const previas = new Map();
    for (const pt of hit?.datos.slots.flatMap(s => s.puertos) || [])
      for (const on of pt.onus) previas.set(`${pt.puerto}/${on.onuId}/${on.serie}`, on);
    for (const pt of slots.flatMap(s => s.puertos))
      for (const on of pt.onus) {
        const v = previas.get(`${pt.puerto}/${on.onuId}/${on.serie}`);
        if (!perfil.potenciasRapidas && v && on.grupo === 'working') { on.rxOnu = v.rxOnu; on.txOnu = v.txOnu; }
      }
    cache.set(olt.id, { en: Date.now(), datos });
    if (perfil.potenciasRapidas) datos.potenciasOnu = 'completa';
    else lanzarPotencias(olt, perfil, datos);
    return datos;
  }).finally(() => enCurso.delete(olt.id));
  enCurso.set(olt.id, p);
  return p;
};

// ── Lectura liviana de estados (monitoreo) ─────────────────────
// Solo nombre, SN, fase e ifOperStatus. Nunca potencias. Misma cola global (máx. 3 OLT en paralelo)
// y una sola lectura por OLT a la vez (también frente a leerArbol).
const enCursoEstados = new Map(); // oltId → Promise

const leerEstados = (olt) => {
  if (enCursoEstados.has(olt.id)) return enCursoEstados.get(olt.id);
  const familia = P.familiaDeModelo(olt.modelo?.nombre);
  if (!familia) return Promise.reject(errorSnmp('Modelo de OLT sin perfil SNMP', 'sin_perfil', 501));
  const perfil = P.PERFILES[familia];
  if (!perfil.validado) return Promise.reject(errorSnmp('Perfil SNMP aún no validado', 'perfil_no_validado', 501));

  const p = conCupo(async () => {
    // Si hay un árbol completo leyéndose de esta OLT, se espera para no cargarla con dos lecturas a la vez.
    if (enCurso.has(olt.id)) await enCurso.get(olt.id).catch(() => {});
    const t0 = Date.now();
    const slots = await leerDeOlt(olt, familia, perfil, { soloEstados: true });
    const onus = [];
    const puertos = [];
    for (const s of slots) for (const pt of s.puertos) {
      puertos.push({ puerto: pt.puerto, slot: s.slot, nombre: pt.nombre, estado: pt.estado });
      for (const o of pt.onus) onus.push({ puerto: pt.puerto, slot: s.slot, onuId: o.onuId, serie: o.serie, nombre: o.nombre, estado: o.estado });
    }
    return { oltId: olt.id, leidoEn: new Date().toISOString(), duracionMs: Date.now() - t0, onus, puertos };
  }).finally(() => enCursoEstados.delete(olt.id));
  enCursoEstados.set(olt.id, p);
  return p;
};

const detalleOnu = async (olt, slot, puerto, onuId, opts) => {
  const arbol = await leerArbol(olt, opts);
  const pt = arbol.slots.find(s => s.slot === Number(slot))?.puertos.find(p => p.puerto === `1/${Number(slot)}/${Number(puerto)}`);
  const onu = pt?.onus.find(o => o.onuId === Number(onuId));
  if (!onu) return null;
  return { olt: arbol.olt, leidoEn: arbol.leidoEn, puerto: pt.puerto, puertoNombre: pt.nombre, puertoEstado: pt.estado, onu };
};

module.exports = { crearSesion, probar, leerArbol, leerEstados, detalleOnu, armarArbol, aMapa, clientesPorSerie };
