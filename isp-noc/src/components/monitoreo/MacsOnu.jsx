import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Copy, ChevronDown, ChevronRight } from 'lucide-react';
import { monitoreoApi } from '../../services/api';
import { Btn, Modal, Spinner } from '../ui';

export const copiarTexto = (t) =>
  navigator.clipboard?.writeText(t).then(() => toast.success('Copiado'), () => toast.error('No se pudo copiar'));

const mono = { fontFamily: 'var(--font-mono)', fontSize: 12 };

function FilaMac({ etiqueta, valor, nota }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
      <span style={{ color: 'var(--txt-3)', minWidth: 190 }}>{etiqueta}</span>
      {valor ? (
        <>
          <b style={{ ...mono, color: 'var(--txt)' }}>{valor}</b>
          <button title="Copiar" aria-label="Copiar" onClick={() => copiarTexto(valor)} style={{ display: 'inline-flex', padding: 3, borderRadius: 4, cursor: 'pointer', border: '1px solid var(--border-2)', background: 'transparent', color: 'var(--txt-3)' }}><Copy size={11} /></button>
        </>
      ) : <span style={{ color: 'var(--txt-3)' }}>No disponible</span>}
      {nota}
    </div>
  );
}

// Modal con la MAC de la ONU y las MAC de los equipos detrás de ella (consulta en vivo a la OLT por SSH)
export default function MacsOnu({ oltId, onu, onCerrar }) {
  const [datos, setDatos] = useState(null);
  const [error, setError] = useState('');
  const [cargando, setCargando] = useState(true);
  const [verCruda, setVerCruda] = useState(false);

  useEffect(() => {
    let vivo = true;
    const [, slot, puerto] = onu.puertoId.split('/');
    monitoreoApi.macsOnu(oltId, slot, puerto, onu.onuId)
      .then(r => { if (vivo) setDatos(r.data); })
      .catch(e => { if (vivo) setError(e.response?.data?.error || 'No se pudieron leer las MAC de la OLT'); })
      .finally(() => { if (vivo) setCargando(false); });
    return () => { vivo = false; };
  }, [oltId, onu]);

  return (
    <Modal open onClose={onCerrar} title="MAC de la ONU" width={560}>
      <div style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ ...mono, fontSize: 12, color: 'var(--txt-3)' }}>
          {onu.puertoId}:{onu.onuId}{onu.serie ? ` · ${onu.serie}` : ''}{onu.nombre ? ` · ${onu.nombre}` : ''}
        </div>

        {cargando && <div style={{ display: 'flex', alignItems: 'center', gap: 10, color: 'var(--txt-3)', fontSize: 12 }}><Spinner /> Consultando la OLT por SSH…</div>}
        {error && <div role="alert" style={{ fontSize: 12, color: 'var(--red)', background: 'var(--red-bg)', borderRadius: 6, padding: '8px 10px' }}>{error}</div>}

        {datos && (
          <>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <FilaMac etiqueta="MAC registrada (instalación)" valor={datos.macOnu?.registrada} />
              <FilaMac etiqueta="MAC leída de la OLT" valor={datos.macOnu?.olt} />
            </div>

            <div>
              <div style={{ fontSize: 11, color: 'var(--txt-3)', marginBottom: 4 }}>Equipos detrás de la ONU ({datos.macsClientes.length})</div>
              {datos.macsClientes.length === 0 ? (
                <div style={{ fontSize: 12, color: 'var(--txt-3)' }}>La OLT no devolvió MAC de equipos para esta ONU.</div>
              ) : (
                <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                  <thead><tr>
                    {['MAC', 'VLAN', ''].map(h => <th key={h} style={{ textAlign: 'left', padding: '6px 8px', fontSize: 10, color: 'var(--txt-3)', fontFamily: 'var(--font-mono)', textTransform: 'uppercase', borderBottom: '1px solid var(--border)' }}>{h}</th>)}
                  </tr></thead>
                  <tbody>
                    {datos.macsClientes.map(m => (
                      <tr key={m.mac}>
                        <td style={{ ...mono, padding: '6px 8px', borderBottom: '1px solid var(--border)' }}>{m.macLegible}</td>
                        <td style={{ ...mono, padding: '6px 8px', borderBottom: '1px solid var(--border)' }}>{m.vlan ?? '—'}</td>
                        <td style={{ padding: '6px 8px', borderBottom: '1px solid var(--border)', textAlign: 'right' }}>
                          <button title="Copiar MAC" aria-label="Copiar MAC" onClick={() => copiarTexto(m.macLegible)} style={{ display: 'inline-flex', padding: 3, borderRadius: 4, cursor: 'pointer', border: '1px solid var(--border-2)', background: 'transparent', color: 'var(--txt-3)' }}><Copy size={11} /></button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            <div>
              <button onClick={() => setVerCruda(v => !v)} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, color: 'var(--txt-3)', background: 'transparent', cursor: 'pointer' }}>
                {verCruda ? <ChevronDown size={13} /> : <ChevronRight size={13} />} Ver salida de la OLT
              </button>
              {verCruda && (
                <pre style={{ ...mono, margin: '6px 0 0', padding: 10, background: '#0b0f14', color: '#c9d1d9', borderRadius: 6, maxHeight: 260, overflow: 'auto', whiteSpace: 'pre-wrap' }}>
{`# MACs de equipos\n${datos.salidaCruda?.clientes || '(vacío)'}\n\n# MAC de la ONU\n${datos.salidaCruda?.onu || '(vacío)'}`}
                </pre>
              )}
            </div>
          </>
        )}
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}><Btn variant="ghost" size="sm" onClick={onCerrar}>Cerrar</Btn></div>
      </div>
    </Modal>
  );
}
