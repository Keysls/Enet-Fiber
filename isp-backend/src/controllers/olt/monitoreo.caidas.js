// src/controllers/olt/monitoreo.caidas.js
// Lógica PURA (sin BD ni red) del listado de caídas de ONUs: emparejar cada caída con su recuperación,
// calcular duraciones, agrupar por puerto y contar por hora. Se prueba con test/caidas.test.js.

const WORKING = 'working';
const SINCRONIZANDO = ['logging', 'syncMib'];
const HORA = 3600 * 1000;
const MIN = 60 * 1000;

const esSinc = (e) => SINCRONIZANDO.includes(e);
// Caída = pasa de working (o sincronizando) a un estado que no es working ni sincronizando.
const esCaida = (ev) => !!ev && (ev.estadoAnterior === WORKING || esSinc(ev.estadoAnterior))
  && ev.estadoNuevo !== WORKING && !esSinc(ev.estadoNuevo);

const tipoDe = (estado) => (estado === 'LOS' || estado === 'DyingGasp' || estado === 'OffLine' ? estado : 'otros');
const claveOnu = (puerto, onuId) => `${puerto}#${onuId}`;
const ms = (d) => (d instanceof Date ? d.getTime() : new Date(d).getTime());

// Primer evento posterior de la misma ONU con destino working. recuperaciones: [{puerto, onuId, ocurridoEn}]
const emparejarRecuperaciones = (caidas, recuperaciones) => {
  const porOnu = new Map();
  for (const r of recuperaciones) {
    const k = claveOnu(r.puerto, r.onuId);
    if (!porOnu.has(k)) porOnu.set(k, []);
    porOnu.get(k).push(ms(r.ocurridoEn));
  }
  for (const v of porOnu.values()) v.sort((a, b) => a - b);
  const res = new Map(); // id de caída → Date | null
  for (const c of caidas) {
    const lista = porOnu.get(claveOnu(c.puerto, c.onuId)) || [];
    const t = ms(c.ocurridoEn);
    const sig = lista.find(x => x > t);
    res.set(c.id, sig === undefined ? null : new Date(sig));
  }
  return res;
};

// Minutos (redondeados) entre la caída y la recuperación; si sigue caída, hasta "ahora"; si no se sabe, null.
const duracionMin = (ocurridoEn, recuperadaEn, sigueCaida, ahora = new Date()) => {
  const fin = recuperadaEn ? ms(recuperadaEn) : (sigueCaida ? ms(ahora) : null);
  if (fin == null) return null;
  return Math.max(0, Math.round((fin - ms(ocurridoEn)) / MIN));
};

// Caídas del mismo puerto con <= ventanaMin entre una y la siguiente, y al menos minOnus ONUs distintas.
const agruparPorPuerto = (items, { ventanaMin = 10, minOnus = 2 } = {}) => {
  const porPuerto = new Map();
  for (const it of items) {
    if (!porPuerto.has(it.puerto)) porPuerto.set(it.puerto, []);
    porPuerto.get(it.puerto).push(it);
  }
  const grupos = [];
  for (const [puerto, lista] of porPuerto) {
    lista.sort((a, b) => ms(a.ocurridoEn) - ms(b.ocurridoEn));
    let actual = [];
    const cerrar = () => {
      const onus = [...new Set(actual.map(i => i.onuId))];
      if (onus.length >= minOnus) {
        grupos.push({
          puerto, desde: new Date(ms(actual[0].ocurridoEn)), hasta: new Date(ms(actual.at(-1).ocurridoEn)),
          cantidad: onus.length, onuIds: onus, alertaId: actual.map(i => i.alertaId).find(Boolean) || null,
        });
      }
      actual = [];
    };
    for (const it of lista) {
      if (actual.length && ms(it.ocurridoEn) - ms(actual.at(-1).ocurridoEn) > ventanaMin * MIN) cerrar();
      actual.push(it);
    }
    if (actual.length) cerrar();
  }
  return grupos.sort((a, b) => ms(b.desde) - ms(a.desde));
};

// Una barra por hora (inicio de hora en UTC = inicio de hora en Perú, UTC-5 entero), con ceros.
const porHora = (items, desde, hasta) => {
  const ini = Math.floor(ms(desde) / HORA) * HORA;
  const fin = Math.floor(ms(hasta) / HORA) * HORA;
  const filas = new Map();
  for (let t = ini; t <= fin; t += HORA) filas.set(t, { t: new Date(t).toISOString(), LOS: 0, DyingGasp: 0, OffLine: 0, otros: 0 });
  for (const it of items) {
    const f = filas.get(Math.floor(ms(it.ocurridoEn) / HORA) * HORA);
    if (f) f[tipoDe(it.estadoNuevo)] += 1;
  }
  return [...filas.values()];
};

// Marca cada caída con la alerta del mismo puerto (±margenMin) que incluye esa ONU en detalle.onus.
const buscarAlerta = (caida, alertas, margenMin = 15) => {
  const t = ms(caida.ocurridoEn);
  const a = alertas.find(al => al.puerto === caida.puerto && Math.abs(ms(al.creadaEn) - t) <= margenMin * MIN
    && Array.isArray(al.detalle?.onus) && al.detalle.onus.some(o => o.puerto === caida.puerto && o.onuId === caida.onuId));
  return a ? a.id : null;
};

module.exports = { esCaida, tipoDe, claveOnu, emparejarRecuperaciones, duracionMin, agruparPorPuerto, porHora, buscarAlerta, SINCRONIZANDO };
