import React, { useMemo } from 'react';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { ResponsiveContainer, ComposedChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend } from 'recharts';
import { monitoreoApi } from '../../services/api';
import { Card, Spinner } from '../ui';
import { horaPeru, diaHoraPeru, ticksTiempo } from '../../utils/monitoreo';
import BarrasCaidas, { LeyendaTipos } from './BarrasCaidas';

const VERDE = '#16A34A', ROJO = '#DC2626';
const HORA = 3600000;
const OPCIONES = [{ d: 1, label: '24 h' }, { d: 7, label: '7 días' }, { d: 30, label: '30 días' }];

// Completa las horas sin lectura con huecos (null) para que se vean como corte y no como línea inventada
const rellenarHoras = (serie, desdeMs, hastaMs) => {
  const m = new Map(serie.map(s => [Math.floor(s.t / HORA) * HORA, s]));
  const filas = [];
  for (let t = Math.floor(desdeMs / HORA) * HORA; t <= hastaMs; t += HORA) filas.push(m.get(t) || { t, working: null, caidos: null });
  return filas;
};

const titulo = { fontSize: 11, color: 'var(--txt-3)', marginBottom: 6, fontFamily: 'var(--font-mono)', textTransform: 'uppercase', letterSpacing: '0.06em' };

function TooltipLinea({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  const f = payload[0].payload;
  return (
    <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-2)', borderRadius: 6, padding: '8px 10px', fontSize: 12, boxShadow: '0 4px 14px rgba(0,0,0,0.18)' }}>
      <div style={{ fontWeight: 700, color: 'var(--txt)', marginBottom: 4 }}>{diaHoraPeru(label)}</div>
      <div style={{ color: VERDE }}>En línea: <b>{f.working ?? '—'}</b></div>
      <div style={{ color: ROJO }}>Caídos: <b>{f.caidos ?? '—'}</b>{f.los != null && <span style={{ color: 'var(--txt-3)' }}> (LOS {f.los} · OffLine {f.offline} · Dying {f.dyingGasp})</span>}</div>
    </div>
  );
}

// Pestaña Gráficos: clientes en línea (línea) y caídas por hora (barras apiladas), de toda la OLT o de un puerto.
export default function GraficosOlt({ oltId, puerto, dias, setDias, alcance, setAlcance, onHora }) {
  const usaPuerto = alcance === 'puerto' && !!puerto;
  const pu = usaPuerto ? puerto : null;

  const grafs = useQuery({
    queryKey: ['monitoreo-graficos', oltId, dias, pu],
    enabled: !!oltId, retry: false, refetchInterval: 120000, placeholderData: keepPreviousData,
    queryFn: () => monitoreoApi.graficos(oltId, { dias, ...(pu ? { puerto: pu } : {}) }).then(r => r.data),
  });
  const caidas = useQuery({
    queryKey: ['monitoreo-caidas-graf', oltId, dias, pu],
    enabled: !!oltId, retry: false, refetchInterval: 120000, placeholderData: keepPreviousData,
    queryFn: () => monitoreoApi.caidas(oltId, { horas: dias * 24, ...(pu ? { puerto: pu } : {}) }).then(r => r.data),
  });

  const { serie, dominio, eje } = useMemo(() => {
    const d = grafs.data;
    if (!d) return { serie: [], dominio: ['auto', 'auto'], eje: { ticks: [], fmt: horaPeru } };
    let s = (d.serie || []).map(r => ({ ...r, t: new Date(r.t).getTime(), caidos: (r.los || 0) + (r.dyingGasp || 0) + (r.offline || 0) }));
    const hasta = new Date(d.hasta || Date.now()).getTime(), desde = new Date(d.desde).getTime();
    const fin = Math.max(hasta, s.at(-1)?.t || 0, Date.now());
    if (d.agrupacion === 'hora') s = rellenarHoras(s, desde, fin);
    const w = s.map(r => r.working).filter(v => v != null);
    const mn = Math.min(...w), mx = Math.max(...w);
    const margen = Math.max(1, (mx - mn) * 0.05, mx * 0.05);
    const dom = w.length ? [Math.max(0, Math.floor(mn - margen)), Math.ceil(mx + margen)] : ['auto', 'auto'];
    return { serie: s, dominio: dom, eje: ticksTiempo(desde, fin) };
  }, [grafs.data]);

  const boton = (activo, off) => ({ padding: '4px 12px', borderRadius: 6, fontSize: 12, fontWeight: 700, cursor: off ? 'not-allowed' : 'pointer', fontFamily: 'var(--font-mono)', opacity: off ? 0.45 : 1,
    border: `1px solid ${activo ? 'var(--accent)' : 'var(--border-2)'}`, background: activo ? 'var(--accent-glow)' : 'transparent', color: activo ? 'var(--accent)' : 'var(--txt-3)' });
  const err = grafs.error || caidas.error;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <Card>
        <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'center' }}>
          <div style={{ display: 'flex', gap: 5 }}>
            {OPCIONES.map(o => <button key={o.d} onClick={() => setDias(o.d)} style={boton(dias === o.d)}>{o.label}</button>)}
          </div>
          <div style={{ display: 'flex', gap: 5 }}>
            <button onClick={() => setAlcance('olt')} style={boton(!usaPuerto)}>Toda la OLT</button>
            <button onClick={() => setAlcance('puerto')} disabled={!puerto} title={puerto ? '' : 'Abre un puerto en la pestaña Puertos para verlo aquí'} style={boton(usaPuerto, !puerto)}>
              {puerto ? `Puerto ${puerto}` : 'Puerto (abre uno en Puertos)'}
            </button>
          </div>
          {grafs.data && <span style={{ fontSize: 11, color: 'var(--txt-3)' }}>{grafs.data.agrupacion === 'hora' ? 'Promedio por hora' : 'Cada lectura'} · hora Perú</span>}
        </div>
      </Card>

      {(grafs.isLoading || caidas.isLoading) && <div style={{ display: 'flex', gap: 8, alignItems: 'center', color: 'var(--txt-3)', fontSize: 12 }}><Spinner size={14} /> Cargando gráficos…</div>}
      {err && <div style={{ fontSize: 12, color: 'var(--red)' }}>{err.response?.data?.error || 'No se pudieron cargar los gráficos'}</div>}

      {grafs.data && (
        <Card>
          <div style={titulo}>Clientes en línea</div>
          {!serie.some(s => s.working != null)
            ? <div style={{ fontSize: 12, color: 'var(--txt-3)', padding: 16, textAlign: 'center' }}>Aún no hay lecturas en este periodo. Los gráficos se llenan con cada lectura del monitoreo.</div>
            : (
              <div style={{ height: 260 }}>
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={serie} margin={{ top: 6, right: 8, left: -6, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                    <XAxis dataKey="t" type="number" scale="time" domain={[serie[0].t, serie.at(-1).t]} ticks={eje.ticks} tickFormatter={eje.fmt} tick={{ fontSize: 10 }} />
                    <YAxis yAxisId="w" domain={dominio} allowDecimals={false} tick={{ fontSize: 10 }} width={44} />
                    <YAxis yAxisId="c" orientation="right" allowDecimals={false} domain={[0, (m) => Math.max(4, m)]} tick={{ fontSize: 10, fill: ROJO }} width={36} />
                    <Tooltip content={<TooltipLinea />} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Line yAxisId="w" type="monotone" dataKey="working" name="En línea (working)" stroke={VERDE} strokeWidth={2.2} dot={serie.length <= 40} connectNulls={false} isAnimationActive={false} />
                    <Line yAxisId="c" type="stepAfter" dataKey="caidos" name="Caídos (LOS + OffLine + DyingGasp)" stroke={ROJO} strokeWidth={1.4} dot={false} connectNulls={false} isAnimationActive={false} />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            )}
          <div style={{ fontSize: 10, color: 'var(--txt-3)', marginTop: 4 }}>El eje de la izquierda se ajusta al rango de los datos para que se vean las variaciones.</div>
        </Card>
      )}

      {caidas.data && (
        <Card>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, marginBottom: 6 }}>
            <span style={titulo}>Caídas por hora · {caidas.data.total} en total</span>
            <LeyendaTipos />
          </div>
          <BarrasCaidas filas={caidas.data.porHora} onHora={(f) => onHora(f.t, dias, pu)} alto={220} />
          <div style={{ fontSize: 10, color: 'var(--txt-3)', marginTop: 4 }}>Clic en una barra para ver en la pestaña Caídas cuáles fueron.</div>
        </Card>
      )}
    </div>
  );
}
