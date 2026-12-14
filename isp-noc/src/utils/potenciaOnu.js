// Umbrales de potencia óptica y filtros de ONUs. Única fuente de verdad: la tabla, los filtros,
// los contadores y la impresión/exportación usan esta constante.
export const UMBRALES = {
  rxOnu: { criticoMin: -27, criticoMax: -8, advertenciaMin: -25 }, // crítico: < -27 o > -8 · advertencia: de -27 a -25
  rxOlt: { criticoMin: -30, advertenciaMin: -28 },                 // crítico: < -30 · advertencia: < -28
};

// 'critico' | 'advertencia' | null
export const nivelRxOnu = (v) => {
  if (v == null) return null;
  const u = UMBRALES.rxOnu;
  if (v < u.criticoMin || v > u.criticoMax) return 'critico';
  if (v < u.advertenciaMin) return 'advertencia';
  return null;
};
export const nivelRxOlt = (v) => {
  if (v == null) return null;
  const u = UMBRALES.rxOlt;
  if (v < u.criticoMin) return 'critico';
  if (v < u.advertenciaMin) return 'advertencia';
  return null;
};
export const nivelPotencia = (tipo, v) => (tipo === 'onu' ? nivelRxOnu(v) : tipo === 'olt' ? nivelRxOlt(v) : null);

// Nivel más grave entre Rx ONU y Rx OLT de una ONU
export const nivelOnu = (o) => {
  const a = nivelRxOnu(o.rxOnu), b = nivelRxOlt(o.rxOlt);
  if (a === 'critico' || b === 'critico') return 'critico';
  return a || b || null;
};

export const COLOR_NIVEL = { critico: 'var(--red)', advertencia: 'var(--yellow)' };
export const colorRx = (v, tipo) => (v == null ? 'var(--txt-3)' : COLOR_NIVEL[nivelPotencia(tipo, v)] || 'var(--txt)');

export const ESTADOS_CAIDA = ['LOS', 'DyingGasp', 'OffLine'];
export const esCaida = (o) => ESTADOS_CAIDA.includes(o.estado);
export const potenciaElevada = (o) => nivelOnu(o) != null;

// filtro: { tipo: 'todas' | 'problemas' | 'elevada' | 'caidas' | 'estado', estado?: string }
export const pasaFiltro = (o, f) => {
  switch (f?.tipo) {
    case 'problemas': return o.estado !== 'working' || potenciaElevada(o);
    case 'elevada':   return potenciaElevada(o);
    case 'caidas':    return esCaida(o);
    case 'estado':    return !f.estado || o.estado === f.estado;
    default:          return true;
  }
};

export const FILTROS = [
  { tipo: 'todas', label: 'Todas' },
  { tipo: 'problemas', label: 'Solo problemas' },
  { tipo: 'elevada', label: 'Potencia elevada' },
  { tipo: 'caidas', label: 'Caídas' },
];
export const etiquetaFiltro = (f) => (f?.tipo === 'estado' ? `Estado ${f.estado || '—'}` : FILTROS.find(x => x.tipo === f?.tipo)?.label || 'Todas');

// Peores N: ONUs working con Rx ONU medido, de la más baja a la más alta
export const peoresRx = (onus, n) => onus
  .filter(o => o.estado === 'working' && o.rxOnu != null)
  .sort((a, b) => a.rxOnu - b.rxOnu)
  .slice(0, n);
