// Utilidades del monitoreo de caídas de ONUs. Todas las fechas se muestran en hora de Perú.
export const TZ = 'America/Lima';

const fmtFechaHora = new Intl.DateTimeFormat('es-PE', { timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
const fmtHora = new Intl.DateTimeFormat('es-PE', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false });
const fmtDiaHora = new Intl.DateTimeFormat('es-PE', { timeZone: TZ, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
const fmtDia = new Intl.DateTimeFormat('es-PE', { timeZone: TZ, day: '2-digit', month: '2-digit' });

export const fechaHoraPeru = (v) => (v ? fmtFechaHora.format(new Date(v)) : '—');
export const horaPeru = (v) => (v ? fmtHora.format(new Date(v)) : '—');
export const diaHoraPeru = (v) => (v ? fmtDiaHora.format(new Date(v)) : '—');
export const diaPeru = (v) => (v ? fmtDia.format(new Date(v)) : '—');

// Duración en ms → "2 h 15 min", "3 d 4 h", "45 min", "menos de 1 min"
export function duracion(ms) {
  if (ms == null || ms < 0) return '—';
  const min = Math.floor(ms / 60000);
  if (min < 1) return 'menos de 1 min';
  const d = Math.floor(min / 1440), h = Math.floor((min % 1440) / 60), m = min % 60;
  if (d > 0) return `${d} d${h ? ` ${h} h` : ''}`;
  if (h > 0) return `${h} h${m ? ` ${m} min` : ''}`;
  return `${m} min`;
}

export const haceCuanto = (v) => {
  if (!v) return '—';
  const ms = Date.now() - new Date(v).getTime();
  return ms < 60000 ? 'hace instantes' : `hace ${duracion(ms)}`;
};

export const TIPOS_ALERTA = {
  CAJA:              { label: 'Caja / splitter',  color: 'var(--red)' },
  PUERTO:            { label: 'Puerto',           color: 'var(--red)' },
  TARJETA:           { label: 'Tarjeta',          color: 'var(--red)' },
  CORTE_LUZ:         { label: 'Corte de luz',     color: 'var(--yellow)' },
  OLT_SIN_RESPUESTA: { label: 'OLT sin respuesta', color: 'var(--red)' },
};

// "1/3/12" → { slot: 3, pon: 12 }
export const partesPuerto = (puerto) => {
  const p = String(puerto || '').split('/').map(Number);
  if (p.length < 2 || p.some(Number.isNaN)) return null;
  return { slot: p[p.length - 2], pon: p[p.length - 1] };
};

// ── Fechas y ejes de tiempo (hora Perú, UTC-5 fijo) ───────────
const HORA_MS = 3600000;
const PERU_OFFSET_MS = 5 * HORA_MS;
const fmtISODia = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
// "2026-12-14" en hora de Perú
export const diaISOPeru = (v = new Date()) => fmtISODia.format(new Date(v));
export const esHoyPeru = (v) => diaISOPeru(v) === diaISOPeru();

// Marcas del eje X para un rango de tiempo: cada pocas horas (rango corto) o a medianoche (rango largo).
// Devuelve { ticks: [ms], fmt: (ms) => texto }
export function ticksTiempo(desdeMs, hastaMs, maxTicks = 8) {
  const span = Math.max(HORA_MS, hastaMs - desdeMs);
  const corto = span <= 36 * HORA_MS;
  const paso = corto
    ? (([1, 2, 3, 4, 6, 12].find(h => span / (h * HORA_MS) <= maxTicks)) || 12) * HORA_MS
    : (([1, 2, 3, 5, 7, 10].find(d => span / (d * 24 * HORA_MS) <= maxTicks)) || 10) * 24 * HORA_MS;
  const ticks = [];
  let t = Math.ceil((desdeMs - PERU_OFFSET_MS) / paso) * paso + PERU_OFFSET_MS;
  for (; t <= hastaMs; t += paso) ticks.push(t);
  return { ticks, fmt: corto ? (ms) => horaPeru(ms) : (ms) => diaPeru(ms) };
}
