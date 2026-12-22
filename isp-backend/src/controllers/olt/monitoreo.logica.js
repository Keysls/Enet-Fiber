// src/controllers/olt/monitoreo.logica.js
// Lógica PURA (sin BD ni red) del monitoreo de caídas de ONUs: comparar lecturas, detectar
// alertas (caja, puerto, tarjeta, corte de luz, OLT sin respuesta) y armar líneas de tiempo.
// Se prueba con test/monitoreo.test.js.

const WORKING = 'working';
const VENTANA_MIN = 10;        // transiciones recientes que se suman a las de la lectura actual
const FRACCION_RESOLVER = 0.8; // se resuelve cuando >= 80 % de las ONUs de la alerta vuelven a working
const FALLOS_PARA_ALERTA = 2;  // lecturas seguidas sin respuesta

const CONFIG_PREDETERMINADA = {
  activo: true, intervaloMin: 20, umbralCaja: 4, umbralLuz: 4, trapsActivos: true,
  retencionEventosDias: 180, retencionResumenDias: 90,
  // Aviso automático de limpieza de ONUs caídas (genera una propuesta que un administrador autoriza)
  limpiezaActiva: false, limpiezaCadaDias: 7, limpiezaHorasMin: 42, limpiezaMax: 30, limpiezaUltima: null,
};

// Rangos de los campos de limpieza (opcionales al guardar: si no vienen, se conservan los vigentes)
const RANGOS_LIMPIEZA = { limpiezaCadaDias: [1, 60], limpiezaHorasMin: [1, 8760], limpiezaMax: [1, 200] };
const fechaValida = (v) => typeof v === 'string' && !Number.isNaN(Date.parse(v));

const entero = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;

// Mezcla lo guardado con los valores por defecto (ignora lo inválido).
const normalizarConfig = (raw) => {
  const c = { ...CONFIG_PREDETERMINADA };
  const r = raw && typeof raw === 'object' ? raw : {};
  for (const k of ['activo', 'trapsActivos']) if (typeof r[k] === 'boolean') c[k] = r[k];
  const rangos = { intervaloMin: [5, 120], umbralCaja: [2, 100], umbralLuz: [2, 100], retencionEventosDias: [7, 3650], retencionResumenDias: [7, 3650] };
  for (const [k, [a, b]] of Object.entries(rangos)) if (entero(r[k], a, b)) c[k] = r[k];
  if (typeof r.limpiezaActiva === 'boolean') c.limpiezaActiva = r.limpiezaActiva;
  for (const [k, [a, b]] of Object.entries(RANGOS_LIMPIEZA)) if (entero(r[k], a, b)) c[k] = r[k];
  if (fechaValida(r.limpiezaUltima)) c.limpiezaUltima = r.limpiezaUltima;
  return c;
};

// Valida el cuerpo del PUT. Devuelve { ok, error?, valor? }
// previo: configuración vigente; aporta los campos de limpieza que el cuerpo no traiga y limpiezaUltima (solo la fija el servidor).
const validarConfig = (body, previo = null) => {
  const b = { ...(body || {}) };
  const p = normalizarConfig(previo);
  for (const k of ['limpiezaActiva', ...Object.keys(RANGOS_LIMPIEZA)]) if (b[k] === undefined) b[k] = p[k];
  b.limpiezaUltima = p.limpiezaUltima;
  if (typeof b.limpiezaActiva !== 'boolean') return { ok: false, error: 'limpiezaActiva debe ser verdadero o falso' };
  for (const [k, [a, bMax]] of Object.entries(RANGOS_LIMPIEZA))
    if (!entero(b[k], a, bMax)) return { ok: false, error: `${k} debe ser un entero entre ${a} y ${bMax}` };
  for (const k of ['activo', 'trapsActivos'])
    if (typeof b[k] !== 'boolean') return { ok: false, error: `${k} debe ser verdadero o falso` };
  const rangos = {
    intervaloMin: [5, 120], umbralCaja: [2, 100], umbralLuz: [2, 100],
    retencionEventosDias: [7, 3650], retencionResumenDias: [7, 3650],
  };
  for (const [k, [a, bMax]] of Object.entries(rangos))
    if (!entero(b[k], a, bMax)) return { ok: false, error: `${k} debe ser un entero entre ${a} y ${bMax}` };
  return { ok: true, valor: normalizarConfig(b) };
};

// ── Comparación de lecturas ───────────────────────────────────
// previo: Map('<puerto>/<onuId>' → fila de onu_estado_actual). lectura: [{puerto, onuId, serie, nombre, estado}]
// Devuelve eventos (cambios de estado), upserts (filas a escribir) y borrar (claves que desaparecieron).
const claveOnu = (puerto, onuId) => `${puerto}/${onuId}`;

const compararEstados = (previo, lectura, { primeraVez = false } = {}) => {
  const eventos = [];
  const upserts = [];
  const vistas = new Set();
  for (const o of lectura) {
    const k = claveOnu(o.puerto, o.onuId);
    vistas.add(k);
    const p = previo.get(k);
    if (!p) {
      upserts.push({ ...o, desde: true });
      if (!primeraVez) eventos.push({ puerto: o.puerto, onuId: o.onuId, serie: o.serie, nombre: o.nombre, estadoAnterior: null, estadoNuevo: o.estado });
    } else if (p.estado !== o.estado) {
      upserts.push({ ...o, desde: true });
      eventos.push({ puerto: o.puerto, onuId: o.onuId, serie: o.serie, nombre: o.nombre, estadoAnterior: p.estado, estadoNuevo: o.estado });
    } else if ((p.serie || null) !== (o.serie || null) || (p.nombre || null) !== (o.nombre || null)) {
      upserts.push({ ...o, desde: false }); // cambió solo el nombre/serie: no reinicia "desde"
    }
  }
  const borrar = [];
  for (const [k, p] of previo) if (!vistas.has(k)) borrar.push({ puerto: p.puerto, onuId: p.onuId });
  return { eventos, upserts, borrar };
};

// Una fila de resumen por puerto
const resumenPorPuerto = (onus, puertos = []) => {
  const m = new Map();
  for (const p of puertos) m.set(p.puerto, { puerto: p.puerto, total: 0, working: 0, los: 0, dyingGasp: 0, offline: 0, otros: 0 });
  for (const o of onus) {
    if (!m.has(o.puerto)) m.set(o.puerto, { puerto: o.puerto, total: 0, working: 0, los: 0, dyingGasp: 0, offline: 0, otros: 0 });
    const r = m.get(o.puerto);
    r.total += 1;
    if (o.estado === WORKING) r.working += 1;
    else if (o.estado === 'LOS') r.los += 1;
    else if (o.estado === 'DyingGasp') r.dyingGasp += 1;
    else if (o.estado === 'OffLine') r.offline += 1;
    else r.otros += 1;
  }
  return [...m.values()];
};

// ── Detección de alertas ──────────────────────────────────────
const slotDe = (puerto) => Number(String(puerto).split('/')[1]);
const claveAlerta = (a) => `${a.tipo}|${a.tipo === 'TARJETA' ? '' : (a.puerto || '')}|${a.slot ?? ''}`;
const liteOnu = (o) => ({ puerto: o.puerto, onuId: o.onuId, nombre: o.nombre || null, serie: o.serie || null, estado: o.estado });

// lectura: { onus, puertos }. eventos: transiciones de ESTA lectura. recientes: transiciones de los últimos 10 min
// (con ocurridoEn). abiertas: alertas sin resolver de la OLT (con detalle).
// Devuelve { crear: [], actualizar: [], resolver: [] }.
const detectarAlertas = ({ oltNombre = 'OLT', lectura, eventos = [], recientes = [], abiertas = [], cfg = CONFIG_PREDETERMINADA, primeraVez = false, ahora = new Date() }) => {
  const out = { crear: [], actualizar: [], resolver: [] };
  if (primeraVez || !lectura) return out;
  const corte = ahora.getTime() - VENTANA_MIN * 60 * 1000;

  const porPuerto = new Map(); // puerto → { puerto, slot, onus, down }
  for (const p of lectura.puertos || []) porPuerto.set(p.puerto, { puerto: p.puerto, slot: p.slot ?? slotDe(p.puerto), onus: [], down: p.estado === 'down' });
  for (const o of lectura.onus) {
    if (!porPuerto.has(o.puerto)) porPuerto.set(o.puerto, { puerto: o.puerto, slot: o.slot ?? slotDe(o.puerto), onus: [], down: false });
    porPuerto.get(o.puerto).onus.push(o);
  }
  const actual = new Map(lectura.onus.map(o => [claveOnu(o.puerto, o.onuId), o]));

  // Transiciones working → algo, de esta lectura y de la ventana reciente (sin duplicar)
  const trans = new Map(); // clave → estadoNuevo de la última transición desde working
  const todas = [
    ...recientes.filter(e => e.ocurridoEn && new Date(e.ocurridoEn).getTime() >= corte),
    ...eventos,
  ];
  for (const e of todas) if (e.estadoAnterior === WORKING) trans.set(claveOnu(e.puerto, e.onuId), e.estadoNuevo);

  const candidatos = [];
  const estadoCaido = (pt) => {
    const n = pt.onus.length;
    return n >= 1 && pt.onus.every(o => o.estado !== WORKING) && (pt.onus.some(o => o.estado === 'LOS') || pt.down);
  };
  const hayCaida = (pt) => pt.onus.some(o => {
    const t = trans.get(claveOnu(o.puerto, o.onuId));
    return t !== undefined && o.estado !== WORKING;
  });

  // PUERTO / TARJETA
  const puertosCaidos = new Set();
  for (const pt of porPuerto.values()) {
    if ((pt.onus.length >= 2 || pt.down) && estadoCaido(pt) && hayCaida(pt)) puertosCaidos.add(pt.puerto);
  }
  const porSlot = new Map();
  for (const pt of porPuerto.values()) {
    if (!pt.onus.length) continue;
    if (!porSlot.has(pt.slot)) porSlot.set(pt.slot, []);
    porSlot.get(pt.slot).push(pt);
  }
  const slotsTarjeta = new Set();
  for (const [slot, pts] of porSlot) {
    if (pts.length >= 2 && pts.every(estadoCaido) && pts.some(hayCaida)) {
      slotsTarjeta.add(slot);
      const onus = pts.flatMap(p => p.onus);
      candidatos.push({
        tipo: 'TARJETA', slot, puerto: null, onus,
        puertos: pts.map(p => p.puerto),
        mensaje: `Tarjeta caída en ${oltNombre} slot ${slot}: ${pts.length} puertos y ${onus.length} clientes sin servicio`,
      });
    }
  }
  const slotsTarjetaAbiertos = new Set(abiertas.filter(a => a.tipo === 'TARJETA').map(a => a.slot));
  for (const p of puertosCaidos) {
    const pt = porPuerto.get(p);
    if (slotsTarjeta.has(pt.slot) || slotsTarjetaAbiertos.has(pt.slot)) continue; // ya está cubierto por la tarjeta
    candidatos.push({
      tipo: 'PUERTO', slot: pt.slot, puerto: p, onus: pt.onus, causa: pt.down ? 'puerto_down' : 'todas_caidas',
      mensaje: `Puerto caído en ${oltNombre} puerto ${p}: ${pt.onus.length} clientes sin servicio`,
    });
  }

  // CAJA / CORTE_LUZ (por puerto)
  for (const pt of porPuerto.values()) {
    if (slotsTarjeta.has(pt.slot) || puertosCaidos.has(pt.puerto)) continue;
    const los = pt.onus.filter(o => o.estado === 'LOS' && trans.has(claveOnu(o.puerto, o.onuId)));
    if (los.length >= cfg.umbralCaja) {
      candidatos.push({
        tipo: 'CAJA', slot: pt.slot, puerto: pt.puerto, onus: los,
        mensaje: `Posible caja/splitter caído en ${oltNombre} puerto ${pt.puerto}: ${los.length} clientes en LOS`,
      });
    }
    const luz = pt.onus.filter(o => o.estado === 'DyingGasp' && trans.has(claveOnu(o.puerto, o.onuId)));
    if (luz.length >= cfg.umbralLuz) {
      candidatos.push({
        tipo: 'CORTE_LUZ', slot: pt.slot, puerto: pt.puerto, onus: luz,
        mensaje: `Posible corte de luz en la zona de ${oltNombre} puerto ${pt.puerto}: ${luz.length} clientes con DyingGasp`,
      });
    }
  }

  // Alta o actualización (sin duplicar abiertas)
  const abiertasPorClave = new Map(abiertas.filter(a => a.tipo !== 'OLT_SIN_RESPUESTA').map(a => [claveAlerta(a), a]));
  const tocadas = new Set();
  for (const c of candidatos) {
    const ya = abiertasPorClave.get(claveAlerta(c));
    if (!ya) {
      out.crear.push({
        tipo: c.tipo, slot: c.slot, puerto: c.puerto, cantidad: c.onus.length, mensaje: c.mensaje,
        detalle: { onus: c.onus.map(liteOnu), ...(c.puertos ? { puertos: c.puertos } : {}), ...(c.causa ? { causa: c.causa } : {}) },
      });
    } else {
      tocadas.add(ya.id);
      // une las ONUs ya registradas con las actuales
      const mapa = new Map();
      for (const o of (ya.detalle?.onus || [])) mapa.set(claveOnu(o.puerto, o.onuId), o);
      for (const o of c.onus) mapa.set(claveOnu(o.puerto, o.onuId), liteOnu(o));
      const onus = [...mapa.values()];
      out.actualizar.push({
        id: ya.id, cantidad: onus.length, mensaje: c.mensaje,
        detalle: { ...(ya.detalle || {}), onus, ...(c.puertos ? { puertos: c.puertos } : {}) },
      });
    }
  }

  // Resolución automática
  for (const a of abiertas) {
    if (a.tipo === 'OLT_SIN_RESPUESTA' || tocadas.has(a.id)) continue;
    const lista = (a.detalle?.onus || []).map(o => actual.get(claveOnu(o.puerto, o.onuId))).filter(Boolean);
    if (a.detalle?.causa === 'puerto_down' && a.puerto && porPuerto.get(a.puerto) && !porPuerto.get(a.puerto).down) {
      out.resolver.push({ id: a.id, motivo: 'el puerto volvió a up' });
      continue;
    }
    if (!lista.length) { out.resolver.push({ id: a.id, motivo: 'las ONUs ya no aparecen' }); continue; }
    const bien = lista.filter(o => o.estado === WORKING).length;
    if (bien / lista.length >= FRACCION_RESOLVER) out.resolver.push({ id: a.id, motivo: `${bien} de ${lista.length} ONUs volvieron a working` });
  }
  return out;
};

// OLT sin respuesta: 2 lecturas (de respaldo) seguidas fallidas
const evaluarFalloOlt = ({ fallosConsecutivos, abierta }) =>
  (fallosConsecutivos >= FALLOS_PARA_ALERTA && !abierta ? 'crear' : 'nada');

// Tipos que no generan notificación ni Telegram ni cuentan en el contador/aviso: solo se ven en la pestaña "Conexión SNMP"
const TIPOS_SOLO_CONEXION = ['OLT_SIN_RESPUESTA'];
const generaNotificacion = (tipo) => !TIPOS_SOLO_CONEXION.includes(tipo);

// WhatsApp: solo caídas de puerto, varios clientes de golpe en un puerto (caja / corte de luz) y tarjeta completa.
const TIPOS_WHATSAPP = ['PUERTO', 'CAJA', 'CORTE_LUZ', 'TARJETA'];
const vaPorWhatsApp = (tipo) => TIPOS_WHATSAPP.includes(tipo);

// ── Línea de tiempo ───────────────────────────────────────────
// eventos: ascendentes por fecha [{estadoAnterior, estadoNuevo, ocurridoEn}]. Devuelve [{desde, hasta, estado}]
// dentro de [desde, hasta]. actual: { estado, desde } (estado vigente desde cuándo).
const armarSegmentos = ({ eventos, actual, desde, hasta }) => {
  const ini = new Date(desde).getTime();
  const fin = new Date(hasta).getTime();
  const evs = [...eventos].sort((a, b) => new Date(a.ocurridoEn) - new Date(b.ocurridoEn));
  // estado al inicio de la ventana: anterior del primer evento dentro, o el actual si no hubo eventos
  let estado = null;
  const primero = evs.find(e => new Date(e.ocurridoEn).getTime() >= ini);
  if (primero) estado = primero.estadoAnterior;
  else estado = actual?.estado ?? null;
  const segs = [];
  let cursor = ini;
  for (const e of evs) {
    const t = new Date(e.ocurridoEn).getTime();
    if (t < ini || t > fin) continue;
    if (estado && t > cursor) segs.push({ desde: new Date(cursor).toISOString(), hasta: new Date(t).toISOString(), estado });
    estado = e.estadoNuevo;
    cursor = t;
  }
  if (estado && fin > cursor) segs.push({ desde: new Date(cursor).toISOString(), hasta: new Date(fin).toISOString(), estado });
  return segs;
};

const contarCaidas = (eventos) => eventos.filter(e => e.estadoAnterior === WORKING && e.estadoNuevo !== WORKING).length;

module.exports = {
  WORKING, VENTANA_MIN, FRACCION_RESOLVER, FALLOS_PARA_ALERTA, CONFIG_PREDETERMINADA,
  normalizarConfig, validarConfig, claveOnu, compararEstados, resumenPorPuerto, detectarAlertas,
  evaluarFalloOlt, armarSegmentos, contarCaidas, TIPOS_SOLO_CONEXION, generaNotificacion, TIPOS_WHATSAPP, vaPorWhatsApp,
};
