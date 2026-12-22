// src/controllers/olt/snmp.service.js
// Lectura SNMP (SOLO lectura) de OLTs ZTE. Las acciones siguen por SSH/Telnet.
// La comunidad SNMP nunca se registra en logs ni se devuelve en respuestas.

const snmp   = require('net-snmp');
const prisma = require('../../utils/prisma');
const P      = require('./snmp.perfiles');
const { claveFisica: K } = require('./olt.compartidas'); // clave de caché/bloqueo: IP + puerto SNMP (misma OLT física en varias sedes)

const TIMEOUT_SESION_MS = 4000;
const REINTENTOS        = 1;
const MAX_REPETICIONES  = 25; // por defecto; cada perfil puede fijar el suyo (perfil.maxRepeticiones)
const CACHE_MS          = 2 * 60 * 1000;
const CACHE_PUERTO_MS   = 60 * 1000;
const TIMEOUT_PUERTO    = 90 * 1000;
const REINTENTO_ERROR_MS = 30 * 1000; // tras una lectura fallida no se relanza sola antes de este tiempo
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
const leerTabla = (session, oid, maxRep = MAX_REPETICIONES) => new Promise((resolve, reject) => {
  const out = [];
  session.subtree(oid, maxRep,
    (vbs) => { for (const vb of vbs) if (!snmp.isVarbindError(vb)) out.push(vb); },
    (err) => (err ? reject(err) : resolve(out)));
});

// GET, uno por uno, de las celdas <tabla>.<ponIdx>.<onuId>.1 de las ONUs dadas → Map('<ponIdx>.<onuId>.1' → valor).
// ZXAN: la OLT mide por fila (~0,25 s). Un walk de Rx/Tx lee también las ONUs caídas y se pasa a filas del puerto
// siguiente; el GET solo toca las ONUs que importan (working). OJO: un GET con VARIAS celdas devuelve el mismo
// valor repetido para todas (verificado contra el walk), por eso es un GET por celda y en secuencia.
const leerCeldas = async (session, perfil, tabla, ponIdx, onuIds) => {
  const out = new Map();
  const oid = perfil.oids[tabla];
  for (const id of onuIds) {
    const suf = `${ponIdx}.${id}${perfil.sufijoPotencia}`;
    const vbs = await new Promise((resolve, reject) => session.get([`${oid}.${suf}`], (e, v) => (e ? reject(e) : resolve(v))));
    if (vbs[0] && !snmp.isVarbindError(vbs[0])) out.set(suf, vbs[0].value);
  }
  return out;
};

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

  return agruparSlots(puertos);
};

// puertos: Map('slot/puerto' → { slot, puerto, nombre, estado, onus, ponIdx }) → [{ slot, puertos: [...] }] con contadores
const agruparSlots = (puertos) => {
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

// ── Árbol base desde la BD (puro, testeable) ──────────────────
// filas: onu_estado_actual { puerto: '1/3/1', onuId, serie, nombre, estado, actualizadoEn }. Sin potencias.
const armarArbolBase = (perfil, filas) => {
  const puertos = new Map();
  for (const f of filas) {
    const m = /^1\/(\d+)\/(\d+)$/.exec(String(f.puerto));
    if (!m) continue;
    const slot = Number(m[1]), p = Number(m[2]);
    const k = `${slot}/${p}`;
    if (!puertos.has(k)) puertos.set(k, { slot, puerto: p, nombre: P.nombrePuerto(perfil, slot, p), estado: 'up', onus: [], ponIdx: P.ponIdxDe(perfil, slot, p) });
    puertos.get(k).onus.push({
      onuId: f.onuId, nombre: f.nombre || null, descripcion: null, tipo: null, serie: f.serie || null,
      estado: f.estado, estadoCodigo: null, grupo: P.grupoDeEstado(perfil, f.estado),
      rxOnu: null, txOnu: null, rxOlt: null, cliente: null,
    });
  }
  return agruparSlots(puertos);
};

// ── Puerto suelto (puro, testeable) ───────────────────────────
// tablas: igual que armarArbol pero solo con filas de ese puerto. previo: puerto del árbol ya conocido (nombre/estado) o null.
const armarPuerto = (perfil, slot, puerto, tablas, previo = null) => {
  const ponIdx = P.ponIdxDe(perfil, slot, puerto);
  const ifNames = new Map(), ifOper = new Map();
  if (previo) { ifNames.set(String(ponIdx), previo.nombre); ifOper.set(String(ponIdx), previo.estado === 'up' ? 1 : 2); }
  const slots = armarArbol(perfil, tablas, ifNames, ifOper);
  const pt = slots.flatMap(s => s.puertos)[0];
  if (pt) return pt;
  // Puerto sin ONUs: se arma vacío con lo que se conoce.
  const vacio = { puerto: `1/${slot}/${puerto}`, nombre: previo?.nombre || P.nombrePuerto(perfil, slot, puerto), estado: previo?.estado || 'up',
    contadores: { working: 0, sincronizando: 0, los: 0, dyingGasp: 0, offline: 0, otros: 0, total: 0 }, onus: [] };
  Object.defineProperty(vacio, 'ponIdx', { value: ponIdx, enumerable: false });
  return vacio;
};

// Reemplaza (o agrega) el puerto leído dentro del árbol, en el mismo arreglo. Devuelve slots.
const fusionarPuerto = (slots, nuevo) => {
  const [, sl, pu] = nuevo.puerto.split('/').map(Number);
  let s = slots.find(x => x.slot === sl);
  if (!s) { s = { slot: sl, puertos: [] }; slots.push(s); slots.sort((a, b) => a.slot - b.slot); }
  const i = s.puertos.findIndex(p => p.puerto === nuevo.puerto);
  if (i >= 0) s.puertos[i] = nuevo;
  else { s.puertos.push(nuevo); s.puertos.sort((a, b) => Number(a.puerto.split('/')[2]) - Number(b.puerto.split('/')[2])); }
  return slots;
};

const buscarPuerto = (slots, slot, puerto) => slots.find(s => s.slot === slot)?.puertos.find(p => p.puerto === `1/${slot}/${puerto}`) || null;

// ── Cola global, bloqueo por OLT y caché ──────────────────────
const cache     = new Map(); // oltId → { en, datos }
const enCurso   = new Map(); // oltId → Promise (lectura completa)
const errores   = new Map(); // oltId → { mensaje, codigo, en } de la última lectura completa fallida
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

// Una sola lectura SNMP a la vez por OLT (lectura completa, estados, potencias, puertos): en orden de llegada.
const colasOlt = new Map(); // oltId → cola (Promise)
const conOlt = (oltId, fn) => {
  const previo = colasOlt.get(oltId) || Promise.resolve();
  const p = previo.then(fn);
  const cola = p.catch(() => {});
  colasOlt.set(oltId, cola);
  cola.then(() => { if (colasOlt.get(oltId) === cola) colasOlt.delete(oltId); });
  return p;
};

const errorSnmp = (mensaje, codigo, status) => Object.assign(new Error(mensaje), { codigo, status });

const perfilDe = (olt) => {
  const familia = P.familiaDeModelo(olt.modelo?.nombre);
  if (!familia) throw errorSnmp('Modelo de OLT sin perfil SNMP', 'sin_perfil', 501);
  const perfil = P.PERFILES[familia];
  if (!perfil.validado) throw errorSnmp('Perfil SNMP de TITAN aún no validado', 'perfil_no_validado', 501);
  return { familia, perfil };
};

const maxRepDe = (perfil) => perfil.maxRepeticiones || MAX_REPETICIONES;

// Si una tabla por ONU trae menos filas que la de nombres (el agente corta un walk o responde vacío tras una
// pérdida de paquete), se reintenta. oidDe(n) da el OID a leer (tabla completa o acotada a un puerto).
const reintentarIncompletas = async (session, perfil, crudo, nombres, oidDe) => {
  const esperadas = crudo.nombre.length;
  for (const n of ['serie', 'fase', 'rxOlt'].filter(x => nombres.includes(x))) {
    for (let intento = 0; crudo[n].length < esperadas && intento < REINTENTOS_TABLA; intento++) {
      await new Promise(r => setTimeout(r, 1500));
      const otra = await leerTabla(session, oidDe(n), maxRepDe(perfil));
      if (otra.length > crudo[n].length) crudo[n] = otra;
    }
  }
};

// ── Potencias ópticas ONU (Rx/Tx) en segundo plano, por puerto ──
// Solo ONUs en 'working' (el resto no tiene potencia útil). Se rellenan en el objeto cacheado.
const leerPotenciasPuerto = async (session, perfil, pt) => {
  const working = pt.onus.filter(on => on.grupo === 'working');
  const rx = await leerCeldas(session, perfil, 'rxOnu', pt.ponIdx, working.map(on => on.onuId));
  for (const on of working) on.rxOnu = P.potenciaOnu(rx.get(`${pt.ponIdx}.${on.onuId}${perfil.sufijoPotencia}`));
};
const leerTxPuerto = async (session, perfil, pt) => {
  const working = pt.onus.filter(on => on.grupo === 'working');
  const tx = await leerCeldas(session, perfil, 'txOnu', pt.ponIdx, working.map(on => on.onuId));
  for (const on of working) on.txOnu = P.potenciaOnu(tx.get(`${pt.ponIdx}.${on.onuId}${perfil.sufijoPotencia}`));
};

const potenciasFrescas = (pt) => !!pt.potenciasEn && Date.now() - Date.parse(pt.potenciasEn) < CACHE_MS;

// Lectura de Rx/Tx de TODA la OLT (solo ZXAN). Cada paso toma el bloqueo de la OLT por separado, así una
// lectura de puerto pedida por el usuario se cuela entre paso y paso en vez de esperar minutos.
const lanzarPotencias = (olt, perfil, datos) => {
  datos.potenciasOnu = 'pendiente';
  const puertos = datos.slots.flatMap(s => s.puertos).filter(p => p.onus.some(o => o.grupo === 'working'));
  const vigente = () => cache.get(K(olt))?.datos === datos;
  conCupo(async () => {
    const session = crearSesion(olt);
    session.on('error', () => {});
    const limite = Date.now() + TIMEOUT_POTENCIAS;
    let fallos = 0;
    try {
      // Primero Rx de todos los puertos (lo más importante), luego Tx. Los puertos leídos hace poco se saltan.
      for (const leer of [leerPotenciasPuerto, leerTxPuerto]) {
        for (const pt of puertos) {
          if (!vigente() || Date.now() > limite) { datos.potenciasOnu = 'parcial'; return; }
          if (potenciasFrescas(pt)) continue;
          try { await conOlt(K(olt), () => leer(session, perfil, pt)); } catch { fallos += 1; }
        }
      }
      datos.potenciasOnu = fallos ? 'parcial' : 'completa';
      const c = cache.get(K(olt));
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
    const maxRep = maxRepDe(perfil);
    // ZXAN: Rx/Tx ONU NO van aquí: el agente tarda ~0,2 s por ONU en esas tablas (≈55 s por tabla); se leen aparte, por puerto.
    // TITAN: esas tablas son rápidas (~3 s), se leen junto con el resto.
    // soloEstados (monitoreo): nombre, serie y fase; nunca potencias ni tablas pesadas.
    const nombres = soloEstados ? ['nombre', 'serie', 'fase'] : ['nombre', 'descripcion', 'tipo', 'serie', 'fase', 'rxOlt'];
    if (!soloEstados && perfil.potenciasRapidas) nombres.push('rxOnu', 'txOnu');
    // Las tablas se leen EN SECUENCIA: el agente SNMP de la OLT trunca o devuelve vacío
    // cuando recibe varios walks en paralelo sobre la misma sesión.
    const lectura = (async () => {
      const crudo = {};
      for (const n of nombres) crudo[n] = await leerTabla(session, o[n], maxRep);
      crudo.ifName = await leerTabla(session, P.OID_ESTANDAR.ifName, maxRep);
      crudo.ifOper = await leerTabla(session, P.OID_ESTANDAR.ifOperStatus, maxRep);
      await reintentarIncompletas(session, perfil, crudo, nombres, (n) => o[n]);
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

// Lectura completa de la OLT (sin duplicar: si ya hay una en curso, se devuelve esa).
const lanzarLectura = (olt, familia, perfil) => {
  if (enCurso.has(K(olt))) return enCurso.get(K(olt));
  const p = conCupo(async () => {
    const slots = await conOlt(K(olt), () => leerDeOlt(olt, familia, perfil));
    await cruzarClientes(slots);
    const hit = cache.get(K(olt));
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
    cache.set(K(olt), { en: Date.now(), datos });
    errores.delete(K(olt));
    if (perfil.potenciasRapidas) datos.potenciasOnu = 'completa';
    // ZXAN: Rx/Tx de toda la OLT solo bajo demanda (pedirPotencias). Si ya se estaban leyendo, se reanuda.
    else if (hit?.datos.potenciasOnu === 'pendiente') lanzarPotencias(olt, perfil, datos);
    else datos.potenciasOnu = 'no_leidas';
    return datos;
  }).catch((e) => {
    errores.set(K(olt), { mensaje: e.message, codigo: e.codigo || 'sin_respuesta', en: Date.now() });
    throw e;
  }).finally(() => enCurso.delete(K(olt)));
  enCurso.set(K(olt), p);
  return p;
};

// Lectura completa esperando el resultado (uso interno: detalle de ONU).
const leerArbol = async (olt, { refrescar = false } = {}) => {
  const { familia, perfil } = perfilDe(olt);
  const hit = cache.get(K(olt));
  // Mientras las potencias se siguen leyendo, la caché no expira (evita reiniciar la lectura lenta).
  if (!refrescar && hit && (Date.now() - hit.en < CACHE_MS || hit.datos.potenciasOnu === 'pendiente')) return hit.datos;
  return lanzarLectura(olt, familia, perfil);
};

const errorReciente = (oltId) => {
  const e = errores.get(oltId);
  return e && Date.now() - e.en < REINTENTO_ERROR_MS ? e : null;
};

const baseDeBd = async (olt, familia, perfil) => {
  let filas = [];
  try { filas = await prisma.onuEstadoActual.findMany({ where: { oltId: olt.id } }); } catch { filas = []; }
  const slots = armarArbolBase(perfil, filas);
  if (!filas.length) return { slots, hay: false };
  await cruzarClientes(slots);
  const ult = filas.reduce((m, f) => Math.max(m, new Date(f.actualizadoEn).getTime()), 0);
  return {
    hay: slots.length > 0,
    datos: {
      olt: { id: olt.id, nombre: olt.nombre, modelo: olt.modelo?.nombre || null, familia },
      leidoEn: new Date(ult).toISOString(),
      origen: 'bd',
      potenciasOnu: 'no_leidas',
      slots,
    },
  };
};

// Respuesta inmediata del árbol: lo que haya (caché aunque esté vencida, o lo último guardado por el monitoreo)
// y la lectura real corre en segundo plano. `actualizando` indica que todavía viene algo más fresco.
const arbolRapido = async (olt, { refrescar = false } = {}) => {
  const { familia, perfil } = perfilDe(olt);
  const hit = cache.get(K(olt));
  const reciente = errorReciente(K(olt));
  const conError = (extra = {}) => ({ ...extra, errorLectura: !enCurso.has(K(olt)) && errores.get(K(olt)) ? { mensaje: errores.get(K(olt)).mensaje, codigo: errores.get(K(olt)).codigo } : null });

  if (hit) {
    const vencida = Date.now() - hit.en >= CACHE_MS && hit.datos.potenciasOnu !== 'pendiente';
    if (!enCurso.has(K(olt)) && (refrescar || (vencida && !reciente))) lanzarLectura(olt, familia, perfil).catch(() => {});
    return { ...hit.datos, actualizando: enCurso.has(K(olt)), ...conError() };
  }

  if (!enCurso.has(K(olt)) && (refrescar || !reciente)) lanzarLectura(olt, familia, perfil).catch(() => {});
  const base = await baseDeBd(olt, familia, perfil);
  if (!base.hay) {
    // Nada guardado todavía: no queda más que esperar la lectura real.
    const datos = await (enCurso.get(K(olt)) || lanzarLectura(olt, familia, perfil));
    return { ...datos, actualizando: false, errorLectura: null };
  }
  return { ...base.datos, actualizando: enCurso.has(K(olt)), ...conError() };
};

// Rx/Tx de toda la OLT bajo demanda (ZXAN). Necesita el árbol ya leído.
const pedirPotencias = async (olt) => {
  const { perfil } = perfilDe(olt);
  const hit = cache.get(K(olt));
  if (!hit) throw errorSnmp('Primero hay que leer la OLT', 'sin_arbol', 409);
  if (perfil.potenciasRapidas) return { potenciasOnu: 'completa' };
  if (hit.datos.potenciasOnu !== 'pendiente') lanzarPotencias(olt, perfil, hit.datos);
  return { potenciasOnu: hit.datos.potenciasOnu };
};

// ── Lectura de UN puerto ──────────────────────────────────────
const cachePuertos = new Map(); // `${oltId}|${slot}/${puerto}` → { en, puerto }
const enCursoPuerto = new Map();

const leerPuertoDeOlt = async (olt, perfil, slot, puerto, previo) => {
  const session = crearSesion(olt);
  session.on('error', () => {});
  let temporizador;
  const timeout = new Promise((_, rej) => {
    temporizador = setTimeout(() => rej(errorSnmp('La OLT tardó demasiado en responder por SNMP', 'timeout', 504)), TIMEOUT_PUERTO);
  });
  try {
    const o = perfil.oids;
    const maxRep = maxRepDe(perfil);
    const oidDe = (n) => P.oidDePuerto(perfil, n, slot, puerto);
    const nombres = ['nombre', 'descripcion', 'tipo', 'serie', 'fase', 'rxOlt'];
    const lectura = (async () => {
      const crudo = {};
      for (const n of nombres) crudo[n] = await leerTabla(session, oidDe(n), maxRep);
      await reintentarIncompletas(session, perfil, crudo, nombres, oidDe);
      // Rx/Tx ONU: solo de las ONUs working. TITAN: walk del puerto (rápido). ZXAN: GET por lotes (la OLT mide por fila).
      const working = crudo.fase.filter(v => P.mapearEstado(perfil, Number(v.value)).grupo === 'working').map(v => Number(v.oid.split('.').pop()));
      if (working.length) {
        if (perfil.potenciasRapidas) for (const n of ['rxOnu', 'txOnu']) { nombres.push(n); crudo[n] = await leerTabla(session, oidDe(n), maxRep); }
        else {
          const ponIdx = P.ponIdxDe(perfil, slot, puerto);
          for (const n of ['rxOnu', 'txOnu']) { nombres.push(n); crudo[n] = await leerCeldas(session, perfil, n, ponIdx, working); }
        }
      }
      return crudo;
    })();
    const crudo = await Promise.race([lectura, timeout]);
    const tablas = {};
    for (const n of nombres) tablas[n] = crudo[n] instanceof Map ? crudo[n] : aMapa(o[n], crudo[n]);
    for (const n of ['descripcion', 'tipo', 'rxOlt', 'rxOnu', 'txOnu']) if (!tablas[n]) tablas[n] = new Map();
    return armarPuerto(perfil, slot, puerto, tablas, previo);
  } catch (e) {
    if (e.codigo) throw e;
    throw errorSnmp('Sin respuesta SNMP de la OLT. Revisar GESTION-PERMITIDA, NAT UDP o comunidad', 'sin_respuesta', 504);
  } finally {
    clearTimeout(temporizador);
    try { session.close(); } catch { /* sesión ya cerrada */ }
  }
};

const envolverPuerto = (olt, familia, perfil, pt, leidoEn) => ({
  olt: { id: olt.id, nombre: olt.nombre, modelo: olt.modelo?.nombre || null, familia },
  leidoEn, slot: Number(pt.puerto.split('/')[1]), puerto: pt,
});

const leerPuerto = async (olt, slotRaw, puertoRaw, { refrescar = false } = {}) => {
  const { familia, perfil } = perfilDe(olt);
  const slot = Number(slotRaw), puerto = Number(puertoRaw);
  if (!Number.isInteger(slot) || !Number.isInteger(puerto) || slot < 0 || slot > 255 || puerto < 0 || puerto > 255) {
    throw errorSnmp('Puerto no válido', 'puerto_invalido', 400);
  }
  const clave = `${K(olt)}|${slot}/${puerto}`;
  const hit = cachePuertos.get(clave);
  if (!refrescar && hit && Date.now() - hit.en < CACHE_PUERTO_MS) return envolverPuerto(olt, familia, perfil, hit.puerto, new Date(hit.en).toISOString());

  // Si el árbol completo ya tiene este puerto con todo lo necesario, se sirve de ahí (sin molestar a la OLT).
  const arbol = cache.get(K(olt));
  if (!refrescar && arbol) {
    const pt = buscarPuerto(arbol.datos.slots, slot, puerto);
    const completo = pt && (perfil.potenciasRapidas || potenciasFrescas(pt) || !pt.onus.some(o => o.grupo === 'working'));
    if (completo && (Date.now() - arbol.en < CACHE_PUERTO_MS || enCurso.has(K(olt)))) return envolverPuerto(olt, familia, perfil, pt, arbol.datos.leidoEn);
  }

  if (enCursoPuerto.has(clave)) return enCursoPuerto.get(clave);
  const p = (async () => {
    const previo = buscarPuerto(cache.get(K(olt))?.datos.slots || [], slot, puerto);
    const pt = await conOlt(K(olt), () => leerPuertoDeOlt(olt, perfil, slot, puerto, previo));
    await cruzarClientes([{ slot, puertos: [pt] }]);
    const ahora = new Date().toISOString();
    pt.potenciasEn = ahora;
    // Si justo hay una lectura completa terminando, se espera para fusionar sobre el árbol nuevo y no perder el puerto.
    if (enCurso.has(K(olt))) await enCurso.get(K(olt)).catch(() => {});
    const c = cache.get(K(olt));
    if (c) fusionarPuerto(c.datos.slots, pt);
    cachePuertos.set(clave, { en: Date.now(), puerto: pt });
    return envolverPuerto(olt, familia, perfil, pt, ahora);
  })().finally(() => enCursoPuerto.delete(clave));
  enCursoPuerto.set(clave, p);
  return p;
};

// ── Lectura liviana de estados (monitoreo) ─────────────────────
// Solo nombre, SN, fase e ifOperStatus. Nunca potencias. Misma cola global (máx. 3 OLT en paralelo)
// y una sola lectura por OLT a la vez (también frente a leerArbol y a las lecturas de puerto).
const enCursoEstados = new Map(); // oltId → Promise

const leerEstados = (olt) => {
  if (enCursoEstados.has(K(olt))) return enCursoEstados.get(K(olt));
  const familia = P.familiaDeModelo(olt.modelo?.nombre);
  if (!familia) return Promise.reject(errorSnmp('Modelo de OLT sin perfil SNMP', 'sin_perfil', 501));
  const perfil = P.PERFILES[familia];
  if (!perfil.validado) return Promise.reject(errorSnmp('Perfil SNMP aún no validado', 'perfil_no_validado', 501));

  const p = conCupo(async () => {
    const t0 = Date.now();
    const slots = await conOlt(K(olt), () => leerDeOlt(olt, familia, perfil, { soloEstados: true }));
    const onus = [];
    const puertos = [];
    for (const s of slots) for (const pt of s.puertos) {
      puertos.push({ puerto: pt.puerto, slot: s.slot, nombre: pt.nombre, estado: pt.estado });
      for (const o of pt.onus) onus.push({ puerto: pt.puerto, slot: s.slot, onuId: o.onuId, serie: o.serie, nombre: o.nombre, estado: o.estado });
    }
    return { oltId: olt.id, leidoEn: new Date().toISOString(), duracionMs: Date.now() - t0, onus, puertos };
  }).finally(() => enCursoEstados.delete(K(olt)));
  enCursoEstados.set(K(olt), p);
  return p;
};

const detalleOnu = async (olt, slot, puerto, onuId, opts) => {
  const arbol = await leerArbol(olt, opts);
  const pt = arbol.slots.find(s => s.slot === Number(slot))?.puertos.find(p => p.puerto === `1/${Number(slot)}/${Number(puerto)}`);
  const onu = pt?.onus.find(o => o.onuId === Number(onuId));
  if (!onu) return null;
  return { olt: arbol.olt, leidoEn: arbol.leidoEn, puerto: pt.puerto, puertoNombre: pt.nombre, puertoEstado: pt.estado, onu };
};

// Tras renombrar una ONU en la OLT (SSH): el panel ve el nombre nuevo sin esperar otra lectura. Solo toca memoria.
const renombrarEnCache = (olt, slot, puerto, onuId, nombre) => {
  const pt = buscarPuerto(cache.get(K(olt))?.datos.slots || [], Number(slot), Number(puerto));
  const puertoCache = cachePuertos.get(`${K(olt)}|${Number(slot)}/${Number(puerto)}`)?.puerto;
  for (const p of [pt, puertoCache]) {
    const onu = p?.onus.find(o => o.onuId === Number(onuId));
    if (onu) onu.nombre = nombre;
  }
};

// Tras borrar ONUs de la OLT (limpieza): salen de la caché en memoria para que el panel no las muestre. Solo toca memoria.
const quitarDeCache = (olt, slot, puerto, onuIds) => {
  const ids = new Set((onuIds || []).map(Number));
  const pt = buscarPuerto(cache.get(K(olt))?.datos.slots || [], Number(slot), Number(puerto));
  const puertoCache = cachePuertos.get(`${K(olt)}|${Number(slot)}/${Number(puerto)}`)?.puerto;
  for (const p of [pt, puertoCache]) {
    if (p && Array.isArray(p.onus)) p.onus = p.onus.filter(o => !ids.has(o.onuId));
  }
};

module.exports = {
  quitarDeCache, renombrarEnCache, crearSesion, probar, leerArbol, arbolRapido, leerPuerto, pedirPotencias, leerEstados, detalleOnu,
  armarArbol, armarArbolBase, armarPuerto, fusionarPuerto, aMapa, clientesPorSerie,
};
