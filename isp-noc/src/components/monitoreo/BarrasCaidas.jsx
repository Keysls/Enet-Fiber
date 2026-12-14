import React, { useMemo } from 'react';
import { ResponsiveContainer, BarChart, Bar, Cell, XAxis, YAxis, CartesianGrid, Tooltip } from 'recharts';
import { horaPeru, diaHoraPeru, ticksTiempo } from '../../utils/monitoreo';

export const COLOR_TIPO = { LOS: '#DC2626', OffLine: '#7F1D1D', DyingGasp: '#D97706', otros: '#64748B' };
const NOMBRE_TIPO = { LOS: 'LOS', OffLine: 'OffLine', DyingGasp: 'DyingGasp', otros: 'Otros' };
const APILADO = ['OffLine', 'LOS', 'DyingGasp', 'otros'];

const totalFila = (r) => r.LOS + r.DyingGasp + r.OffLine + r.otros;

function TooltipCaidas({ active, payload }) {
  if (!active || !payload?.length) return null;
  const r = payload[0].payload;
  const t0 = new Date(r.t).getTime();
  const total = totalFila(r);
  return (
    <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-2)', borderRadius: 6, padding: '8px 10px', fontSize: 12, boxShadow: '0 4px 14px rgba(0,0,0,0.18)' }}>
      <div style={{ fontWeight: 700, color: 'var(--txt)', marginBottom: 4 }}>{diaHoraPeru(t0)} – {horaPeru(t0 + 3600000)}</div>
      {total === 0 ? <div style={{ color: 'var(--txt-3)' }}>Sin caídas</div> : (
        <>
          {['LOS', 'OffLine', 'DyingGasp', 'otros'].filter(k => r[k] > 0).map(k => (
            <div key={k} style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--txt)' }}>
              <span style={{ width: 8, height: 8, borderRadius: 2, background: COLOR_TIPO[k] }} />{NOMBRE_TIPO[k]}: <b>{r[k]}</b>
            </div>
          ))}
          <div style={{ marginTop: 4, paddingTop: 4, borderTop: '1px solid var(--border)', color: 'var(--txt)' }}>Total: <b>{total}</b></div>
          <div style={{ marginTop: 3, fontSize: 10, color: 'var(--txt-3)' }}>Clic para ver cuáles son</div>
        </>
      )}
    </div>
  );
}

// Barras apiladas de caídas por hora (todas las horas del rango, ceros incluidos).
// filas: [{t, LOS, DyingGasp, OffLine, otros}] · horaSel: ISO de la hora marcada · onHora(fila)
export default function BarrasCaidas({ filas, horaSel, onHora, alto = 220 }) {
  const { ticks, fmt } = useMemo(() => {
    if (!filas.length) return { ticks: [], fmt: horaPeru };
    const ms = filas.map(f => new Date(f.t).getTime());
    const tk = ticksTiempo(ms[0], ms.at(-1) + 3600000);
    const set = new Set(tk.ticks);
    return { ticks: filas.filter((f, i) => set.has(ms[i])).map(f => f.t), fmt: tk.fmt };
  }, [filas]);
  const max = Math.max(1, ...filas.map(totalFila));

  const clicEnChart = (st) => {
    if (!onHora) return;
    const i = st?.activeTooltipIndex;
    const fila = i != null && i !== '' ? filas[Number(i)] : null;
    if (fila) onHora(fila);
  };

  return (
    <div style={{ height: alto, cursor: onHora ? 'pointer' : 'default' }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={filas} margin={{ top: 6, right: 12, left: -16, bottom: 0 }} barCategoryGap="12%" onClick={clicEnChart}>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
          <XAxis dataKey="t" ticks={ticks} interval={0} tickFormatter={(t) => fmt(new Date(t).getTime())} tick={{ fontSize: 10 }} />
          <YAxis allowDecimals={false} domain={[0, max < 4 ? 4 : 'auto']} tick={{ fontSize: 10 }} />
          <Tooltip content={<TooltipCaidas />} cursor={{ fill: 'var(--accent-glow)' }} />
          {APILADO.map(k => (
            <Bar key={k} dataKey={k} name={NOMBRE_TIPO[k]} stackId="c" fill={COLOR_TIPO[k]} maxBarSize={28} isAnimationActive={false}>
              {filas.map(f => <Cell key={f.t} fillOpacity={horaSel && horaSel !== f.t ? 0.3 : 1} />)}
            </Bar>
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function LeyendaTipos() {
  return (
    <div style={{ display: 'flex', gap: 12, fontSize: 11, color: 'var(--txt-3)' }}>
      {['LOS', 'OffLine', 'DyingGasp'].map(k => (
        <span key={k} style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
          <span style={{ width: 9, height: 9, borderRadius: 2, background: COLOR_TIPO[k] }} />{NOMBRE_TIPO[k]}
        </span>
      ))}
    </div>
  );
}
