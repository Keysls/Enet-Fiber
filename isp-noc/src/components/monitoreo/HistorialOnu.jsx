import React, { useState } from 'react';
import ReactDOM from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import { X, History } from 'lucide-react';
import { monitoreoApi } from '../../services/api';
import { Spinner } from '../ui';
import { fechaHoraPeru, diaHoraPeru, duracion, partesPuerto } from '../../utils/monitoreo';

// Color de la línea de tiempo según el estado (mismos grupos que la tabla de ONUs)
export const colorEstado = (estado) => {
  if (estado === 'working') return 'var(--green)';
  if (estado === 'logging' || estado === 'syncMib') return 'var(--blue)';
  if (estado === 'LOS' || estado === 'OffLine') return 'var(--red)';
  if (estado === 'DyingGasp') return 'var(--yellow)';
  return 'var(--txt-hint)';
};

function LineaTiempo({ segmentos, desde, hasta }) {
  const [tip, setTip] = useState(null);
  const t0 = new Date(desde).getTime(), t1 = new Date(hasta).getTime();
  const total = Math.max(1, t1 - t0);
  if (!segmentos?.length) return <div style={{ fontSize: 12, color: 'var(--txt-3)' }}>Sin datos en este período.</div>;
  return (
    <div style={{ position: 'relative' }}>
      <div style={{ display: 'flex', height: 22, borderRadius: 4, overflow: 'hidden', background: 'var(--border)' }}>
        {segmentos.map((s, i) => {
          const a = Math.max(t0, new Date(s.desde).getTime()), b = Math.min(t1, new Date(s.hasta).getTime());
          const w = ((b - a) / total) * 100;
          if (w <= 0) return null;
          return (
            <div key={i} style={{ width: `${w}%`, background: colorEstado(s.estado), cursor: 'default', borderRight: '1px solid rgba(255,255,255,0.4)' }}
              onMouseEnter={() => setTip({ ...s, a, b })} onMouseLeave={() => setTip(null)} />
          );
        })}
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10, color: 'var(--txt-3)', fontFamily: 'var(--font-mono)', marginTop: 4 }}>
        <span>{diaHoraPeru(desde)}</span><span>{diaHoraPeru(hasta)}</span>
      </div>
      <div style={{ minHeight: 18, marginTop: 4, fontSize: 11, fontFamily: 'var(--font-mono)', color: 'var(--txt)' }}>
        {tip ? <><strong style={{ color: colorEstado(tip.estado) }}>{tip.estado}</strong> · {diaHoraPeru(tip.a)} → {diaHoraPeru(tip.b)} ({duracion(tip.b - tip.a)})</>
          : <span style={{ color: 'var(--txt-hint)' }}>Pasa el cursor sobre la línea para ver el detalle</span>}
      </div>
    </div>
  );
}

export default function HistorialOnu({ oltId, onu, onCerrar }) {
  const [dias, setDias] = useState(7);
  const pp = partesPuerto(onu.puertoId);
  const { data, isLoading, error } = useQuery({
    queryKey: ['monitoreo-historial', oltId, onu.puertoId, onu.onuId, dias],
    enabled: !!pp,
    retry: false,
    queryFn: () => monitoreoApi.historialOnu(oltId, pp.slot, pp.pon, onu.onuId, dias).then(r => r.data),
  });
  const sinHistorial = error?.response?.status === 404;
  const act = data?.actual;
  const enLinea = act?.estado === 'working';

  return ReactDOM.createPortal(
    <div style={{ position: 'fixed', inset: 0, zIndex: 9990, display: 'flex', justifyContent: 'flex-end', background: 'rgba(0,0,0,0.35)' }} onClick={onCerrar}>
      <div onClick={e => e.stopPropagation()} style={{ width: '100%', maxWidth: 520, height: '100%', background: 'var(--bg-card)', borderLeft: '1px solid var(--border)', display: 'flex', flexDirection: 'column', boxShadow: '-12px 0 40px rgba(0,0,0,0.2)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '14px 18px', borderBottom: '1px solid var(--border)' }}>
          <History size={16} color="var(--accent)" />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--txt)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>Historial · {onu.nombre || onu.cliente?.abonado || 'Sin nombre'}</div>
            <div style={{ fontSize: 11, color: 'var(--txt-3)', fontFamily: 'var(--font-mono)' }}>{onu.serie || '—'} · puerto {onu.puertoId} · ONU {onu.onuId}</div>
          </div>
          <button onClick={onCerrar} aria-label="Cerrar" style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--txt-3)' }}><X size={18} /></button>
        </div>
        <div style={{ padding: 18, overflowY: 'auto', flex: 1, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ display: 'flex', gap: 6 }}>
            {[1, 7, 30].map(d => (
              <button key={d} onClick={() => setDias(d)} style={{ padding: '4px 12px', borderRadius: 6, fontSize: 12, fontWeight: 700, cursor: 'pointer', fontFamily: 'var(--font-mono)',
                border: `1px solid ${dias === d ? 'var(--accent)' : 'var(--border-2)'}`, background: dias === d ? 'var(--accent-glow)' : 'transparent', color: dias === d ? 'var(--accent)' : 'var(--txt-3)' }}>
                {d === 1 ? '24 h' : `${d} días`}
              </button>
            ))}
          </div>
          {isLoading && <div style={{ display: 'flex', gap: 8, alignItems: 'center', color: 'var(--txt-3)', fontSize: 12 }}><Spinner size={14} /> Cargando historial…</div>}
          {sinHistorial && <div style={{ fontSize: 13, color: 'var(--txt-3)', padding: 20, textAlign: 'center' }}>Aún no hay historial para esta ONU (se empieza a registrar desde la primera lectura).</div>}
          {error && !sinHistorial && <div style={{ fontSize: 12, color: 'var(--red)' }}>{error.response?.data?.error || 'No se pudo cargar el historial'}</div>}
          {data && (
            <>
              <div style={{ padding: '10px 12px', borderRadius: 8, background: act ? (enLinea ? 'var(--green-bg)' : 'var(--red-bg)') : 'var(--bg-2)', color: act ? colorEstado(act.estado) : 'var(--txt-3)', fontSize: 13, fontWeight: 600 }}>
                {act
                  ? (enLinea
                    ? `En línea desde ${fechaHoraPeru(act.desde)} (hace ${duracion(Date.now() - new Date(act.desde).getTime())})`
                    : `${act.estado}: caída desde hace ${duracion(Date.now() - new Date(act.desde).getTime())} (${fechaHoraPeru(act.desde)})`)
                  : 'Sin estado actual registrado'}
              </div>
              <div>
                <div style={{ fontSize: 11, color: 'var(--txt-3)', marginBottom: 6, fontFamily: 'var(--font-mono)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                  Línea de tiempo · {data.caidas} {data.caidas === 1 ? 'caída' : 'caídas'}
                </div>
                <LineaTiempo segmentos={data.segmentos} desde={data.desde} hasta={data.hasta} />
              </div>
              <div>
                <div style={{ fontSize: 11, color: 'var(--txt-3)', marginBottom: 6, fontFamily: 'var(--font-mono)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>Eventos</div>
                {!data.eventos?.length
                  ? <div style={{ fontSize: 12, color: 'var(--txt-3)' }}>Sin cambios de estado en este período.</div>
                  : [...data.eventos].reverse().map(e => (
                    <div key={e.id} style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '6px 0', borderBottom: '1px solid var(--border)', fontSize: 12 }}>
                      <span style={{ fontFamily: 'var(--font-mono)', color: 'var(--txt-3)', minWidth: 104 }}>{fechaHoraPeru(e.ocurridoEn)}</span>
                      <span style={{ color: colorEstado(e.estadoAnterior), fontWeight: 600 }}>{e.estadoAnterior || '—'}</span>
                      <span style={{ color: 'var(--txt-3)' }}>→</span>
                      <span style={{ color: colorEstado(e.estadoNuevo), fontWeight: 700 }}>{e.estadoNuevo}</span>
                      <span style={{ marginLeft: 'auto', fontSize: 10, padding: '1px 7px', borderRadius: 10, background: 'var(--bg-2)', color: 'var(--txt-3)', fontFamily: 'var(--font-mono)' }}>{e.origen === 'trap' ? 'trap' : 'lectura'}</span>
                    </div>
                  ))}
              </div>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
