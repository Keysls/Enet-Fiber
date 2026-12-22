import React, { useEffect, useState } from 'react';
import { Search, Globe } from 'lucide-react';
import { monitoreoApi } from '../../services/api';
import { Card, Btn } from '../ui';
import { macLegible } from '../../utils/mac';

// Bloque "Buscar MAC": en registros (BD) o en vivo en todas las OLTs (SSH)
export default function BuscarMac({ mac12, oltActual, onElegir }) {
  const [res, setRes] = useState(null); // { vivo, mac, resultados, errores }
  const [cargando, setCargando] = useState(null); // 'registros' | 'vivo' | null
  const [error, setError] = useState('');

  useEffect(() => { setRes(null); setError(''); }, [mac12]);

  const buscar = async (vivo) => {
    setCargando(vivo ? 'vivo' : 'registros'); setError('');
    try {
      const r = await monitoreoApi.buscarMac(mac12, vivo);
      setRes({ vivo, ...r.data });
    } catch (e) {
      setError(e.response?.data?.error || 'No se pudo buscar la MAC');
    } finally { setCargando(null); }
  };

  return (
    <Card style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <span style={{ fontSize: 12, color: 'var(--txt-2)' }}>Buscar MAC <b style={{ fontFamily: 'var(--font-mono)', color: 'var(--txt)' }}>{macLegible(mac12)}</b></span>
        <Btn size="sm" variant="ghost" icon={<Search size={12} />} onClick={() => buscar(false)} loading={cargando === 'registros'} disabled={!!cargando}>Buscar en registros</Btn>
        <Btn size="sm" variant="blue" icon={<Globe size={12} />} onClick={() => buscar(true)} loading={cargando === 'vivo'} disabled={!!cargando}>Buscar en todas las OLTs (en vivo)</Btn>
      </div>
      {cargando === 'vivo' && <div style={{ fontSize: 11, color: 'var(--txt-3)' }}>Consultando cada OLT por SSH, puede tardar un poco…</div>}
      {error && <div role="alert" style={{ fontSize: 12, color: 'var(--red)', background: 'var(--red-bg)', borderRadius: 6, padding: '8px 10px' }}>{error}</div>}
      {res && (
        <div>
          <div style={{ fontSize: 11, color: 'var(--txt-3)', marginBottom: 4 }}>{res.resultados.length} resultado(s)</div>
          {res.resultados.map((r, i) => (
            <button key={`${r.fuente}-${r.oltId}-${r.puerto}-${r.onuId}-${i}`} onClick={() => onElegir(r)}
              style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', textAlign: 'left', padding: '6px 8px', borderBottom: '1px solid var(--border)', background: 'transparent', cursor: 'pointer', fontSize: 12, color: 'var(--txt-2)', flexWrap: 'wrap' }}>
              <span style={{ fontWeight: 600, color: 'var(--txt)' }}>{r.oltNombre || '—'}{r.oltId !== oltActual ? ' ↗' : ''}</span>
              <span style={{ fontFamily: 'var(--font-mono)' }}>{r.puerto}:{r.onuId}</span>
              <span>{r.nombre || 'Sin nombre'}</span>
              <span style={{ fontFamily: 'var(--font-mono)', color: 'var(--txt-3)' }}>{r.serie || '—'}</span>
              {r.estado && <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 600 }}>{r.estado}</span>}
              <span style={{ marginLeft: 'auto', fontSize: 11, color: r.fuente === 'olt' ? 'var(--blue)' : 'var(--txt-3)' }}>{r.fuente === 'olt' ? 'OLT en vivo' : 'Registrada'}</span>
            </button>
          ))}
          {res.resultados.length === 0 && <div style={{ fontSize: 12, color: 'var(--txt-3)' }}>{res.vivo ? 'Ninguna OLT tiene esa MAC en su tabla.' : 'Ninguna ONU registrada tiene esa MAC. Prueba la búsqueda en vivo.'}</div>}
          {(res.errores || []).map((e, i) => <div key={i} style={{ fontSize: 11, color: 'var(--txt-3)', marginTop: 2 }}>{e.oltNombre}: {e.error}</div>)}
        </div>
      )}
    </Card>
  );
}
