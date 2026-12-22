import React, { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { AlertTriangle, Copy, Trash2 } from 'lucide-react';
import { monitoreoApi } from '../../services/api';
import { Btn, Modal, Select, Spinner, Empty } from '../ui';
import { fechaHoraPeru } from '../../utils/monitoreo';
import { copiarTexto } from './MacsOnu';

const mono = { fontFamily: 'var(--font-mono)', fontSize: 12 };
const AMBAR = 'var(--yellow)';
const HORAS = [24, 42, 72, 120, 168];

const clave = (i) => `${i.oltId}|${i.puerto}|${i.onuId}`;
const tiempoCaida = (h) => (h >= 48 ? `hace ${Math.floor(h / 24)} días` : `hace ${h} h`);
const ordenPuerto = (a, b) => a.localeCompare(b, undefined, { numeric: true });

// Modo manual (oltId): vista previa de la OLT → elegir → confirmar.
// Modo propuesta (propuesta): lista del aviso automático → "Autorizar y borrar" o "Rechazar".
export default function LimpiezaOnus({ oltId, oltNombre, propuesta, horasInicial = 42, onCerrar }) {
  const qc = useQueryClient();
  const esPropuesta = !!propuesta;
  const [tab, setTab] = useState('limpiar');
  const [horas, setHoras] = useState(esPropuesta ? propuesta.horasMin : horasInicial);
  const [items, setItems] = useState(esPropuesta ? (propuesta.items || []) : []);
  const [sel, setSel] = useState(() => new Set(esPropuesta ? (propuesta.items || []).filter(i => !i.sobreUmbral).map(clave) : []));
  const [cargando, setCargando] = useState(!esPropuesta);
  const [error, setError] = useState('');
  const [confirmando, setConfirmando] = useState(false);
  const [trabajando, setTrabajando] = useState(false);
  const [resultado, setResultado] = useState(null);

  // Vista previa (solo manual)
  useEffect(() => {
    if (esPropuesta) return undefined;
    let vivo = true;
    setCargando(true); setError(''); setConfirmando(false);
    monitoreoApi.limpiezaVistaPrevia(oltId, horas)
      .then(r => {
        if (!vivo) return;
        const lista = r.data.olts.flatMap(o => o.candidatas.map(c => ({ ...c, oltId: o.oltId, oltNombre: o.oltNombre })));
        setItems(lista);
        setSel(new Set(lista.filter(i => !i.sobreUmbral).map(clave)));
      })
      .catch(e => { if (vivo) setError(e.response?.data?.error || 'No se pudo calcular la vista previa'); })
      .finally(() => { if (vivo) setCargando(false); });
    return () => { vivo = false; };
  }, [esPropuesta, oltId, horas]);

  // Agrupado: OLT → puerto → ONUs
  const grupos = useMemo(() => {
    const m = new Map();
    for (const i of items) {
      const k = `${i.oltId}|${i.puerto}`;
      if (!m.has(k)) m.set(k, { k, oltNombre: i.oltNombre, puerto: i.puerto, sobre: false, onus: [] });
      const g = m.get(k);
      g.onus.push(i);
      if (i.sobreUmbral) g.sobre = true;
    }
    return [...m.values()].sort((a, b) => (a.oltNombre || '').localeCompare(b.oltNombre || '') || ordenPuerto(a.puerto, b.puerto));
  }, [items]);
  const variasOlts = new Set(items.map(i => i.oltId)).size > 1;

  const alternar = (i) => setSel(prev => { const n = new Set(prev); const k = clave(i); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const alternarPuerto = (g) => setSel(prev => {
    const n = new Set(prev);
    const todas = g.onus.every(o => n.has(clave(o)));
    for (const o of g.onus) { if (todas) n.delete(clave(o)); else n.add(clave(o)); }
    return n;
  });
  const marcarTodo = (v) => setSel(v ? new Set(items.map(clave)) : new Set());
  const nSel = items.filter(i => sel.has(clave(i))).length;

  const refrescar = () => {
    for (const k of ['monitoreo-estado-actual', 'snmp-arbol', 'snmp-puerto', 'limpieza-propuesta', 'limpieza-historial']) qc.invalidateQueries({ queryKey: [k] });
  };

  const borrar = async () => {
    const seleccion = items.filter(i => sel.has(clave(i))).map(i => ({ oltId: i.oltId, puerto: i.puerto, onuId: i.onuId }));
    setTrabajando(true); setError('');
    try {
      const r = esPropuesta
        ? await monitoreoApi.limpiezaAutorizar(propuesta.id, seleccion)
        : await monitoreoApi.limpiezaEjecutar(seleccion, horas);
      setResultado(r.data); setConfirmando(false);
      toast.success(`Limpieza lista: ${r.data.borradas} borradas, ${r.data.omitidas} omitidas, ${r.data.errores} con error`);
      refrescar();
    } catch (e) {
      setConfirmando(false);
      setError(e.response?.data?.error || (e.code === 'ECONNABORTED' ? 'La limpieza tardó demasiado. Revisa el historial para ver qué se alcanzó a borrar.' : 'No se pudo ejecutar la limpieza'));
      refrescar();
    } finally { setTrabajando(false); }
  };

  const rechazar = async () => {
    setTrabajando(true);
    try {
      await monitoreoApi.limpiezaRechazar(propuesta.id);
      toast.success('Propuesta rechazada');
      refrescar(); onCerrar();
    } catch (e) { setError(e.response?.data?.error || 'No se pudo rechazar la propuesta'); }
    finally { setTrabajando(false); }
  };

  const tabBtn = (k, label) => (
    <button key={k} onClick={() => setTab(k)} style={{
      padding: '6px 12px', fontSize: 12, fontWeight: 600, cursor: 'pointer', background: 'transparent', border: 'none',
      borderBottom: `2px solid ${tab === k ? 'var(--accent)' : 'transparent'}`, color: tab === k ? 'var(--accent)' : 'var(--txt-3)',
    }}>{label}</button>
  );

  return (
    <Modal open onClose={trabajando ? () => {} : onCerrar} title={esPropuesta ? 'Limpieza de ONUs pendiente de autorizar' : `Limpiar ONUs caídas${oltNombre ? ` · ${oltNombre}` : ''}`} width={760}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', gap: 2, borderBottom: '1px solid var(--border)' }}>
          {tabBtn('limpiar', esPropuesta ? 'Propuesta' : 'Limpiar')}{tabBtn('historial', 'Historial de limpiezas')}
        </div>

        {tab === 'historial' && <Historial oltId={esPropuesta ? null : oltId} />}

        {tab === 'limpiar' && resultado && <Resultado r={resultado} onCerrar={onCerrar} />}

        {tab === 'limpiar' && !resultado && (
          <>
            {esPropuesta ? (
              <div style={{ fontSize: 12, color: 'var(--txt-2)' }}>
                Aviso generado el {fechaHoraPeru(propuesta.createdAt)}: ONUs caídas más de {propuesta.horasMin} h. Revisa la lista; al autorizar se vuelve a
                comprobar cada ONU en la OLT y solo se borran las que siguen caídas.
              </div>
            ) : (
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 12, color: 'var(--txt-2)', flexWrap: 'wrap' }}>
                <span>ONUs caídas (LOS, DyingGasp u OffLine) desde hace más de</span>
                <div style={{ width: 110 }}>
                  <Select aria-label="Horas caída" value={horas} onChange={e => setHoras(Number(e.target.value))} style={{ padding: '4px 8px', fontSize: 12 }}>
                    {[...new Set([...HORAS, horas])].sort((a, b) => a - b).map(h => <option key={h} value={h}>{h} horas</option>)}
                  </Select>
                </div>
              </div>
            )}

            {cargando && <div style={{ display: 'flex', alignItems: 'center', gap: 10, color: 'var(--txt-3)', fontSize: 12 }}><Spinner /> Calculando…</div>}
            {error && <div role="alert" style={{ fontSize: 12, color: 'var(--red)', background: 'var(--red-bg)', borderRadius: 6, padding: '8px 10px' }}>{error}</div>}
            {!cargando && !items.length && !error && <Empty title="No hay ONUs para limpiar" subtitle={`Ninguna lleva más de ${horas} horas caída.`} />}

            {!cargando && items.length > 0 && (
              <>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 12, flexWrap: 'wrap' }}>
                  <button className="mo-link" onClick={() => marcarTodo(true)}>Marcar todo</button>
                  <button className="mo-link" onClick={() => marcarTodo(false)}>Desmarcar todo</button>
                  <span style={{ marginLeft: 'auto', color: 'var(--txt-3)' }}>{nSel} de {items.length} seleccionadas</span>
                </div>
                <div style={{ maxHeight: '44vh', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {grupos.map(g => (
                    <div key={g.k} style={{ border: `1px solid ${g.sobre ? AMBAR : 'var(--border)'}`, borderRadius: 8, background: g.sobre ? 'var(--yellow-bg)' : 'transparent' }}>
                      <label style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 10px', cursor: 'pointer', fontSize: 12, fontWeight: 700, color: 'var(--txt)' }}>
                        <input type="checkbox" checked={g.onus.every(o => sel.has(clave(o)))} onChange={() => alternarPuerto(g)} />
                        <span style={mono}>{variasOlts || esPropuesta ? `${g.oltNombre} · ` : ''}Puerto {g.puerto}</span>
                        <span style={{ fontWeight: 400, color: 'var(--txt-3)' }}>({g.onus.length})</span>
                      </label>
                      {g.sobre && (
                        <div style={{ display: 'flex', gap: 6, alignItems: 'flex-start', padding: '0 10px 6px', fontSize: 11, color: AMBAR }}>
                          <AlertTriangle size={13} style={{ flexShrink: 0, marginTop: 1 }} />
                          Más de la mitad del puerto está caído: puede ser una falla, no clientes retirados.
                        </div>
                      )}
                      {g.onus.map(o => (
                        <label key={clave(o)} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '4px 10px 4px 28px', cursor: 'pointer', fontSize: 12, borderTop: '1px solid var(--border)', flexWrap: 'wrap' }}>
                          <input type="checkbox" checked={sel.has(clave(o))} onChange={() => alternar(o)} />
                          <span style={{ ...mono, minWidth: 34 }}>{o.onuId}</span>
                          <span style={{ flex: '1 1 150px', minWidth: 0, color: 'var(--txt)' }}>{o.nombre || 'sin nombre'}</span>
                          <span style={{ ...mono, color: 'var(--txt-3)' }}>{o.serie || '—'}</span>
                          <span style={{ ...mono, color: o.estado === 'DyingGasp' ? 'var(--yellow)' : 'var(--red)', fontWeight: 600 }}>{o.estado}</span>
                          <span style={{ color: 'var(--txt-3)', minWidth: 80, textAlign: 'right' }}>{tiempoCaida(o.horasCaida)}</span>
                        </label>
                      ))}
                    </div>
                  ))}
                </div>

                {confirmando ? (
                  <div style={{ border: '1px solid var(--red)', background: 'var(--red-bg)', borderRadius: 8, padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <div style={{ fontSize: 13, color: 'var(--txt)', fontWeight: 600 }}>¿Borrar {nSel} ONUs de la OLT?</div>
                    <div style={{ fontSize: 12, color: 'var(--txt-2)' }}>Se eliminarán de la OLT. Se guarda un respaldo de cada una.</div>
                    <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                      <Btn variant="ghost" size="sm" onClick={() => setConfirmando(false)} disabled={trabajando}>Cancelar</Btn>
                      <Btn variant="danger" size="sm" icon={<Trash2 size={13} />} onClick={borrar} loading={trabajando}>Sí, borrar</Btn>
                    </div>
                    {trabajando && <div style={{ fontSize: 11, color: 'var(--txt-3)' }}>Trabajando en la OLT, puede tardar varios minutos. No cierres esta ventana.</div>}
                  </div>
                ) : (
                  <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                    {esPropuesta && <Btn variant="ghost" onClick={rechazar} disabled={trabajando}>Rechazar</Btn>}
                    <Btn variant="danger" icon={<Trash2 size={13} />} disabled={!nSel || trabajando} onClick={() => setConfirmando(true)}>
                      {esPropuesta ? `Autorizar y borrar ${nSel} ONUs` : `Borrar ${nSel} ONUs de la OLT`}
                    </Btn>
                  </div>
                )}
              </>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}

function Resultado({ r, onCerrar }) {
  const color = { borrada: 'var(--green)', omitida: 'var(--yellow)', error: 'var(--red)' };
  const texto = { borrada: 'Borrada', omitida: 'Omitida', error: 'Error' };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ fontSize: 13, color: 'var(--txt)', fontWeight: 600 }}>
        {r.borradas} borradas · {r.omitidas} omitidas · {r.errores} con error
      </div>
      <div style={{ maxHeight: '44vh', overflowY: 'auto' }}>
        {r.detalle.map((d, i) => (
          <div key={i} style={{ display: 'flex', gap: 8, fontSize: 12, padding: '4px 0', borderBottom: '1px solid var(--border)', flexWrap: 'wrap' }}>
            <b style={{ color: color[d.estado], minWidth: 62 }}>{texto[d.estado]}</b>
            <span style={mono}>{d.puerto}:{d.onuId}</span>
            <span style={{ color: 'var(--txt)' }}>{d.nombre || 'sin nombre'}</span>
            <span style={{ ...mono, color: 'var(--txt-3)' }}>{d.serie || ''}</span>
            {d.motivo && <span style={{ color: 'var(--txt-3)', flexBasis: '100%', paddingLeft: 70 }}>{d.motivo}</span>}
          </div>
        ))}
      </div>
      <div style={{ display: 'flex', justifyContent: 'flex-end' }}><Btn onClick={onCerrar}>Cerrar</Btn></div>
    </div>
  );
}

function Historial({ oltId }) {
  const [page, setPage] = useState(1);
  const [abierto, setAbierto] = useState(null);
  const { data, isLoading } = useQuery({
    queryKey: ['limpieza-historial', oltId, page],
    queryFn: () => monitoreoApi.limpiezaHistorial({ oltId: oltId || undefined, page }).then(r => r.data),
  });
  if (isLoading) return <Spinner />;
  if (!data?.items.length) return <Empty title="Sin limpiezas todavía" />;
  const paginas = Math.max(1, Math.ceil(data.total / data.limit));
  const th = { textAlign: 'left', padding: '5px 6px', fontSize: 10, color: 'var(--txt-3)', fontFamily: 'var(--font-mono)', textTransform: 'uppercase', borderBottom: '1px solid var(--border)' };
  const td = { padding: '5px 6px', fontSize: 11, borderBottom: '1px solid var(--border)', verticalAlign: 'top' };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ overflow: 'auto', maxHeight: '48vh' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead><tr>{['Fecha', 'OLT', 'Puerto / ONU', 'Nombre · serie', 'Origen', 'Resultado', ''].map(h => <th key={h} style={th}>{h}</th>)}</tr></thead>
          <tbody>
            {data.items.map(f => (
              <React.Fragment key={f.id}>
                <tr>
                  <td style={td}>{fechaHoraPeru(f.createdAt)}</td>
                  <td style={td}>{f.oltNombre}</td>
                  <td style={{ ...td, ...mono, fontSize: 11 }}>{f.puerto}:{f.onuId}</td>
                  <td style={td}>{f.nombre || 'sin nombre'}<div style={{ ...mono, fontSize: 10, color: 'var(--txt-3)' }}>{f.serie || ''}</div></td>
                  <td style={td}>{f.automatica ? 'Automática' : 'Manual'}{f.usuario ? <div style={{ color: 'var(--txt-3)' }}>{f.usuario}</div> : null}</td>
                  <td style={{ ...td, color: f.ok ? 'var(--green)' : 'var(--yellow)' }}>{f.ok ? 'Borrada' : (f.motivo || 'No borrada')}{f.ok && f.motivo ? <div style={{ color: 'var(--yellow)' }}>{f.motivo}</div> : null}</td>
                  <td style={td}>{f.respaldo && <button className="mo-link" onClick={() => setAbierto(abierto === f.id ? null : f.id)}>{abierto === f.id ? 'Ocultar' : 'Ver respaldo'}</button>}</td>
                </tr>
                {abierto === f.id && (
                  <tr><td colSpan={7} style={{ ...td, background: 'var(--bg-2)' }}>
                    <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 4 }}>
                      <Btn size="sm" variant="ghost" icon={<Copy size={11} />} onClick={() => copiarTexto(f.respaldo)}>Copiar</Btn>
                    </div>
                    <pre style={{ ...mono, fontSize: 11, margin: 0, whiteSpace: 'pre-wrap', wordBreak: 'break-all', maxHeight: 220, overflow: 'auto', color: 'var(--txt)' }}>{f.respaldo}</pre>
                  </td></tr>
                )}
              </React.Fragment>
            ))}
          </tbody>
        </table>
      </div>
      {paginas > 1 && (
        <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 8, fontSize: 12, color: 'var(--txt-3)' }}>
          <Btn size="sm" variant="ghost" disabled={page <= 1} onClick={() => setPage(p => p - 1)}>Anterior</Btn>
          Página {page} de {paginas}
          <Btn size="sm" variant="ghost" disabled={page >= paginas} onClick={() => setPage(p => p + 1)}>Siguiente</Btn>
        </div>
      )}
    </div>
  );
}
