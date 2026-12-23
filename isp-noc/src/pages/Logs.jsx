import React, { useState, useEffect, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { logsApi } from '../services/api';
import { Badge, Spinner, Card, Empty } from '../components/ui';

const ACCION_COLOR = {
  LOGIN:                    'green',
  LOGIN_FALLIDO:            'red',
  LOGOUT:                   'gray',
  CERRAR_SESION_FORZADO: 'red',
  CREAR_USUARIO:            'blue',
  ACTUALIZAR_UBICACION_CONTRATO: 'blue',
  GUARDAR_WAN_CONTRATO:     'blue',
  PONER_WAN_NOC:            'blue',
  IMPORTAR_CONTRATOS_EXCEL: 'yellow',
  IMPORTAR_ORDENES_EXCEL:   'yellow',
};

// Nombres legibles de las acciones (si falta una, se muestra el código)
const ACCION_LABEL = {
  LOGIN:                    'Inició sesión',
  LOGIN_FALLIDO:            'Intento de sesión fallido',
  LOGOUT:                   'Cerró sesión',
  CERRAR_SESION_FORZADO:    'Sesión cerrada a la fuerza',
  CREAR_USUARIO:            'Creó usuario',
  CREAR_ORDEN:              'Creó orden',
  ASIGNAR_TECNICO:          'Asignó técnico',
  REASIGNAR_TECNICO_ORDEN:  'Reasignó técnico',
  LIBERAR_ORDEN:            'Liberó orden',
  PONER_WAN_NOC:            'Puso WAN (NOC)',
  NOC_COMPLETAR_ORDEN:      'Completó orden (NOC)',
  CAMBIAR_ESTADO_ORDEN:     'Cambió estado de orden',
  ELIMINAR_ORDEN:           'Eliminó orden',
  RESTAURAR_ORDEN:          'Restauró orden',
  GUARDAR_WAN_CONTRATO:     'Guardó WAN del contrato',
  ACTUALIZAR_UBICACION_CONTRATO: 'Actualizó ubicación del contrato',
  IMPORTAR_CONTRATOS_EXCEL: 'Importó contratos (Excel)',
  IMPORTAR_ORDENES_EXCEL:   'Importó órdenes (Excel)',
  ONU_REINGRESO:            'Reingreso de ONU',
};
const accionLabel = (a) => ACCION_LABEL[a] || a;

const fmtFecha = (fecha) => {
  if (!fecha) return '—';
  const d = new Date(fecha);
  return d.toLocaleString('es-PE', {
    day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
};

const ROL_COLOR = {
  SUPERADMIN:   'red',
  OPERADOR_NOC: 'blue',
  ADMIN:        'yellow',
  TECNICO:      'green',
  SECRETARIA:   'gray',
  GERENTE:      'blue',
};

// Día de hoy en Perú (UTC-5), "YYYY-MM-DD", con `restar` días atrás
const diaPeru = (restar = 0) =>
  new Date(Date.now() - 5 * 3600_000 - restar * 86400_000).toISOString().slice(0, 10);

// Resalta (mark) el texto buscado dentro de un texto
function Resaltado({ texto, q }) {
  const t = String(texto ?? '');
  const buscado = (q || '').trim();
  if (!buscado) return <>{t}</>;
  const partes = t.split(new RegExp(`(${buscado.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'i'));
  return (
    <>
      {partes.map((p, i) => p.toLowerCase() === buscado.toLowerCase()
        ? <mark key={i} style={{ background: '#FDE68A', color: '#1F2937', borderRadius: 2, padding: '0 1px' }}>{p}</mark>
        : <React.Fragment key={i}>{p}</React.Fragment>)}
    </>
  );
}

const valorTexto = (v) => (v !== null && typeof v === 'object' ? JSON.stringify(v) : String(v));

// Resumen legible de los detalles. Para los logs de WAN va primero "IP · Máscara · Gateway".
function resumenDetalles(accion, detalles) {
  if (detalles === null || detalles === undefined) return '';
  if (typeof detalles !== 'object') return String(detalles);
  const resto = { ...detalles };
  const partes = [];
  if (accion === 'PONER_WAN_NOC' || accion === 'GUARDAR_WAN_CONTRATO') {
    const ipWan = resto.ipWan ?? resto.ip;
    if (ipWan) partes.push(`IP ${ipWan}`);
    if (resto.mascara) partes.push(`Máscara ${resto.mascara}`);
    if (resto.gateway) partes.push(`Gateway ${resto.gateway}`);
    delete resto.ipWan; delete resto.ip; delete resto.mascara; delete resto.gateway;
  }
  Object.entries(resto).forEach(([k, v]) => {
    if (v === null || v === undefined || v === '') return;
    partes.push(`${k}: ${valorTexto(v)}`);
  });
  return partes.join(' · ');
}

function DetallesCell({ accion, detalles, q }) {
  const [expandido, setExpandido] = React.useState(false);
  const texto = JSON.stringify(detalles, null, 2);
  const resumen = resumenDetalles(accion, detalles);

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 6 }}>
        <span style={{ fontFamily: 'monospace', fontSize: 11, color: 'var(--txt-2)', whiteSpace: 'normal', wordBreak: 'break-word', maxWidth: 360 }}>
          <Resaltado texto={resumen} q={q} />
        </span>
        <button onClick={() => setExpandido(e => !e)} style={{
          flexShrink: 0, padding: '1px 6px', borderRadius: 4, fontSize: 10,
          border: '1px solid var(--border-2)', background: 'transparent',
          color: 'var(--txt-3)', cursor: 'pointer', whiteSpace: 'nowrap',
        }}>
          {expandido ? 'cerrar' : 'ver JSON'}
        </button>
      </div>
      {expandido && (
        <pre style={{
          marginTop: 6, padding: '8px 10px',
          background: 'var(--bg-3)', border: '1px solid var(--border)',
          borderRadius: 6, fontSize: 10, fontFamily: 'monospace',
          color: 'var(--txt-2)', whiteSpace: 'pre-wrap', wordBreak: 'break-all',
          maxWidth: 360, position: 'relative', zIndex: 10,
        }}>
          {texto}
        </pre>
      )}
    </div>
  );
}

export default function LogsPage() {
  const [page,      setPage]      = useState(1);
  const [limit,     setLimit]     = useState(50);
  const [qInput,    setQInput]    = useState('');
  const [q,         setQ]         = useState('');
  const [accion,    setAccion]    = useState('');
  const [usuarioId, setUsuarioId] = useState('');
  const [ip,        setIp]        = useState('');
  const [desde,     setDesde]     = useState('');
  const [hasta,     setHasta]     = useState('');
  const [exportando, setExportando] = useState(false);

  // Buscador: espera 400 ms después de escribir (Enter busca de una vez)
  useEffect(() => {
    const t = setTimeout(() => { setQ(qInput.trim()); setPage(1); }, 400);
    return () => clearTimeout(t);
  }, [qInput]);

  const { data: stats } = useQuery({
    queryKey: ['logs-stats'],
    queryFn:  () => logsApi.stats().then(r => r.data),
    refetchInterval: 30000,
  });

  const { data: opciones } = useQuery({
    queryKey: ['logs-opciones'],
    queryFn:  () => logsApi.opciones().then(r => r.data),
    staleTime: 60000,
  });

  // La coma al final hace que el servidor compare la acción exacta (sin ella busca "contiene")
  const filtros = useMemo(() => ({
    q, ip, desde, hasta, usuarioId,
    accion: accion ? `${accion},` : '',
  }), [q, ip, desde, hasta, usuarioId, accion]);

  const { data, isLoading } = useQuery({
    queryKey: ['logs', page, limit, filtros],
    queryFn:  () => logsApi.listar({ page, limit, ...filtros }).then(r => r.data),
    keepPreviousData: true,
  });

  const logs       = data?.data        || [];
  const total      = data?.total       || 0;
  const totalPages = data?.totalPages  || 1;
  const hayOrden   = logs.some(l => l.orden);

  const inputStyle = {
    height: 34, padding: '0 10px',
    background: 'var(--bg-3)', border: '1px solid var(--border-2)',
    borderRadius: 7, color: 'var(--txt)', fontSize: 12, outline: 'none',
  };
  const botonStyle = {
    height: 34, padding: '0 12px', borderRadius: 7, border: '1px solid var(--border-2)',
    background: 'transparent', color: 'var(--txt-3)', fontSize: 12, cursor: 'pointer', whiteSpace: 'nowrap',
  };

  const cambiar = (setter) => (e) => { setter(e.target.value); setPage(1); };
  const rango = (dias) => { setDesde(diaPeru(dias)); setHasta(diaPeru(0)); setPage(1); };
  const limpiar = () => {
    setQInput(''); setQ(''); setAccion(''); setUsuarioId(''); setIp(''); setDesde(''); setHasta(''); setPage(1);
  };
  const hayFiltros = qInput || q || accion || usuarioId || ip || desde || hasta;

  const exportar = async () => {
    setExportando(true);
    try {
      const r = await logsApi.exportar(filtros);
      const url = URL.createObjectURL(r.data);
      const a = document.createElement('a');
      a.href = url;
      a.download = `logs_${diaPeru(0)}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      alert('No se pudo exportar los logs');
    } finally {
      setExportando(false);
    }
  };

  return (
    <div style={{ padding: 24 }} className="animate-fade">

      {/* ── Header ── */}
      <div style={{ marginBottom: 20 }}>
        <h1 style={{ fontSize: 22, fontWeight: 800, color: 'var(--txt)', letterSpacing: '-0.02em', marginBottom: 4 }}>
          Logs de Actividad
        </h1>
        <p style={{ fontSize: 13, color: 'var(--txt-3)' }}>
          Registro de acciones, conexiones e IPs del sistema
        </p>
      </div>

      {/* ── Stats cards ── */}
      {stats && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 12, marginBottom: 20 }}>
          <StatCard label="Acciones hoy"    value={stats.hoy.total}     color="#3B9FD4" />
          <StatCard label="Logins hoy"      value={stats.hoy.logins}    color="#16A34A" />
          <StatCard label="IPs únicas hoy"  value={stats.hoy.ipsUnicas} color="#D97706" />
          <StatCard label="IPs esta semana" value={stats.semana.ipsUnicas} color="#7C3AED" />
        </div>
      )}


      {/* ── Buscador y filtros ── */}
      <Card style={{ marginBottom: 16, padding: '12px 16px' }}>
        <input
          style={{ ...inputStyle, width: '100%', height: 42, fontSize: 14, marginBottom: 10, boxSizing: 'border-box' }}
          placeholder="Buscar IP, contrato, cliente, N° de orden, usuario, serie…"
          value={qInput}
          onChange={e => setQInput(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') { setQ(qInput.trim()); setPage(1); } }}
        />
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <select style={{ ...inputStyle, width: 200 }} value={accion} onChange={cambiar(setAccion)} title="Acción">
            <option value="">Todas las acciones</option>
            {(opciones?.acciones || []).map(a => (
              <option key={a.accion} value={a.accion}>{accionLabel(a.accion)} ({a.cantidad})</option>
            ))}
          </select>
          <select style={{ ...inputStyle, width: 200 }} value={usuarioId} onChange={cambiar(setUsuarioId)} title="Usuario">
            <option value="">Todos los usuarios</option>
            {(opciones?.usuarios || []).map(u => (
              <option key={u.id} value={u.id}>{u.nombre} {u.apellido} · {u.rol}</option>
            ))}
          </select>
          <input style={{ ...inputStyle, width: 130 }} type="date" title="Desde" value={desde} onChange={cambiar(setDesde)} />
          <input style={{ ...inputStyle, width: 130 }} type="date" title="Hasta" value={hasta} onChange={cambiar(setHasta)} />
          <button style={botonStyle} onClick={() => rango(0)}>Hoy</button>
          <button style={botonStyle} onClick={() => rango(7)}>7 días</button>
          <button style={botonStyle} onClick={() => rango(30)}>30 días</button>
          <input style={{ ...inputStyle, width: 190 }} placeholder="IP de origen (desde dónde se conectó)" title="IP de origen (desde dónde se conectó)" value={ip} onChange={cambiar(setIp)} />
          <button onClick={limpiar} style={{ ...botonStyle, padding: '0 14px', opacity: hayFiltros ? 1 : 0.6 }}>
            Limpiar
          </button>
          <button onClick={exportar} disabled={exportando || total === 0} style={{ ...botonStyle, opacity: (exportando || total === 0) ? 0.5 : 1 }}>
            {exportando ? 'Exportando…' : 'Exportar CSV'}
          </button>
          <span style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: 'var(--txt-3)' }}>
            {total.toLocaleString()} registros
            <select style={{ ...inputStyle, height: 28, width: 90 }} value={limit} onChange={e => { setLimit(Number(e.target.value)); setPage(1); }} title="Registros por página">
              <option value={15}>15 / pág.</option>
              <option value={50}>50 / pág.</option>
              <option value={100}>100 / pág.</option>
            </select>
          </span>
        </div>
      </Card>

      {/* ── Tabla logs ── */}
      <Card style={{ padding: 0, overflow: 'hidden' }}>
        {isLoading ? (
          <div style={{ display: 'flex', justifyContent: 'center', padding: 48 }}><Spinner size={28} /></div>
        ) : logs.length === 0 ? (
          <Empty icon="📋" title={q ? `Sin resultados para «${q}»` : 'Sin logs'} subtitle="No hay registros para los filtros seleccionados" />
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead>
                <tr style={{ background: 'var(--bg-3)' }}>
                  {['Fecha', 'Usuario', 'Rol', 'Acción', ...(hayOrden ? ['Orden'] : []), 'IP', 'Detalles'].map(h => (
                    <th key={h} style={{ padding: '10px 14px', textAlign: 'left', color: 'var(--txt-3)', fontWeight: 600, fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.05em', borderBottom: '1px solid var(--border)', whiteSpace: 'nowrap' }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {logs.map((log, i) => (
                  <tr key={log.id || i} style={{ borderBottom: '1px solid var(--border)', transition: 'background .1s' }}
                    onMouseEnter={e => e.currentTarget.style.background = 'var(--bg-3)'}
                    onMouseLeave={e => e.currentTarget.style.background = 'transparent'}>
                    <td style={{ padding: '10px 14px', fontSize: 11, color: 'var(--txt-3)', whiteSpace: 'nowrap' }}>
                      {fmtFecha(log.createdAt)}
                    </td>
                    <td style={{ padding: '10px 14px' }}>
                      {log.usuario ? (
                        <div>
                          <div style={{ fontWeight: 600, fontSize: 12, color: 'var(--txt)' }}>
                            {log.usuario.nombre} {log.usuario.apellido}
                          </div>
                          <div style={{ fontSize: 11, color: 'var(--txt-3)' }}>{log.usuario.email}</div>
                          {log.usuario.sede && (
                            <div style={{ fontSize: 10, color: 'var(--txt-3)' }}>{log.usuario.sede.nombre}</div>
                          )}
                        </div>
                      ) : (
                        <span style={{ color: 'var(--txt-3)', fontStyle: 'italic', fontSize: 12 }}>Sistema</span>
                      )}
                    </td>
                    <td style={{ padding: '10px 14px' }}>
                      {log.usuario?.rol && (
                        <Badge color={ROL_COLOR[log.usuario.rol] || 'gray'}>{log.usuario.rol}</Badge>
                      )}
                    </td>
                    <td style={{ padding: '10px 14px' }}>
                      <Badge color={ACCION_COLOR[log.accion] || 'gray'}>{accionLabel(log.accion)}</Badge>
                      {ACCION_LABEL[log.accion] && (
                        <div style={{ fontSize: 9, fontFamily: 'monospace', color: 'var(--txt-3)', marginTop: 2 }}>{log.accion}</div>
                      )}
                    </td>
                    {hayOrden && (
                      <td style={{ padding: '10px 14px', fontSize: 12 }}>
                        {log.orden ? (
                          <div>
                            <div style={{ fontWeight: 600, color: 'var(--txt)' }}><Resaltado texto={'N° ' + log.orden.nServicio} q={q} /></div>
                            <div style={{ fontSize: 11, color: 'var(--txt-2)' }}><Resaltado texto={log.orden.abonado} q={q} /></div>
                            {log.orden.sede && <div style={{ fontSize: 10, color: 'var(--txt-3)' }}>{log.orden.sede}</div>}
                          </div>
                        ) : '—'}
                      </td>
                    )}
                    <td style={{ padding: '10px 14px', fontFamily: 'monospace', fontSize: 12, color: 'var(--txt-2)' }}>
                      {log.ip ? <Resaltado texto={log.ip} q={q} /> : '—'}
                    </td>
                    <td style={{ padding: '10px 14px', fontSize: 11, color: 'var(--txt-3)', maxWidth: 380 }}>
                      {log.detalles ? (
                        <DetallesCell accion={log.accion} detalles={log.detalles} q={q} />
                      ) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Paginación */}
        {totalPages > 1 && (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 16px', borderTop: '1px solid var(--border)', flexWrap: 'wrap', gap: 8 }}>
            <span style={{ fontSize: 12, color: 'var(--txt-3)' }}>
              Página {page} de {totalPages}
            </span>
            <div style={{ display: 'flex', gap: 4 }}>
              <PagBtn onClick={() => setPage(1)}       disabled={page <= 1}>«</PagBtn>
              <PagBtn onClick={() => setPage(p => p - 1)} disabled={page <= 1}>‹</PagBtn>
              <PagBtn onClick={() => setPage(p => p + 1)} disabled={page >= totalPages}>›</PagBtn>
              <PagBtn onClick={() => setPage(totalPages)} disabled={page >= totalPages}>»</PagBtn>
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}

function StatCard({ label, value, color }) {
  return (
    <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: 12, padding: '14px 16px', borderLeft: `3px solid ${color}` }}>
      <div style={{ fontSize: 11, color: 'var(--txt-3)', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 6 }}>{label}</div>
      <div style={{ fontSize: 28, fontWeight: 800, color, fontFamily: 'var(--font-display)' }}>{value ?? '—'}</div>
    </div>
  );
}

function PagBtn({ children, onClick, disabled }) {
  return (
    <button onClick={onClick} disabled={disabled} style={{
      width: 30, height: 30, borderRadius: 6,
      border: '1px solid var(--border)', background: 'transparent',
      color: 'var(--txt)', cursor: disabled ? 'default' : 'pointer',
      opacity: disabled ? 0.4 : 1, fontSize: 14,
    }}>{children}</button>
  );
}