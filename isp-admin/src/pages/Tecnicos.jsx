import React, { useState } from 'react';
import ReactDOM from 'react-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { UserPlus, Pencil, Lock, PowerOff, Power, Phone, Mail, MapPin, Car, CreditCard, Package, Wifi, FileDown, FileText, ChevronUp, ArrowLeftRight, Building2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { tecnicosApi, stockApi, sedesApi } from '../services/api';
import { Card, Btn, Modal, Input, Avatar, Spinner, Empty } from '../components/ui';
import { useAuthStore } from '../store/auth.store';
import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { hoyLocal } from '../utils/helpers';

// ─── CSS responsivo ───────────────────────────────────────────
const CSS = `
  .tec-row       { flex-wrap: nowrap; }
  .tec-info-meta { display: flex; }
  .tec-acciones  { flex-direction: row; }

  @media (max-width: 760px) {
    .tec-row {
      flex-wrap: wrap !important;
      gap: 10px !important;
    }
    .tec-info-meta {
      flex-direction: column !important;
      gap: 3px !important;
    }
    .tec-meta-hide {
      display: none !important;
    }
    .tec-acciones {
      width: 100% !important;
      flex-wrap: nowrap !important;
      gap: 4px !important;
      padding-top: 8px !important;
      border-top: 1px solid var(--border) !important;
    }
    .tec-acciones > * {
      flex: 1 !important;
      justify-content: center !important;
      padding-left: 6px !important;
      padding-right: 6px !important;
      font-size: 11px !important;
      min-width: 0 !important;
    }
      .tec-btn-label { display: none !important; }
  }
`;
if (typeof document !== 'undefined' && !document.getElementById('tec-responsive-css')) {
  const s = document.createElement('style');
  s.id = 'tec-responsive-css';
  s.textContent = CSS;
  document.head.appendChild(s);
}


function Badge({ children, color = 'blue' }) {
  const colors = {
    green:  { bg: 'rgba(22,163,74,0.1)',   color: '#16A34A', border: 'rgba(22,163,74,0.2)'   },
    gray:   { bg: 'rgba(100,116,139,0.1)', color: '#64748B', border: 'rgba(100,116,139,0.2)' },
    yellow: { bg: 'rgba(217,119,6,0.1)',   color: '#D97706', border: 'rgba(217,119,6,0.2)'   },
    blue:   { bg: 'rgba(59,159,212,0.1)',  color: '#3B9FD4', border: 'rgba(59,159,212,0.2)'  },
  };
  const s = colors[color] || colors.blue;
  return (
    <span style={{
      display: 'inline-flex', alignItems: 'center',
      padding: '2px 10px', borderRadius: 20,
      fontSize: 11, fontWeight: 600,
      background: s.bg, color: s.color, border: `1px solid ${s.border}`,
    }}>
      {children}
    </span>
  );
}

function SectionLabel({ children }) {
  return (
    <div style={{ fontSize: 10, fontWeight: 700, color: 'var(--txt-3)', letterSpacing: '0.08em', textTransform: 'uppercase', marginBottom: 12, paddingBottom: 8, borderBottom: '1px solid var(--border)' }}>
      {children}
    </div>
  );
}

// Sede de la que viene el material de un técnico que trabaja en más de una sede (la que no es su base, resaltada)
function SedeChip({ nombre, esBase }) {
  if (!nombre) return null;
  return <Badge color={esBase ? 'gray' : 'blue'}>{nombre}</Badge>;
}

// ── Panel Inventario (desglosable, ya no es overlay) ───────────────
function PanelInventario({ tecnico, onClose, onTraspaso }) {
  const [tab, setTab] = useState('stock');
  const [showPdf, setShowPdf] = useState(false);
  const usuarioAuth = useAuthStore(s => s.usuario);

  const { data, isLoading } = useQuery({
    queryKey: ['inventario-tecnico', tecnico?.id],
    queryFn:  () => stockApi.inventarioTecnico(tecnico.id).then(r => r.data),
    enabled:  !!tecnico?.id,
  });

  if (!tecnico) return null;

  const nombre = `${tecnico.usuario?.nombre} ${tecnico.usuario?.apellido}`.trim();

  // ── Stock actual: asignado − consumido ────────────────────
  const stockActual = (data?.asignaciones || []).map(a => {
    const esOnu = (a.categoria || '').toLowerCase().includes('onu') ||
                  (a.categoria || '').toLowerCase().includes('ont') ||
                  (a.nombre    || '').toLowerCase().includes('onu') ||
                  (a.nombre    || '').toLowerCase().includes('ont');

    let gastado, disponible, codigosPon = [];

    if (esOnu) {
      // Para ONUs: si hay unidades con código serial vinculado a este técnico, usar ese conteo.
      // Si la asignación se hizo por cantidad genérica (sin código), no habrá filas en `onus`
      // vinculadas — en ese caso, calcular igual que un producto normal (asignado − consumido).
      const onusDesteProducto = (data?.onus || []).filter(o => o.productoId === a.productoId && (!a.sedeId || !o.sedeId || o.sedeId === a.sedeId));
      if (onusDesteProducto.length > 0) {
        disponible = onusDesteProducto.length;
        gastado    = Math.max(0, Number(a.cantidad) - disponible);
        codigosPon = onusDesteProducto.map(o => o.codigoPon).filter(Boolean);
      } else {
        // gastadoTotal viene del backend ya sumado sin límite (no truncado a 100 registros)
        gastado    = a.gastadoTotal || 0;
        disponible = Math.max(0, Number(a.cantidad) - gastado);
      }
    } else {
      gastado    = a.gastadoTotal || 0;
      disponible = Math.max(0, Number(a.cantidad) - gastado);
    }

    const pct = a.cantidad > 0 ? Math.round((disponible / a.cantidad) * 100) : 0;
    return { ...a, gastado, disponible, pct, codigosPon };
  }).filter(a => a.disponible > 0);

  // ¿Tiene material de más de una sede? Entonces cada fila lleva la sede que lo entregó
  const sedesConMaterial = new Set([...(data?.asignaciones || []).map(a => a.sedeId), ...(data?.onus || []).map(o => o.sedeId)].filter(Boolean));
  const multiSede = sedesConMaterial.size > 1;
  const totalesSede = Object.values(stockActual.reduce((acc, a) => {
    const k = a.sedeId || '—';
    acc[k] = acc[k] || { nombre: a.sedeNombre, esBase: a.esBase, n: 0 };
    acc[k].n += a.disponible;
    return acc;
  }, {}));
  // Acta de entrega: la sede que la imprime solo firma lo que ELLA entregó
  const miSedeId  = ['ADMIN', 'SECRETARIA', 'SUPERVISOR'].includes(usuarioAuth?.rol) ? (usuarioAuth?.sede?.id || usuarioAuth?.sedeId) : null;
  const sedeActa  = miSedeId ? (usuarioAuth?.sede || tecnico.usuario?.sede) : tecnico.usuario?.sede;
  const entregasActa = (data?.historial || []).filter(h => h.tipo === 'salida' && (!miSedeId || !h.sedeId || h.sedeId === miSedeId));

  const tabs = [
    { id: 'stock',     label: 'Stock actual', count: stockActual.length },
    { id: 'asignados', label: 'Asignaciones', count: data?.asignaciones?.length },
    { id: 'consumos',  label: 'Gastados',     count: data?.consumos?.length },
    { id: 'recojos',   label: 'Recogidos',    count: data?.recojos?.length },
    { id: 'historial', label: 'Historial',    count: data?.historial?.length },
  ];

  function exportarExcel() {
    const wb = XLSX.utils.book_new();

    // Hoja 1: Stock actual
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(
      stockActual.map(a => ({
        'Producto':    a.nombre,
        'Código':      a.codigo || '—',
        'Categoría':   a.categoria || '—',
        'Unidad':      a.unidad || 'und',
        ...(multiSede && { 'Sede': a.sedeNombre || '—' }),
        'Asignado':    a.cantidad,
        'Gastado':     a.gastado,
        'Disponible':  a.disponible,
        '% restante':  `${a.pct}%`,
      }))
    ), 'Stock actual');

    // Hoja 2: Gastos
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(
      (data?.consumos || []).map(c => ({
        'Producto':    c.nombre,
        'Cantidad':    c.cantidad,
        'N° Servicio': c.nServicio || '—',
        'Contrato':    c.contrato  || '—',
        'Abonado':     c.abonado   || '—',
        'PON-SN':      c.codigoPon || '—',
        'Fecha':       c.fecha ? new Date(c.fecha).toLocaleDateString('es-PE') : '—',
      }))
    ), 'Gastos');

    // Hoja 3: Recojos
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(
      (data?.recojos || []).map(r => ({
        'Producto':    r.nombreProducto || r.tipoEquipo || '—',
        'PON-SN':      r.codigoPon || '—',
        'N° Servicio': r.nServicio || '—',
        'Contrato':    r.contrato  || '—',
        'Abonado':     r.abonado   || '—',
        'Estado':      r.estado    || '—',
        'Fecha':       r.fecha ? new Date(r.fecha).toLocaleDateString('es-PE') : '—',
      }))
    ), 'Recojos');

    // Anchos columnas hoja 1
    const ws1 = wb.Sheets['Stock actual'];
    ws1['!cols'] = [{ wch: 28 }, { wch: 14 }, { wch: 16 }, { wch: 8 }, { wch: 10 }, { wch: 10 }, { wch: 12 }, { wch: 12 }];

    XLSX.writeFile(wb, `inventario_${nombre.replace(/\s+/g, '_')}_${hoyLocal()}.xlsx`);
  }

  return (
    <>
    <div
      className="animate-fade"
      style={{ padding: '18px 20px', background: 'var(--bg-2)', borderTop: '1px solid var(--border)', borderBottom: '1px solid var(--border)' }}
    >

      {/* Barra superior: título + cerrar */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
        <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--txt)' }}>
          Inventario — {nombre}
        </div>
        <button
          onClick={onClose}
          style={{ display: 'inline-flex', alignItems: 'center', gap: 4, height: 28, padding: '0 10px', borderRadius: 7, border: '1px solid var(--border)', background: 'var(--bg-1, #fff)', color: 'var(--txt-3)', fontSize: 11, fontWeight: 600, cursor: 'pointer' }}
        >
          <ChevronUp size={13} /> Cerrar
        </button>
      </div>

      {/* Header técnico */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 16px', background: 'var(--bg-3)', borderRadius: 10, marginBottom: 16 }}>
        <Avatar nombre={tecnico.usuario?.nombre} apellido={tecnico.usuario?.apellido} size={40} />
        <div style={{ flex: 1 }}>
          <div style={{ fontWeight: 700, fontSize: 14 }}>{nombre}</div>
          <div style={{ fontSize: 11, color: 'var(--txt-3)' }}>{tecnico.zonaAsignada || 'Sin zona'}</div>
          {multiSede && (
            <div style={{ marginTop: 5, display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
              <span style={{ fontSize: 10, color: 'var(--txt-3)' }}>Material de:</span>
              {totalesSede.map((t, i) => (
                <span key={i} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <SedeChip nombre={t.nombre} esBase={t.esBase} />
                  <span style={{ fontSize: 11, fontWeight: 700, fontFamily: 'var(--font-mono)', color: 'var(--txt)' }}>{t.n}</span>
                </span>
              ))}
            </div>
          )}
          {multiSede && !tecnico.visitante && (
            <div style={{ marginTop: 4, fontSize: 10, color: 'var(--txt-3)' }}>
              Solo el material de su sede base se pasa a otro técnico; el de otra sede se devuelve a esa sede.
            </div>
          )}
        </div>
        {data && (
          <div style={{ display: 'flex', gap: 14, textAlign: 'center', alignItems: 'center' }}>
            <div>
              <div style={{ fontSize: 17, fontWeight: 800, color: 'var(--accent)', fontFamily: 'var(--font-mono)' }}>
                {stockActual.reduce((s, a) => s + a.disponible, 0)}
              </div>
              <div style={{ fontSize: 10, color: 'var(--txt-3)', textTransform: 'uppercase' }}>disponible</div>
            </div>
            <div>
              <div style={{ fontSize: 17, fontWeight: 800, color: '#e67e22', fontFamily: 'var(--font-mono)' }}>{data.consumos?.length || 0}</div>
              <div style={{ fontSize: 10, color: 'var(--txt-3)', textTransform: 'uppercase' }}>gastos</div>
            </div>
            <div>
              <div style={{ fontSize: 17, fontWeight: 800, color: '#16a34a', fontFamily: 'var(--font-mono)' }}>{data.recojos?.length || 0}</div>
              <div style={{ fontSize: 10, color: 'var(--txt-3)', textTransform: 'uppercase' }}>recojos</div>
            </div>
            <button
              onClick={exportarExcel}
              disabled={isLoading || !data}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 5, height: 32, padding: '0 12px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--bg-2)', color: 'var(--txt)', fontSize: 12, fontWeight: 600, cursor: 'pointer', transition: 'all .15s', opacity: isLoading || !data ? 0.4 : 1 }}
              onMouseEnter={e => { e.currentTarget.style.borderColor = '#2563EB'; e.currentTarget.style.color = '#2563EB'; }}
              onMouseLeave={e => { e.currentTarget.style.borderColor = 'var(--border)'; e.currentTarget.style.color = 'var(--txt)'; }}
            >
              <FileDown size={13} /> Excel
            </button>
            <button
              onClick={() => setShowPdf(true)}
              disabled={isLoading || !data}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 5, height: 32, padding: '0 12px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--bg-2)', color: 'var(--txt)', fontSize: 12, fontWeight: 600, cursor: 'pointer', transition: 'all .15s', opacity: isLoading || !data ? 0.4 : 1 }}
              onMouseEnter={e => { e.currentTarget.style.borderColor = '#dc2626'; e.currentTarget.style.color = '#dc2626'; }}
              onMouseLeave={e => { e.currentTarget.style.borderColor = 'var(--border)'; e.currentTarget.style.color = 'var(--txt)'; }}
            >
              <FileText size={13} /> Pdf
            </button>
            {onTraspaso && (
              <button
                onClick={onTraspaso}
                disabled={isLoading || !data}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 5, height: 32, padding: '0 12px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--bg-2)', color: 'var(--txt)', fontSize: 12, fontWeight: 600, cursor: 'pointer', transition: 'all .15s', opacity: isLoading || !data ? 0.4 : 1 }}
                onMouseEnter={e => { e.currentTarget.style.borderColor = '#0891b2'; e.currentTarget.style.color = '#0891b2'; }}
                onMouseLeave={e => { e.currentTarget.style.borderColor = 'var(--border)'; e.currentTarget.style.color = 'var(--txt)'; }}
              >
                <ArrowLeftRight size={13} /> Pasar a otro técnico
              </button>
            )}
          </div>
        )}
      </div>

      {/* Tabs */}
      <div style={{ display: 'flex', gap: 2, marginBottom: 16, background: 'var(--bg-2)', borderRadius: 9, padding: 3, overflowX: 'auto' }}>
        {tabs.map(t => (
          <button key={t.id} onClick={() => setTab(t.id)} style={{
            flex: '0 0 auto', padding: '6px 10px', borderRadius: 7, border: 'none', cursor: 'pointer', fontSize: 12, fontWeight: 600,
            background: tab === t.id ? 'var(--bg-1, #fff)' : 'transparent',
            color: tab === t.id ? 'var(--txt)' : 'var(--txt-3)',
            boxShadow: tab === t.id ? '0 1px 4px rgba(0,0,0,0.08)' : 'none',
            transition: 'all .15s', display: 'flex', alignItems: 'center', gap: 5, whiteSpace: 'nowrap',
          }}>
            {t.label}
            {t.count > 0 && (
              <span style={{ fontSize: 10, fontWeight: 700, padding: '1px 6px', borderRadius: 10,
                background: tab === t.id ? 'var(--accent)' : 'var(--border)',
                color: tab === t.id ? '#fff' : 'var(--txt-3)' }}>
                {t.count}
              </span>
            )}
          </button>
        ))}
      </div>

      {isLoading ? (
        <div style={{ display: 'flex', justifyContent: 'center', padding: 40 }}><Spinner size={24} /></div>
      ) : (
        <div style={{ minHeight: 200 }}>

          {/* ── TAB: Stock actual ── */}
          {tab === 'stock' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {stockActual.length === 0 ? (
                <div style={{ fontSize: 13, color: 'var(--txt-3)', padding: '24px 0', textAlign: 'center' }}>Sin stock asignado</div>
              ) : stockActual.map((a, i) => {
                const sinStock = a.disponible === 0;
                const bajo     = !sinStock && a.pct < 30;
                const color    = sinStock ? '#ef4444' : bajo ? '#d97706' : '#16a34a';
                return (
                  <div key={i} style={{ padding: '10px 12px', background: 'var(--bg-3)', borderRadius: 8, border: `1px solid ${sinStock ? '#fecaca' : bajo ? '#fed7aa' : 'var(--border)'}` }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--txt)' }}>{a.nombre}</div>
                        <div style={{ fontSize: 11, color: 'var(--txt-3)' }}>
                          {a.codigo && <span style={{ fontFamily: 'var(--font-mono)' }}>{a.codigo}</span>}
                          {a.categoria && <span style={{ marginLeft: a.codigo ? 6 : 0 }}>· {a.categoria}</span>}
                        </div>
                        {multiSede && <div style={{ marginTop: 3 }}><SedeChip nombre={a.sedeNombre} esBase={a.esBase} /></div>}
                        {a.codigosPon?.length > 0 && (
                          <div style={{ fontSize: 11, fontFamily: 'var(--font-mono)', color: '#7c3aed', fontWeight: 600, marginTop: 2 }}>
                            ◈ {a.codigosPon.join(', ')}
                          </div>
                        )}
                        {/* Barra de progreso */}
                        <div style={{ marginTop: 6, height: 4, background: 'var(--border)', borderRadius: 99, overflow: 'hidden' }}>
                          <div style={{ height: '100%', width: `${a.pct}%`, background: color, borderRadius: 99, transition: 'width .3s' }} />
                        </div>
                      </div>
                      <div style={{ textAlign: 'right', flexShrink: 0 }}>
                        <div style={{ fontSize: 16, fontWeight: 800, color, fontFamily: 'var(--font-mono)' }}>{a.disponible}</div>
                        <div style={{ fontSize: 10, color: 'var(--txt-3)' }}>de {a.cantidad} {a.unidad || 'und'}</div>
                        <div style={{ fontSize: 10, color: 'var(--txt-3)' }}>gastado: {a.gastado}</div>
                      </div>
                    </div>
                  </div>
                );
              })}

              {/* ONUs */}
              {(data?.onus || []).length > 0 && (
                <div style={{ marginTop: 8 }}>
                  <div style={{ fontSize: 10, fontWeight: 700, color: 'var(--txt-3)', letterSpacing: '0.08em', textTransform: 'uppercase', marginBottom: 8 }}>
                    ONUs asignadas ({data.onus.length})
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    {data.onus.map(o => (
                      <div key={o.id} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '5px 10px', background: 'var(--bg-3)', border: '1px solid var(--border)', borderRadius: 8 }}>
                        <Wifi size={12} color="var(--accent)" />
                        <span style={{ fontSize: 11, fontFamily: 'var(--font-mono)', fontWeight: 700, color: 'var(--txt)' }}>{o.codigoPon || '—'}</span>
                        <span style={{ fontSize: 10, color: 'var(--txt-3)' }}>{o.producto}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ── TAB: Asignaciones ── */}
          {tab === 'asignados' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {(data?.asignaciones || []).length === 0 ? (
                <div style={{ fontSize: 13, color: 'var(--txt-3)', padding: '24px 0', textAlign: 'center' }}>Sin asignaciones</div>
              ) : (data.asignaciones || []).map((a, i) => (
                <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '9px 12px', background: 'var(--bg-3)', borderRadius: 8, border: '1px solid var(--border)' }}>
                  <div style={{ width: 32, height: 32, borderRadius: 8, background: 'var(--blue-bg)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                    <Package size={15} color="var(--accent)" />
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--txt)' }}>{a.nombre}</div>
                    <div style={{ fontSize: 11, color: 'var(--txt-3)' }}>
                      {a.codigo && <span style={{ fontFamily: 'var(--font-mono)' }}>{a.codigo}</span>}
                      {a.categoria && <span style={{ marginLeft: a.codigo ? 6 : 0 }}>· {a.categoria}</span>}
                    </div>
                    {multiSede && <div style={{ marginTop: 3 }}><SedeChip nombre={a.sedeNombre} esBase={a.esBase} /></div>}
                  </div>
                  <div style={{ textAlign: 'right', flexShrink: 0 }}>
                    <div style={{ fontSize: 16, fontWeight: 800, color: 'var(--txt)', fontFamily: 'var(--font-mono)' }}>{a.cantidad}</div>
                    <div style={{ fontSize: 10, color: 'var(--txt-3)' }}>{a.unidad || 'und'}</div>
                    {a.fecha && <div style={{ fontSize: 10, color: 'var(--txt-3)' }}>{new Date(a.fecha).toLocaleDateString('es-PE', { day: '2-digit', month: 'short' })}</div>}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* ── TAB: Gastados ── */}
          {tab === 'consumos' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {(data?.consumos || []).length === 0 ? (
                <div style={{ fontSize: 13, color: 'var(--txt-3)', padding: '24px 0', textAlign: 'center' }}>Sin materiales gastados</div>
              ) : (data.consumos || []).map((c, i) => (
                <div key={i} style={{ padding: '10px 12px', background: 'var(--bg-3)', borderRadius: 8, border: '1px solid var(--border)' }}>
                  <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--txt)' }}>{c.nombre}</div>
                      {c.sedeNombre && (multiSede || (c.sedeTrabajo && c.sedeTrabajo !== c.sedeNombre)) && (
                        <div style={{ fontSize: 11, color: 'var(--txt-3)', marginTop: 1 }}>
                          Material de {c.sedeNombre}{c.sedeTrabajo && c.sedeTrabajo !== c.sedeNombre ? ` · gastado en ${c.sedeTrabajo}` : ''}
                        </div>
                      )}
                      {(c.contrato || c.abonado) && (
                        <div style={{ fontSize: 11, color: '#7c3aed', fontWeight: 600, marginTop: 2 }}>
                          📋 {c.contrato && `Contrato ${c.contrato}`}{c.abonado && ` · ${c.abonado}`}
                        </div>
                      )}
                      {c.descripcion && !c.descripcion.startsWith('Orden:') && (
                        <div style={{ fontSize: 11, color: 'var(--txt-3)', marginTop: 1 }}>{c.descripcion}</div>
                      )}
                    </div>
                    <div style={{ textAlign: 'right', flexShrink: 0 }}>
                      <div style={{ fontSize: 15, fontWeight: 800, color: '#e67e22', fontFamily: 'var(--font-mono)' }}>−{c.cantidad}{c.unidad === 'm' ? ' m' : ''}</div>
                      <div style={{ fontSize: 10, color: 'var(--txt-3)' }}>
                        {c.fecha && new Date(c.fecha).toLocaleDateString('es-PE', { day: '2-digit', month: 'short', year: 'numeric' })}
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* ── TAB: Recogidos ── */}
          {tab === 'recojos' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {(data?.recojos || []).length === 0 ? (
                <div style={{ fontSize: 13, color: 'var(--txt-3)', padding: '24px 0', textAlign: 'center' }}>Sin equipos recogidos</div>
              ) : (data.recojos || []).map((r, i) => {
                const estadoMeta = {
                  entregado: { label: 'Entregado',   color: '#16a34a', bg: '#dcfce7' },
                  revision:  { label: 'En revisión', color: '#2563eb', bg: '#eff6ff' },
                  en_mano:   { label: 'En mano',     color: '#d97706', bg: '#fef3c7' },
                  pendiente: { label: 'Pendiente',   color: '#d97706', bg: '#fef3c7' },
                }[r.estado] || { label: r.estado || '—', color: '#64748b', bg: 'var(--bg-2)' };
                return (
                  <div key={i} style={{ padding: '10px 12px', background: 'var(--bg-3)', borderRadius: 8, border: '1px solid var(--border)' }}>
                    <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 }}>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--txt)' }}>
                            {r.nombreProducto || r.tipoEquipo || 'Equipo'}
                          </span>
                          <span style={{ fontSize: 10, fontWeight: 700, padding: '1px 7px', borderRadius: 5, background: estadoMeta.bg, color: estadoMeta.color }}>
                            {estadoMeta.label}
                          </span>
                        </div>
                        {r.codigoPon && (
                          <div style={{ fontSize: 11, color: '#7c3aed', fontFamily: 'var(--font-mono)', fontWeight: 600, marginTop: 2 }}>◈ {r.codigoPon}</div>
                        )}
                        {(r.contrato || r.abonado) && (
                          <div style={{ fontSize: 11, color: 'var(--txt-3)', marginTop: 2 }}>
                            {r.contrato && `Contrato: ${r.contrato}`}{r.abonado && ` · ${r.abonado}`}
                          </div>
                        )}
                      </div>
                      <div style={{ fontSize: 10, color: 'var(--txt-3)', flexShrink: 0, textAlign: 'right' }}>
                        {r.fecha && new Date(r.fecha).toLocaleDateString('es-PE', { day: '2-digit', month: 'short', year: 'numeric' })}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* ── TAB: Historial ── */}
          {tab === 'historial' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              {(data?.historial || []).length === 0 ? (
                <div style={{ fontSize: 13, color: 'var(--txt-3)', padding: '24px 0', textAlign: 'center' }}>Sin historial</div>
              ) : (data.historial || []).map((h, i) => {
                const tipoMeta = {
                  salida:       { label: 'Asignación', color: '#2563eb', bg: '#eff6ff', symbol: '↓' },
                  consumo:      { label: 'Gasto',      color: '#e67e22', bg: '#fff7ed', symbol: '−' },
                  envio_salida: { label: 'Recojo',     color: '#16a34a', bg: '#dcfce7', symbol: '↑' },
                  devolucion:   { label: 'Devolución', color: '#7c3aed', bg: '#f5f3ff', symbol: '↩' },
                  traspaso_entrada: { label: 'Traspaso recibido',   color: '#0891b2', bg: '#ecfeff', symbol: '↓' },
                  traspaso_salida:  { label: 'Traspaso entregado', color: '#7c3aed', bg: '#f5f3ff', symbol: '↑' },
                }[h.tipo] || { label: h.tipo, color: '#64748b', bg: 'var(--bg-2)', symbol: '·' };
                return (
                  <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '9px 10px', borderRadius: 8, borderBottom: i < data.historial.length - 1 ? '1px solid var(--border)' : 'none' }}>
                    <div style={{ width: 28, height: 28, borderRadius: 7, background: tipoMeta.bg, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, fontSize: 13, fontWeight: 800, color: tipoMeta.color }}>
                      {tipoMeta.symbol}
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--txt)' }}>{h.item || h.producto}</div>
                      <div style={{ fontSize: 11, color: 'var(--txt-3)', display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 1 }}>
                        <span style={{ color: tipoMeta.color, fontWeight: 600 }}>{tipoMeta.label}</span>
                        {h.contrato  && <span>· Contrato {h.contrato}</span>}
                        {h.abonado   && <span>· {h.abonado}</span>}
                        {h.codigoPon && <span style={{ fontFamily: 'var(--font-mono)', color: '#7c3aed', fontWeight: 600 }}>· ◈ {h.codigoPon}</span>}
                        {h.comentario && !h.comentario.match(/^Orden:\s*[0-9a-f-]{36}$/i) && <span>· {h.comentario}</span>}
                      </div>
                    </div>
                    <div style={{ textAlign: 'right', flexShrink: 0 }}>
                      <div style={{ fontSize: 13, fontWeight: 800, fontFamily: 'var(--font-mono)', color: tipoMeta.color }}>
                        {tipoMeta.symbol}{h.cantidad}
                      </div>
                      <div style={{ fontSize: 10, color: 'var(--txt-3)' }}>
                        {h.fecha && new Date(h.fecha).toLocaleDateString('es-PE', { day: '2-digit', month: 'short' })}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

        </div>
      )}
    </div>

    <ModalPdfEntrega
      open={showPdf}
      onClose={() => setShowPdf(false)}
      nombre={nombre}
      sede={sedeActa}
      entregas={entregasActa}
    />
    </>
  );
}

// Carga la imagen del logo como dataURL (mismo origen, sin problema de CORS)
function cargarImagenBase64(url) {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width  = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0);
      resolve(canvas.toDataURL('image/png'));
    };
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

// ── Modal: generar PDF de entrega de materiales ────────────────
function ModalPdfEntrega({ open, onClose, nombre, sede, entregas }) {
  const admin = useAuthStore(s => s.usuario);
  const hoy = hoyLocal();
  const [fechaDesde, setFechaDesde] = useState(hoy);
  const [fechaHasta, setFechaHasta] = useState(hoy);

  const filas = entregas.filter(a => {
    if (!a.fecha) return false;
    const f = new Date(a.fecha);
    if (fechaDesde && f < new Date(fechaDesde + 'T00:00:00')) return false;
    if (fechaHasta && f > new Date(fechaHasta + 'T23:59:59')) return false;
    return true;
  });

  async function generarPdf() {
    const doc   = new jsPDF();
    const logo  = await cargarImagenBase64('/logo-e.png');
    const MARGEN_IZQ = 14, MARGEN_DER = 196;

    const nombreAdmin = admin ? `${admin.nombre || ''} ${admin.apellido || ''}`.trim() : '';
    const nombreSede  = sede ? `${sede.nombre}${sede.ciudad ? ' - ' + sede.ciudad : ''}` : '';
    const ahora       = new Date();
    const fechaEmision = `${ahora.toLocaleDateString('es-PE')} ${ahora.toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' })}`;

    // ── Encabezado ──────────────────────────────────────────
    if (logo) doc.addImage(logo, 'PNG', MARGEN_IZQ, 12, 16, 16);
    doc.setFontSize(12);
    doc.setFont(undefined, 'bold');
    doc.text('Enet Fiber Perú', logo ? 34 : MARGEN_IZQ, 19);
    doc.setFontSize(9);
    doc.setFont(undefined, 'normal');
    doc.setTextColor(100);
    doc.text('Gestión de Almacén y Entrega de Materiales', logo ? 34 : MARGEN_IZQ, 25);
    doc.setTextColor(0);

    doc.setDrawColor(180);
    doc.line(MARGEN_IZQ, 32, MARGEN_DER, 32);

    // ── Título ──────────────────────────────────────────────
    doc.setFontSize(15);
    doc.setFont(undefined, 'bold');
    doc.text('ACTA DE ENTREGA DE MATERIALES', 105, 42, { align: 'center' });

    // ── Datos generales (recuadro) ───────────────────────────
    let y = 50;
    doc.setDrawColor(210);
    doc.setFillColor(248, 250, 252);
    doc.roundedRect(MARGEN_IZQ, y, MARGEN_DER - MARGEN_IZQ, 32, 2, 2, 'FD');

    const datosIzq = [
      ['Oficina / Sede:', nombreSede || '________________'],
      ['Administrador:', nombreAdmin || '________________'],
    ];
    const datosDer = [
      ['Técnico:', nombre || '________________'],
      ['Periodo:', `${fechaDesde} al ${fechaHasta}`],
    ];
    doc.setFontSize(9.5);
    let yy = y + 8;
    datosIzq.forEach(([label, valor]) => {
      doc.setFont(undefined, 'bold');
      doc.text(label, MARGEN_IZQ + 4, yy);
      doc.setFont(undefined, 'normal');
      doc.text(String(valor), MARGEN_IZQ + 34, yy);
      yy += 7;
    });
    yy = y + 8;
    datosDer.forEach(([label, valor]) => {
      doc.setFont(undefined, 'bold');
      doc.text(label, 110, yy);
      doc.setFont(undefined, 'normal');
      doc.text(String(valor), 132, yy);
      yy += 7;
    });
    doc.setFont(undefined, 'bold');
    doc.text('Fecha y hora de emisión:', MARGEN_IZQ + 4, y + 24);
    doc.setFont(undefined, 'normal');
    doc.text(fechaEmision, MARGEN_IZQ + 46, y + 24);

    y += 40;

    // ── Párrafo formal ────────────────────────────────────────
    doc.setFontSize(9.5);
    doc.setFont(undefined, 'normal');
    const parrafo = `Por medio de la presente acta, se deja constancia de la entrega de materiales realizada por ${nombreSede || 'la sede correspondiente'} al técnico ${nombre || 'responsable'}, quien recibe los ítems detallados a continuación para el desarrollo de sus labores operativas dentro del periodo indicado.`;
    const lineasParrafo = doc.splitTextToSize(parrafo, MARGEN_DER - MARGEN_IZQ);
    doc.text(lineasParrafo, MARGEN_IZQ, y);
    y += lineasParrafo.length * 5 + 6;

    // ── Tabla de materiales ───────────────────────────────────
    autoTable(doc, {
      startY: y,
      head: [['N.º', 'Material', 'Cantidad', 'Observaciones']],
      body: filas.length > 0
        ? filas.map((a, i) => [
            String(i + 1),
            a.item || '—',
            String(a.cantidad ?? '—'),
            '—',
          ])
        : [['—', '—', '—', '—']],
      styles: { fontSize: 9, cellPadding: 3, lineColor: [210, 210, 210], lineWidth: 0.1 },
      headStyles: { fillColor: [59, 159, 212], textColor: 255, fontStyle: 'bold', fontSize: 9 },
      columnStyles: {
        0: { cellWidth: 14, halign: 'center' },
        1: { cellWidth: 60 },
        2: { cellWidth: 26, halign: 'center' },
        3: { cellWidth: 'auto' },
      },
      margin: { left: MARGEN_IZQ, right: 14 },
    });

    y = (doc.lastAutoTable?.finalY || y + 20) + 10;

    // ── Constancia de entrega y recepción ────────────────────
    if (y > 230) { doc.addPage(); y = 20; }
    doc.setFontSize(10);
    doc.setFont(undefined, 'bold');
    doc.text('CONSTANCIA DE ENTREGA Y RECEPCIÓN', MARGEN_IZQ, y);
    y += 6;
    doc.setFontSize(9.5);
    doc.setFont(undefined, 'normal');
    const constancia = 'Con la firma del presente documento, ambas partes declaran que los materiales descritos en la tabla anterior fueron entregados y recibidos conformes, en buen estado y en las cantidades señaladas, asumiendo el técnico la responsabilidad sobre su custodia y uso adecuado.';
    const lineasConstancia = doc.splitTextToSize(constancia, MARGEN_DER - MARGEN_IZQ);
    doc.text(lineasConstancia, MARGEN_IZQ, y);
    y += lineasConstancia.length * 5 + 14;

    // ── Firmas ────────────────────────────────────────────────
    const firmaY = Math.min(Math.max(y, 220), 265);
    const colIzqX = MARGEN_IZQ, colDerX = 112, anchoCol = 78;

    const bloqueFirma = (x, titulo, nombrePersona) => {
      doc.setFontSize(9);
      doc.setFont(undefined, 'bold');
      doc.text(titulo, x, firmaY);
      doc.setFont(undefined, 'normal');

      doc.text('Nombre:', x, firmaY + 9);
      doc.line(x + 18, firmaY + 9, x + anchoCol, firmaY + 9);
      doc.text(nombrePersona || '', x + 20, firmaY + 8);

      doc.text('DNI:', x, firmaY + 17);
      doc.line(x + 12, firmaY + 17, x + anchoCol, firmaY + 17);

      doc.text('Firma:', x, firmaY + 32);
      doc.line(x + 16, firmaY + 32, x + anchoCol, firmaY + 32);

      doc.text('Fecha:', x, firmaY + 40);
      doc.line(x + 16, firmaY + 40, x + anchoCol, firmaY + 40);
    };

    bloqueFirma(colIzqX, 'Administrador / Responsable de la entrega', nombreAdmin);
    bloqueFirma(colDerX, 'Técnico / Responsable de la recepción', nombre);

    doc.save(`acta_entrega_${(nombre || 'tecnico').replace(/\s+/g, '_')}_${hoyLocal()}.pdf`);
    onClose();
  }

  return (
    <Modal open={open} onClose={onClose} title={`Generar PDF de entrega — ${nombre}`} width={520}>
      <div style={{ display: 'flex', gap: 10, marginBottom: 14 }}>
        <Input label="Desde" type="date" value={fechaDesde} onChange={e => setFechaDesde(e.target.value)} />
        <Input label="Hasta" type="date" value={fechaHasta} onChange={e => setFechaHasta(e.target.value)} />
      </div>

      <div style={{ fontSize: 12, color: 'var(--txt-3)', marginBottom: 8 }}>
        {filas.length} material{filas.length !== 1 ? 'es' : ''} en el rango seleccionado
      </div>

      <div style={{ maxHeight: 260, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 4, marginBottom: 16 }}>
        {filas.length === 0 ? (
          <div style={{ fontSize: 13, color: 'var(--txt-3)', padding: '16px 0', textAlign: 'center' }}>
            Sin entregas en ese rango de fechas
          </div>
        ) : filas.map((a, i) => (
          <div key={i} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, padding: '6px 10px', background: 'var(--bg-3)', borderRadius: 6 }}>
            <span>{a.item}</span>
            <span style={{ fontFamily: 'var(--font-mono)' }}>{a.cantidad}</span>
          </div>
        ))}
      </div>

      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
        <Btn variant="ghost" size="sm" onClick={onClose}>Cancelar</Btn>
        <Btn variant="primary" size="sm" disabled={filas.length === 0} onClick={generarPdf}>
          Generar PDF
        </Btn>
      </div>
    </Modal>
  );
}

// ── Modal Crear ───────────────────────────────────────────────
function ModalCrear({ open, onClose }) {
  const qc      = useQueryClient();
  const usuario = useAuthStore(s => s.usuario);
  const [form, setForm] = useState({ nombre:'', apellido:'', email:'', password:'', telefono:'', dni:'', zonaAsignada:'', vehiculo:'' });
  const [errors, setErrors] = useState({});
  const set = (k, v) => setForm(p => ({ ...p, [k]: v }));

  const mut = useMutation({
    mutationFn: () => tecnicosApi.crear(form),
    onSuccess: () => {
      toast.success('Técnico creado correctamente');
      qc.invalidateQueries(['tecnicos']);
      onClose();
      setForm({ nombre:'', apellido:'', email:'', password:'', telefono:'', dni:'', zonaAsignada:'', vehiculo:'' });
    },
    onError: e => {
      const msg = e.response?.data?.error || 'Error al crear técnico';
      toast.error(msg);
      if (msg.toLowerCase().includes('email')) setErrors(p => ({ ...p, email: 'Este email ya está registrado' }));
      else if (msg.toLowerCase().includes('dni')) setErrors(p => ({ ...p, dni: 'Este DNI ya está registrado en esta sede' }));
    },
  });

  const handleSubmit = () => {
    const e = {};
    if (!form.nombre)   e.nombre   = 'Requerido';
    if (!form.apellido) e.apellido = 'Requerido';
    if (!form.email)    e.email    = 'Requerido';
    if (!form.password || form.password.length < 6) e.password = 'Mínimo 6 caracteres';
    if (!form.dni || form.dni.length !== 8)         e.dni      = 'DNI debe tener 8 dígitos';
    if (Object.keys(e).length) { setErrors(e); return; }
    setErrors({});
    mut.mutate();
  };

  return (
    <Modal open={open} onClose={onClose} title="Nuevo técnico" width={540}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 0 }}>
        <SectionLabel>Datos personales</SectionLabel>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 18 }}>
          <Input label="Nombre *"   value={form.nombre}   onChange={e => set('nombre', e.target.value)}   error={errors.nombre}   placeholder="Juan" />
          <Input label="Apellido *" value={form.apellido} onChange={e => set('apellido', e.target.value)} error={errors.apellido} placeholder="Pérez García" />
          <Input label="DNI *"      value={form.dni}      onChange={e => set('dni', e.target.value)}      error={errors.dni}      placeholder="12345678" maxLength={8} />
          <Input label="Teléfono"   value={form.telefono} onChange={e => set('telefono', e.target.value)} placeholder="9XXXXXXXX" />
        </div>
        <SectionLabel>Acceso al sistema</SectionLabel>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginBottom: 18 }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'flex-end', gap: 8 }}>
              <div style={{ flex: 1 }}>
                <Input label="Email *" value={form.email} onChange={e => set('email', e.target.value)} error={errors.email} placeholder="tecnico@enetfiber.com" type="email" />
              </div>
              <Btn variant="ghost" size="sm"
                style={{ marginBottom: errors.email ? 22 : 0, flexShrink: 0, fontSize: 11, whiteSpace: 'nowrap', minHeight: 36, }}
                onClick={() => {
                  const nombre   = form.nombre.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
                  const apellido = form.apellido.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(' ')[0];
                  const sede     = (usuario?.sede?.nombre || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/sede/gi, '').replace(/\s+/g, '').replace(/^[-.]+|[-.]+$/g, '');
                  if (!nombre || !apellido) { toast.error('Ingresa nombre y apellido primero'); return; }
                  set('email', `${nombre[0]}${apellido}${sede ? '.' + sede : ''}@enetfiber.com`);
                }}>
                ✉ Generar
              </Btn>
            </div>
          </div>
          <Input label="Contraseña *" type="password" value={form.password} onChange={e => set('password', e.target.value)} error={errors.password} placeholder="Mínimo 6 caracteres" />
        </div>
        <SectionLabel>Datos de campo</SectionLabel>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 20 }}>
          <Input label="Zona asignada" value={form.zonaAsignada} onChange={e => set('zonaAsignada', e.target.value)} placeholder="Zona Norte..." />
          <Input label="Vehículo"      value={form.vehiculo}     onChange={e => set('vehiculo', e.target.value)}     placeholder="Moto / Camioneta" />
        </div>
        <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', paddingTop: 16, borderTop: '1px solid var(--border)' }}>
          <Btn variant="ghost" onClick={onClose}>Cancelar</Btn>
          <Btn variant="primary" onClick={handleSubmit} loading={mut.isPending}>Crear técnico</Btn>
        </div>
      </div>
    </Modal>
  );
}

// ── Modal Traspaso: pasar material de un técnico a otro (misma sede) ──
const TR_CSS = `
.trp-ov{position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.6);padding:20px}
.trp-box{width:100%;max-width:720px;max-height:90vh;display:flex;flex-direction:column;background:var(--bg-card);border:1px solid var(--border);border-radius:16px;overflow:hidden;box-shadow:0 32px 80px rgba(0,0,0,.4);animation:fadeIn .2s ease both}
.trp-box *{box-sizing:border-box}
.trp-box button:focus-visible,.trp-box input:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.trp-box input[type=number]{-moz-appearance:textfield;appearance:textfield}
.trp-box input[type=number]::-webkit-outer-spin-button,.trp-box input[type=number]::-webkit-inner-spin-button{-webkit-appearance:none;margin:0}
.trp-box button{font-family:inherit}
.trp-fila{display:flex;align-items:center;justify-content:space-between;gap:10px 14px;flex-wrap:wrap;padding:10px 12px;border:1px solid var(--border);border-radius:10px;background:var(--bg-card)}
.trp-btn{min-height:40px;min-width:40px;display:inline-flex;align-items:center;justify-content:center}
@media (max-width:640px){
  .trp-ov{padding:0;align-items:stretch}
  .trp-box{max-width:none;height:100dvh;max-height:100dvh;border-radius:0;border:0}
  .trp-fila{flex-direction:column;align-items:stretch}
}
`;

const trLista = (partes) => partes.length <= 1 ? (partes[0] || '') : `${partes.slice(0, -1).join(', ')} y ${partes[partes.length - 1]}`;

function TrBloque({ titulo, contador, children, extra }) {
  return (
    <section style={{ marginBottom: 20 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 8, flexWrap: 'wrap' }}>
        <h3 style={{ margin: 0, fontFamily: 'var(--font-display)', fontSize: 12, fontWeight: 700, color: 'var(--txt-2)', letterSpacing: '0.04em', textTransform: 'uppercase' }}>
          {titulo} <span style={{ marginLeft: 6, padding: '1px 8px', borderRadius: 99, background: 'var(--bg-3)', color: 'var(--txt-3)', fontSize: 11, letterSpacing: 0 }}>{contador}</span>
        </h3>
        {extra}
      </div>
      {children}
    </section>
  );
}

function TrMaterial({ f, onCambio }) {
  const medible = f.tipo === 'METROS';
  const sinSaldo = f.disponible <= 0;
  const paso = medible ? 10 : 1;
  const sufijo = medible ? 'm' : f.unidad;
  const motivos = [
    f.deuda > 0 && `Tiene deuda de ${f.deuda} ${f.unidad}`,
    f.retirados > 0 && `${f.retirados} retirados de clientes`,
    f.enDevolucion > 0 && `${f.enDevolucion} ${f.unidad} en devolución`,
  ].filter(Boolean);
  const motivo = sinSaldo
    ? (motivos.length ? `No se puede pasar: ${motivos.join(' · ')}` : 'No se puede pasar: sin saldo disponible')
    : (motivos.length ? motivos.join(' · ') : null);
  const n = Number(f.txt) || 0;
  const mover = (d) => {
    const nuevo = Math.min(f.disponible, Math.max(0, n + d));
    onCambio(nuevo === 0 ? '' : String(nuevo));
  };
  const btnPaso = { border: '1px solid var(--border-2)', background: 'var(--bg-3)', color: 'var(--txt)', fontSize: 18, fontWeight: 700, cursor: sinSaldo ? 'not-allowed' : 'pointer', opacity: sinSaldo ? 0.5 : 1 };
  return (
    <div className="trp-fila" style={{ opacity: sinSaldo ? 0.65 : 1, borderColor: f.error ? 'var(--red)' : 'var(--border)', background: sinSaldo ? 'var(--bg-3)' : 'var(--bg-card)' }}>
      <div style={{ flex: '1 1 220px', minWidth: 0 }}>
        <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--txt)', wordBreak: 'break-word' }}>{f.nombre}</div>
        <div style={{ fontSize: 12, color: 'var(--txt-3)', marginTop: 2 }}>
          Disponible: <b style={{ color: sinSaldo ? 'var(--red)' : 'var(--txt-2)', fontFamily: 'var(--font-mono)' }}>{f.disponible} {sufijo}</b>
          {medible && f.metrosPorUnidad ? ` · rollo de ${f.metrosPorUnidad} m` : ''}
        </div>
        {motivo && <div style={{ fontSize: 11.5, color: sinSaldo ? 'var(--red)' : 'var(--yellow)', marginTop: 2 }}>{motivo}</div>}
        {f.error && <div role="alert" style={{ fontSize: 11.5, color: 'var(--red)', marginTop: 2, fontWeight: 600 }}>{f.error}</div>}
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, justifyContent: 'flex-end' }}>
        <div style={{ display: 'flex', alignItems: 'center' }}>
          <button type="button" className="trp-btn" aria-label={`Quitar ${paso} a ${f.nombre}`} data-tr-menos={f.productoId} disabled={sinSaldo} onClick={() => mover(-paso)} style={{ ...btnPaso, borderRadius: '8px 0 0 8px' }}>−</button>
          <input
            data-tr-material={f.productoId}
            aria-label={`Cantidad de ${f.nombre}`}
            aria-invalid={!!f.error}
            type="number" inputMode="numeric" min={1} step={1} max={f.disponible}
            disabled={sinSaldo}
            value={f.txt}
            onChange={e => onCambio(e.target.value)}
            placeholder={sinSaldo ? '—' : '0'}
            style={{ width: 84, minHeight: 40, textAlign: 'center', fontFamily: 'var(--font-mono)', fontSize: 14, background: 'var(--bg-3)', color: 'var(--txt)', border: `1px solid ${f.error ? 'var(--red)' : 'var(--border-2)'}`, borderRadius: 0, outline: 'none' }}
          />
          <button type="button" className="trp-btn" aria-label={`Sumar ${paso} a ${f.nombre}`} data-tr-mas={f.productoId} disabled={sinSaldo} onClick={() => mover(paso)} style={{ ...btnPaso, borderRadius: '0 8px 8px 0' }}>+</button>
        </div>
        <span style={{ fontSize: 12, color: 'var(--txt-3)', minWidth: 22 }}>{sufijo}</span>
        <button type="button" className="trp-btn" data-tr-todo={f.productoId} disabled={sinSaldo} onClick={() => onCambio(String(f.disponible))}
          style={{ padding: '0 12px', borderRadius: 8, border: '1px solid var(--accent)', background: 'var(--accent-glow)', color: 'var(--accent)', fontWeight: 700, fontSize: 12, cursor: sinSaldo ? 'not-allowed' : 'pointer', opacity: sinSaldo ? 0.5 : 1 }}>
          Todo
        </button>
      </div>
    </div>
  );
}

function ModalTraspaso({ open, onClose, origen, tecnicos }) {
  const qc = useQueryClient();
  const usuarioAuth = useAuthStore(s => s.usuario);
  const [sedeSel,    setSedeSel]    = useState('');      // solo SUPERADMIN / NOC: sede del material
  const [destinoId,  setDestinoId]  = useState('');
  const [buscaTec,   setBuscaTec]   = useState('');
  const [onusSel,    setOnusSel]    = useState([]);      // ids de ONUs marcadas
  const [valores,    setValores]    = useState({});      // { [productoId]: texto }
  const [buscar,     setBuscar]     = useState('');
  const [avisoOnu,   setAvisoOnu]   = useState(null);    // { ok, texto }
  const [comentario, setComentario] = useState('');
  const [paso,       setPaso]       = useState('editar'); // 'editar' | 'confirmar'
  const [errDestino, setErrDestino] = useState('');
  const [errVacio,   setErrVacio]   = useState('');
  const destinoRef = React.useRef(null);
  const cuerpoRef  = React.useRef(null);

  React.useEffect(() => {
    if (open) {
      setSedeSel(''); setDestinoId(''); setBuscaTec(''); setOnusSel([]); setValores({}); setBuscar(''); setAvisoOnu(null);
      setComentario(''); setPaso('editar'); setErrDestino(''); setErrVacio('');
    }
  }, [open, origen?.id]);

  // El traspaso es con material de UNA sede: la del admin; SUPERADMIN/NOC eligen entre la base del
  // técnico y sus sedes extra. Los destinos son los técnicos activos que trabajan en esa sede.
  const esAdminSede = usuarioAuth?.rol === 'ADMIN';
  const sedeBaseOrigen = origen?.usuario?.sede?.id || origen?.sedeBase?.id;
  const opcionesSede = [
    ...(origen?.usuario?.sede ? [{ id: origen.usuario.sede.id, nombre: origen.usuario.sede.nombre }] : []),
    ...(origen?.sedesExtra || []),
  ];
  const sedeTr = esAdminSede ? (usuarioAuth?.sede?.id || usuarioAuth?.sedeId) : (sedeSel || sedeBaseOrigen);

  const { data, isLoading, error: errorCarga } = useQuery({
    queryKey: ['traspaso-disponible', origen?.id, esAdminSede ? null : sedeTr],
    queryFn:  () => stockApi.disponibleTraspaso(origen.id, esAdminSede ? undefined : sedeTr).then(r => r.data),
    enabled:  open && !!origen?.id,
    staleTime: 0,
  });

  const nombreSedeTr = data?.sede?.nombre || opcionesSede.find(s => s.id === sedeTr)?.nombre || 'esta sede';
  const destinos = (tecnicos || []).filter(t =>
    t.id !== origen?.id && t.activo && t.usuario?.activo !== false && !t.soloMaterial &&
    (t.usuario?.sede?.id === sedeTr || (t.sedesExtra || []).some(s => s.id === sedeTr))
  );
  const destino = destinos.find(t => t.id === destinoId);
  const nombreDe = (t) => `${t?.usuario?.nombre || ''} ${t?.usuario?.apellido || ''}`.trim();

  const items = data?.items || [];
  const onus  = data?.onus || [];
  const onusBloqueadas = data?.onusBloqueadas || [];

  // Validación de cada material con cantidad escrita
  const filas = items.map(it => {
    const txt = String(valores[it.productoId] ?? '').trim();
    const n = Number(txt);
    let error = null;
    if (txt !== '') {
      if (!Number.isInteger(n) || n <= 0) error = 'Escribe un número entero mayor a 0';
      else if (n > it.disponible) error = `Te pasaste: máximo ${it.disponible} ${it.tipo === 'METROS' ? 'm' : it.unidad}`;
    }
    return { ...it, txt, n, error, elegido: txt !== '' && !error };
  });
  const filasMetros = filas.filter(f => f.tipo === 'METROS');
  const filasOtros  = filas.filter(f => f.tipo !== 'METROS');
  const elegidos = filas.filter(f => f.elegido);
  const hayError = filas.some(f => f.error);
  const onusElegidas = onus.filter(o => onusSel.includes(o.id));
  const hayAlgo = elegidos.length > 0 || onusElegidas.length > 0;

  const totM = elegidos.filter(f => f.tipo === 'METROS').reduce((a, f) => a + f.n, 0);
  const totU = elegidos.filter(f => f.tipo !== 'METROS').reduce((a, f) => a + f.n, 0);
  const resumenCorto = trLista([
    ...(onusElegidas.length ? [`${onusElegidas.length} ONU${onusElegidas.length > 1 ? 's' : ''}`] : []),
    ...(totM ? [`${totM} m`] : []),
    ...(totU ? [`${totU} und`] : []),
  ]);

  const mut = useMutation({
    mutationFn: () => stockApi.traspasoTecnico({
      tecnicoOrigenId:  origen.id,
      tecnicoDestinoId: destinoId,
      ...(esAdminSede ? {} : { sedeId: sedeTr }),
      items: elegidos.map(f => f.tipo === 'METROS'
        ? { productoId: f.productoId, metros: f.n }
        : { productoId: f.productoId, cantidad: f.n }),
      onu_ids: onusElegidas.map(o => o.id),
      comentario: comentario.trim() || undefined,
    }),
    onSuccess: (res) => {
      toast.success(`Traspaso N° ${res.data.traspasoId} hecho a ${nombreDe(destino)}: ${resumenCorto}`);
      qc.invalidateQueries({ queryKey: ['inventario-tecnico'] });
      qc.invalidateQueries({ queryKey: ['traspaso-disponible'] });
      qc.invalidateQueries({ queryKey: ['tecnicos'] });
      qc.invalidateQueries({ queryKey: ['admin-stock-auditoria'] });
      onClose();
    },
    onError: e => {
      toast.error(e.response?.data?.error || 'No se pudo hacer el traspaso');
      setPaso('editar');
    },
  });

  const cerrar = React.useCallback(() => { if (!mut.isPending) onClose(); }, [mut.isPending, onClose]);

  // Esc: en la confirmación vuelve atrás; si no, cierra
  React.useEffect(() => {
    if (!open) return;
    const h = (e) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      if (paso === 'confirmar') { if (!mut.isPending) setPaso('editar'); } else cerrar();
    };
    document.addEventListener('keydown', h);
    return () => document.removeEventListener('keydown', h);
  }, [open, paso, cerrar, mut.isPending]);

  // Foco inicial en el destino
  React.useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => destinoRef.current?.focus(), 60);
    return () => clearTimeout(t);
  }, [open, origen?.id]);

  // Bloquea el scroll de la página mientras está abierto
  React.useEffect(() => {
    if (!open) return;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = ''; };
  }, [open]);

  if (!open || !origen) return null;

  const muchos = destinos.length > 6;
  const qt = buscaTec.trim().toLowerCase();
  const destinosVisibles = qt ? destinos.filter(t => nombreDe(t).toLowerCase().includes(qt)) : destinos;

  const q = buscar.trim().toUpperCase();
  const onusVisibles = q ? onus.filter(o => (o.codigoPon || '').toUpperCase().includes(q)) : onus;
  const alternar = (id) => setOnusSel(s => s.includes(id) ? s.filter(x => x !== id) : [...s, id]);
  const todasVisiblesMarcadas = onusVisibles.length > 0 && onusVisibles.every(o => onusSel.includes(o.id));
  const marcarTodas = () => {
    const ids = onusVisibles.map(o => o.id);
    setOnusSel(s => todasVisiblesMarcadas ? s.filter(x => !ids.includes(x)) : [...new Set([...s, ...ids])]);
  };
  const alEscanear = (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    if (!q) return;
    const exacta = onus.find(o => (o.codigoPon || '').toUpperCase() === q);
    const bloqueada = onusBloqueadas.find(o => (o.codigoPon || '').toUpperCase() === q);
    if (exacta) {
      const ya = onusSel.includes(exacta.id);
      setOnusSel(s => s.includes(exacta.id) ? s : [...s, exacta.id]);
      setAvisoOnu({ ok: true, texto: ya ? `${exacta.codigoPon} ya estaba marcada` : `${exacta.codigoPon} marcada` });
      setBuscar('');
    } else if (bloqueada) {
      setAvisoOnu({ ok: false, texto: `${bloqueada.codigoPon} no se puede pasar: ${bloqueada.motivo}` });
    } else {
      setAvisoOnu({ ok: false, texto: 'Ese código no está entre las ONUs de este técnico' });
    }
  };

  const porProductoOnu = {};
  for (const o of onusVisibles) (porProductoOnu[o.producto] ||= []).push(o);

  const intentar = () => {
    let ok = true;
    if (!destinoId) { setErrDestino('Elige el técnico que recibe el material'); destinoRef.current?.focus(); ok = false; }
    if (!hayAlgo && !hayError) { setErrVacio('Marca al menos una ONU o escribe una cantidad'); ok = false; }
    if (hayError) {
      ok = false;
      setTimeout(() => cuerpoRef.current?.querySelector('[aria-invalid="true"]')?.focus(), 0);
    }
    if (ok) { setErrDestino(''); setErrVacio(''); setPaso('confirmar'); }
  };

  const sinMaterial = !isLoading && !errorCarga && items.length === 0 && onus.length === 0 && onusBloqueadas.length === 0;
  const sinCarga = isLoading || !!errorCarga || sinMaterial;
  const msgVacio = hayAlgo ? '' : errVacio;
  const textoConfirmar = hayAlgo ? `Pasar ${resumenCorto}` : 'Pasar material';

  const campo = { width: '100%', minHeight: 40, padding: '8px 12px', background: 'var(--bg-3)', border: '1px solid var(--border-2)', borderRadius: 8, color: 'var(--txt)', fontSize: 14, outline: 'none', fontFamily: 'inherit' };
  const btnBase = { minHeight: 40, padding: '0 18px', borderRadius: 8, fontWeight: 600, fontSize: 13, cursor: 'pointer', border: '1px solid transparent' };

  return ReactDOM.createPortal(
    <div className="trp-ov" onMouseDown={e => { if (e.target === e.currentTarget && paso === 'editar') cerrar(); }}>
      <style>{TR_CSS}</style>
      <div className="trp-box" role="dialog" aria-modal="true" aria-labelledby="trp-titulo">
        {/* Encabezado */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '14px 18px', borderBottom: '1px solid var(--border)', flexShrink: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
            <Avatar nombre={origen.usuario?.nombre} apellido={origen.usuario?.apellido} size={36} />
            <ArrowLeftRight size={16} color="var(--txt-3)" aria-hidden="true" />
            {destino
              ? <Avatar nombre={destino.usuario?.nombre} apellido={destino.usuario?.apellido} size={36} />
              : <div aria-hidden="true" style={{ width: 36, height: 36, borderRadius: '50%', border: '1.5px dashed var(--border-2)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--txt-3)', fontWeight: 700 }}>?</div>}
          </div>
          <h2 id="trp-titulo" style={{ flex: 1, margin: 0, minWidth: 0, fontFamily: 'var(--font-display)', fontSize: 15, fontWeight: 700, color: 'var(--txt)', lineHeight: 1.3 }}>
            Pasar material de <span style={{ color: 'var(--accent)' }}>{nombreDe(origen)}</span> a{' '}
            <span style={{ color: destino ? 'var(--accent)' : 'var(--txt-3)' }}>{destino ? nombreDe(destino) : '…'}</span>
          </h2>
          <button type="button" aria-label="Cerrar" onClick={cerrar} className="trp-btn"
            style={{ borderRadius: 8, background: 'transparent', border: 'none', color: 'var(--txt-3)', fontSize: 24, lineHeight: 1, cursor: 'pointer' }}>×</button>
        </div>

        {paso === 'editar' ? (
          <>
            {/* Destino */}
            <div style={{ padding: '14px 18px', borderBottom: '1px solid var(--border)', background: 'var(--bg)', flexShrink: 0 }}>
              {!esAdminSede && opcionesSede.length > 1 && (
                <label style={{ display: 'block', marginBottom: 12, fontSize: 11, fontWeight: 700, color: 'var(--txt-3)', letterSpacing: '0.04em' }}>
                  MATERIAL DE LA SEDE
                  <select data-tr-sede value={sedeTr || ''} onChange={e => { setSedeSel(e.target.value); setDestinoId(''); setOnusSel([]); setValores({}); }} style={{ ...campo, marginTop: 6 }}>
                    {opcionesSede.map(s => <option key={s.id} value={s.id}>{s.nombre}</option>)}
                  </select>
                </label>
              )}
              <div id="trp-lbl-destino" style={{ fontSize: 11, fontWeight: 700, color: 'var(--txt-3)', letterSpacing: '0.04em', marginBottom: 8 }}>¿QUIÉN RECIBE?</div>
              {destinos.length === 0 ? (
                <div style={{ fontSize: 13, color: 'var(--txt-3)' }}>No hay otro técnico activo que trabaje en {nombreSedeTr}.</div>
              ) : (
                <>
                  {muchos && (
                    <input ref={destinoRef} data-tr-buscar-tec aria-label="Buscar técnico" value={buscaTec} onChange={e => setBuscaTec(e.target.value)} placeholder="Buscar técnico por nombre…" style={{ ...campo, marginBottom: 8 }} />
                  )}
                  <div role="radiogroup" aria-labelledby="trp-lbl-destino" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))', gap: 8, maxHeight: muchos ? 150 : 'none', overflowY: muchos ? 'auto' : 'visible' }}>
                    {destinosVisibles.map((t, i) => {
                      const sel = t.id === destinoId;
                      return (
                        <button key={t.id} type="button" role="radio" aria-checked={sel} data-tr-destino={t.id}
                          ref={!muchos && i === 0 ? destinoRef : undefined}
                          onClick={() => { setDestinoId(t.id); setErrDestino(''); }}
                          style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 44, padding: '6px 10px', textAlign: 'left', borderRadius: 10, cursor: 'pointer',
                            border: `1.5px solid ${sel ? 'var(--accent)' : errDestino ? 'var(--red)' : 'var(--border-2)'}`, background: sel ? 'var(--accent-glow)' : 'var(--bg-card)', color: 'var(--txt)' }}>
                          <Avatar nombre={t.usuario?.nombre} apellido={t.usuario?.apellido} size={28} />
                          <span style={{ fontSize: 13, fontWeight: sel ? 700 : 500, minWidth: 0, wordBreak: 'break-word' }}>{nombreDe(t)}</span>
                          {t.usuario?.sede?.id !== sedeTr && <Badge color="blue">De {t.usuario?.sede?.nombre || 'otra sede'}</Badge>}
                        </button>
                      );
                    })}
                    {destinosVisibles.length === 0 && <div style={{ fontSize: 12, color: 'var(--txt-3)' }}>Ningún técnico coincide</div>}
                  </div>
                  {errDestino && <div role="alert" style={{ fontSize: 12, color: 'var(--red)', fontWeight: 600, marginTop: 6 }}>{errDestino}</div>}
                </>
              )}
            </div>

            {/* Material (lo único que hace scroll) */}
            <div ref={cuerpoRef} style={{ flex: 1, overflowY: 'auto', padding: '16px 18px 4px', minHeight: 120 }}>
              {isLoading ? (
                <div style={{ padding: 24, display: 'flex', justifyContent: 'center' }}><Spinner size={22} /></div>
              ) : errorCarga ? (
                <div role="alert" style={{ fontSize: 13, color: 'var(--red)' }}>{errorCarga.response?.data?.error || 'No se pudo cargar el material del técnico'}</div>
              ) : sinMaterial ? (
                <div data-tr-vacio style={{ textAlign: 'center', padding: '28px 12px', color: 'var(--txt-3)' }}>
                  <Package size={34} aria-hidden="true" style={{ opacity: 0.5 }} />
                  <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--txt-2)', marginTop: 8 }}>{nombreDe(origen)} no tiene material para pasar</div>
                  <div style={{ fontSize: 12, marginTop: 4 }}>Cuando tenga ONUs, rollos u otros materiales asignados, aparecerán aquí.</div>
                </div>
              ) : (
                <>
                  {(onus.length > 0 || onusBloqueadas.length > 0) && (
                    <TrBloque titulo="ONUs (por código)" contador={`${onusElegidas.length} de ${onus.length}`}
                      extra={onus.length > 0 && (
                        <button type="button" data-tr-todas className="trp-btn" onClick={marcarTodas}
                          style={{ padding: '0 12px', minHeight: 40, borderRadius: 8, border: '1px solid var(--border-2)', background: 'transparent', color: 'var(--accent)', fontWeight: 600, fontSize: 12, cursor: 'pointer' }}>
                          {todasVisiblesMarcadas ? 'Quitar todas' : q ? 'Marcar las encontradas' : 'Seleccionar todas'}
                        </button>)}>
                      <input data-tr-buscar aria-label="Buscar o escanear código de ONU" value={buscar} onChange={e => { setBuscar(e.target.value); setAvisoOnu(null); }} onKeyDown={alEscanear}
                        placeholder="Buscar o escanear código y Enter" autoComplete="off" style={{ ...campo, fontFamily: 'var(--font-mono)' }} />
                      {avisoOnu && <div role="status" data-tr-aviso style={{ fontSize: 12, marginTop: 5, fontWeight: 600, color: avisoOnu.ok ? 'var(--green)' : 'var(--red)' }}>{avisoOnu.texto}</div>}
                      <div style={{ maxHeight: 220, overflowY: 'auto', marginTop: 8, border: '1px solid var(--border)', borderRadius: 10, padding: '4px 10px' }}>
                        {Object.entries(porProductoOnu).map(([prod, lista]) => (
                          <div key={prod}>
                            <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--txt-3)', padding: '8px 0 2px' }}>{prod}</div>
                            {lista.map(o => (
                              <label key={o.id} style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 40, fontSize: 13, fontFamily: 'var(--font-mono)', cursor: 'pointer', wordBreak: 'break-all' }}>
                                <input data-tr-onu={o.id} type="checkbox" checked={onusSel.includes(o.id)} onChange={() => alternar(o.id)} style={{ width: 18, height: 18, flexShrink: 0, accentColor: 'var(--accent)' }} />
                                {o.codigoPon}
                              </label>
                            ))}
                          </div>
                        ))}
                        {onusVisibles.length === 0 && onus.length > 0 && <div style={{ fontSize: 12, color: 'var(--txt-3)', padding: '10px 0' }}>Ninguna ONU coincide con «{buscar}»</div>}
                        {onusBloqueadas.length > 0 && !q && (
                          <div style={{ marginTop: 6, borderTop: onus.length ? '1px dashed var(--border)' : 'none' }}>
                            <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--txt-3)', padding: '8px 0 2px' }}>No se pueden pasar</div>
                            {onusBloqueadas.map(o => (
                              <div key={o.id} data-tr-bloqueada={o.id} style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 40, fontSize: 12.5, color: 'var(--txt-3)', opacity: 0.8, wordBreak: 'break-all' }}>
                                <input type="checkbox" disabled aria-label={`${o.codigoPon} bloqueada`} style={{ width: 18, height: 18, flexShrink: 0 }} />
                                <span><span style={{ fontFamily: 'var(--font-mono)' }}>{o.codigoPon}</span> · {o.motivo}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </TrBloque>
                  )}

                  {filasMetros.length > 0 && (
                    <TrBloque titulo="Rollos y cables (en metros)" contador={filasMetros.length}>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                        {filasMetros.map(f => <TrMaterial key={f.productoId} f={f} onCambio={v => setValores(s => ({ ...s, [f.productoId]: v }))} />)}
                      </div>
                    </TrBloque>
                  )}

                  {filasOtros.length > 0 && (
                    <TrBloque titulo="Otros materiales (por cantidad)" contador={filasOtros.length}>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                        {filasOtros.map(f => <TrMaterial key={f.productoId} f={f} onCambio={v => setValores(s => ({ ...s, [f.productoId]: v }))} />)}
                      </div>
                    </TrBloque>
                  )}

                  <div style={{ marginBottom: 16 }}>
                    <label htmlFor="trp-coment" style={{ display: 'block', fontSize: 11, fontWeight: 700, color: 'var(--txt-3)', letterSpacing: '0.04em', marginBottom: 5 }}>COMENTARIO (opcional)</label>
                    <input id="trp-coment" value={comentario} onChange={e => setComentario(e.target.value)} placeholder="Ej: el técnico se va, pasa su material" style={campo} />
                  </div>
                </>
              )}
            </div>

            {/* Pie fijo */}
            <div style={{ padding: '12px 18px', borderTop: '1px solid var(--border)', background: 'var(--bg-card)', flexShrink: 0 }}>
              <div data-tr-resumen role={msgVacio ? 'alert' : undefined} style={{ fontSize: 12.5, color: msgVacio ? 'var(--red)' : 'var(--txt-2)', fontWeight: msgVacio ? 600 : 400, marginBottom: 10, minHeight: 18 }}>
                {msgVacio
                  ? msgVacio
                  : hayAlgo
                    ? <>Se pasará{destino ? <> a <b style={{ color: 'var(--accent)' }}>{nombreDe(destino)}</b></> : ''}: <b>{resumenCorto}</b></>
                    : 'Aún no has elegido nada para pasar.'}
              </div>
              <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                <button type="button" onClick={cerrar} style={{ ...btnBase, background: 'transparent', color: 'var(--txt-2)', borderColor: 'var(--border-2)', flex: '0 0 auto' }}>Cancelar</button>
                <button type="button" data-tr-continuar onClick={intentar} disabled={sinCarga}
                  style={{ ...btnBase, background: 'var(--accent)', color: '#fff', borderColor: 'var(--accent)', flex: '1 1 200px', opacity: sinCarga ? 0.5 : 1, cursor: sinCarga ? 'not-allowed' : 'pointer' }}>
                  {textoConfirmar}
                </button>
              </div>
            </div>
          </>
        ) : (
          <>
            {/* Confirmación */}
            <div data-tr-confirmar style={{ flex: 1, overflowY: 'auto', padding: '20px 18px' }}>
              <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--txt)', fontFamily: 'var(--font-display)', marginBottom: 4 }}>¿Confirmas pasar {resumenCorto}?</div>
              <div style={{ fontSize: 13, color: 'var(--txt-2)', marginBottom: 14 }}>
                De <b>{nombreDe(origen)}</b> a <b style={{ color: 'var(--accent)' }}>{nombreDe(destino)}</b>. El cambio es directo y queda registrado.
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {onusElegidas.length > 0 && (
                  <div style={{ padding: '10px 12px', background: 'var(--bg-3)', borderRadius: 8, fontSize: 13 }}>
                    <b>{onusElegidas.length} ONU{onusElegidas.length > 1 ? 's' : ''}</b>
                    <div style={{ fontFamily: 'var(--font-mono)', fontSize: 12, color: 'var(--txt-2)', marginTop: 4, wordBreak: 'break-all' }}>{onusElegidas.map(o => o.codigoPon).join(', ')}</div>
                  </div>
                )}
                {elegidos.map(f => (
                  <div key={f.productoId} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, padding: '10px 12px', background: 'var(--bg-3)', borderRadius: 8, fontSize: 13 }}>
                    <span>{f.nombre}</span>
                    <b style={{ fontFamily: 'var(--font-mono)', whiteSpace: 'nowrap' }}>{f.n} {f.tipo === 'METROS' ? 'm' : f.unidad}</b>
                  </div>
                ))}
              </div>
              {comentario.trim() && <div style={{ fontSize: 12.5, color: 'var(--txt-3)', marginTop: 12 }}>Comentario: {comentario.trim()}</div>}
            </div>
            <div style={{ padding: '12px 18px', borderTop: '1px solid var(--border)', display: 'flex', gap: 10, justifyContent: 'flex-end', flexWrap: 'wrap', flexShrink: 0 }}>
              <button type="button" onClick={() => setPaso('editar')} disabled={mut.isPending} style={{ ...btnBase, background: 'transparent', color: 'var(--txt-2)', borderColor: 'var(--border-2)' }}>Volver</button>
              <button type="button" data-tr-enviar onClick={() => mut.mutate()} disabled={mut.isPending}
                style={{ ...btnBase, background: 'var(--accent)', color: '#fff', borderColor: 'var(--accent)', flex: '1 1 200px', opacity: mut.isPending ? 0.6 : 1, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
                {mut.isPending && <Spinner size={14} color="currentColor" />}
                {mut.isPending ? 'Pasando…' : 'Sí, pasar material'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>,
    document.body
  );
}

// ── Modal Recomponer inventario (solo ADMIN / SUPERADMIN) ─────
function ModalRecomponer({ open, onClose, tecnicos }) {
  const qc = useQueryClient();
  const [tecnicoId,  setTecnicoId]  = useState('');
  const [productoId, setProductoId] = useState('');
  const [descontar,  setDescontar]  = useState('');
  const [nota,       setNota]       = useState('');

  React.useEffect(() => {
    if (open) { setTecnicoId(''); setProductoId(''); setDescontar(''); setNota(''); }
  }, [open]);

  const { data, isLoading } = useQuery({
    queryKey: ['inventario-tecnico', tecnicoId],
    queryFn:  () => stockApi.inventarioTecnico(tecnicoId).then(r => r.data),
    enabled:  open && !!tecnicoId,
  });

  // Materiales por cantidad/metros (las ONUs con código PON se manejan aparte)
  const materiales = (data?.asignaciones || [])
    .filter(a => a.esBase !== false)   // solo el material de su sede base
    .filter(a => !(data?.onus || []).some(o => o.productoId === a.productoId))
    .map(a => ({ ...a, disponible: Number(a.cantidad) - Number(a.gastadoTotal || 0) }))
    .sort((a, b) => a.nombre.localeCompare(b.nombre));

  const material = materiales.find(m => String(m.productoId) === String(productoId));
  const n        = Number(descontar);
  const nValido  = descontar !== '' && Number.isInteger(n) && n !== 0;
  const quedara  = material && nValido ? material.disponible - n : null;
  const excede   = quedara !== null && (quedara < 0 || quedara > Number(material.cantidad));
  const unidad   = material?.unidad || 'und';
  const puedeGuardar = !!tecnicoId && !!material && nValido && !excede && nota.trim().length >= 3;

  const mut = useMutation({
    mutationFn: () => stockApi.recomponer({ tecnicoId, productoId: Number(productoId), descontar: n, nota: nota.trim() }),
    onSuccess: (res) => {
      const r = res.data;
      toast.success(`${r.producto}: ${r.disponibleAnterior} → ${r.disponibleNuevo} ${unidad}`);
      qc.invalidateQueries(['inventario-tecnico', tecnicoId]);
      qc.invalidateQueries(['tecnicos']);
      onClose();
    },
    onError: e => toast.error(e.response?.data?.error || 'Error al recomponer'),
  });

  const selectStyle = {
    width: '100%', padding: '9px 10px', background: 'var(--bg-3)', border: '1px solid var(--border-2)',
    borderRadius: 8, color: 'var(--txt)', fontSize: 13, outline: 'none', fontFamily: 'inherit',
  };
  const labelStyle = { display: 'block', fontSize: 11, fontWeight: 700, color: 'var(--txt-3)', marginBottom: 5, letterSpacing: '0.04em' };

  return (
    <Modal open={open} onClose={onClose} title="Recomponer inventario" width={500}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div>
          <label style={labelStyle}>TÉCNICO</label>
          <select value={tecnicoId} onChange={e => { setTecnicoId(e.target.value); setProductoId(''); setDescontar(''); }} style={selectStyle}>
            <option value="">Selecciona un técnico…</option>
            {(tecnicos || []).filter(t => !t.visitante).map(t => (
              <option key={t.id} value={t.id}>{t.usuario.nombre} {t.usuario.apellido}</option>
            ))}
          </select>
        </div>

        {tecnicoId && (
          <div>
            <label style={labelStyle}>MATERIAL</label>
            {isLoading ? (
              <div style={{ padding: 8 }}><Spinner size={18}/></div>
            ) : materiales.length === 0 ? (
              <div style={{ fontSize: 12, color: 'var(--txt-3)' }}>Este técnico no tiene materiales por cantidad asignados.</div>
            ) : (
              <select value={productoId} onChange={e => { setProductoId(e.target.value); setDescontar(''); }} style={selectStyle}>
                <option value="">Selecciona un material…</option>
                {materiales.map(m => (
                  <option key={m.productoId} value={m.productoId}>
                    {m.nombre} — tiene {m.disponible} {m.unidad || 'und'}
                  </option>
                ))}
              </select>
            )}
          </div>
        )}

        {material && (
          <>
            <div style={{ padding: '10px 12px', background: 'var(--bg-3)', border: '1px solid var(--border)', borderRadius: 8, fontSize: 12, color: 'var(--txt-2)' }}>
              Asignado: <b>{material.cantidad} {unidad}</b> · Gastado: <b>{material.gastadoTotal || 0}</b> · Disponible: <b>{material.disponible} {unidad}</b>
            </div>

            <Input
              label={`CANTIDAD A DESCONTAR (${unidad})`}
              type="number"
              value={descontar}
              onChange={e => setDescontar(e.target.value)}
              placeholder="Ej: 300  (negativo para devolver)"
              error={excede ? (quedara < 0 ? `Solo tiene ${material.disponible} ${unidad}` : `Superaría lo asignado (${material.cantidad} ${unidad})`) : undefined}
            />

            {quedara !== null && !excede && (
              <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--accent)' }}>
                Le quedarán {quedara} {unidad} (antes {material.disponible})
              </div>
            )}

            <Input
              label="NOTA / MOTIVO *"
              value={nota}
              onChange={e => setNota(e.target.value)}
              placeholder="Ej: consumo no registrado en órdenes de la semana"
            />
          </>
        )}

        <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', paddingTop: 14, borderTop: '1px solid var(--border)' }}>
          <Btn variant="ghost" onClick={onClose}>Cancelar</Btn>
          <Btn variant="primary" onClick={() => mut.mutate()} loading={mut.isPending} disabled={!puedeGuardar}>
            Recomponer
          </Btn>
        </div>
      </div>
    </Modal>
  );
}

// ── Modal Editar ──────────────────────────────────────────────
function ModalEditar({ open, onClose, tecnico, onCambiarSede }) {
  const qc = useQueryClient();
  const [form, setForm] = useState({ nombre:'', apellido:'', telefono:'', zonaAsignada:'', vehiculo:'' });
  const [extra, setExtra] = useState([]);   // ids de las sedes donde también trabaja
  const set = (k, v) => setForm(p => ({ ...p, [k]: v }));

  React.useEffect(() => {
    if (tecnico) {
      setForm({
        nombre:       tecnico.usuario?.nombre      || '',
        apellido:     tecnico.usuario?.apellido    || '',
        telefono:     tecnico.usuario?.telefono    || '',
        zonaAsignada: tecnico.zonaAsignada         || '',
        vehiculo:     tecnico.vehiculo             || '',
      });
      setExtra((tecnico.sedesExtra || []).map(s => s.id));
    }
  }, [tecnico]);

  const { data: sedes } = useQuery({
    queryKey: ['sedes-para-envio'],
    queryFn:  () => sedesApi.listarParaEnvio().then(r => r.data),
    enabled:  open,
  });
  const baseId = tecnico?.usuario?.sede?.id;
  const otras  = (sedes || []).filter(s => s.id !== baseId && s.activo !== false);
  const extraOriginal = (tecnico?.sedesExtra || []).map(s => s.id);
  const cambioExtra = [...extra].sort().join(',') !== [...extraOriginal].sort().join(',');
  const alternar = (id) => setExtra(p => p.includes(id) ? p.filter(x => x !== id) : [...p, id]);

  const mut = useMutation({
    mutationFn: async () => {
      await tecnicosApi.actualizar(tecnico.id, form);
      return cambioExtra ? (await tecnicosApi.sedesExtra(tecnico.id, extra)).data : null;
    },
    onSuccess:  (r) => {
      toast.success('Técnico actualizado');
      (r?.avisos || []).forEach(a => toast(a.mensaje, { icon: '⚠️', duration: 8000 }));
      qc.invalidateQueries(['tecnicos']);
      onClose();
    },
    onError:    e  => toast.error(e.response?.data?.error || 'Error'),
  });

  if (!tecnico) return null;
  return (
    <Modal open={open} onClose={onClose} title="Editar técnico" width={480}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '14px 18px', background: 'var(--bg-3)', borderRadius: 12, marginBottom: 20 }}>
        <Avatar nombre={tecnico.usuario?.nombre} apellido={tecnico.usuario?.apellido} size={48} />
        <div>
          <div style={{ fontWeight: 700, fontSize: 15 }}>{tecnico.usuario?.nombre} {tecnico.usuario?.apellido}</div>
          <div style={{ fontSize: 12, color: 'var(--txt-3)', marginTop: 2 }}>{tecnico.usuario?.email}</div>
          <div style={{ fontSize: 11, color: 'var(--txt-3)' }}>DNI: {tecnico.dni}</div>
        </div>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 20 }}>
        <Input label="Nombre"        value={form.nombre}       onChange={e => set('nombre', e.target.value)} />
        <Input label="Apellido"      value={form.apellido}     onChange={e => set('apellido', e.target.value)} />
        <Input label="Teléfono"      value={form.telefono}     onChange={e => set('telefono', e.target.value)} placeholder="9XXXXXXXX" />
        <Input label="Zona asignada" value={form.zonaAsignada} onChange={e => set('zonaAsignada', e.target.value)} placeholder="Zona Norte" />
        <div style={{ gridColumn: '1/-1' }}>
          <Input label="Vehículo" value={form.vehiculo} onChange={e => set('vehiculo', e.target.value)} placeholder="Moto / Camioneta" />
        </div>
      </div>

      {/* Sedes donde también trabaja */}
      {tecnico.puedeGestionar !== false && (
        <div style={{ marginBottom: 20, padding: '12px 14px', border: '1px solid var(--border)', borderRadius: 10, background: 'var(--bg-3)' }}>
          <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--txt-3)', letterSpacing: '0.04em', marginBottom: 4 }}>SEDES DONDE TAMBIÉN TRABAJA</div>
          <div style={{ fontSize: 11, color: 'var(--txt-3)', marginBottom: 8 }}>
            Su sede es {tecnico.usuario?.sede?.nombre || '—'}. Las que marques podrán darle órdenes y material, y recibirán lo que devuelva de ellas.
          </div>
          {otras.length === 0 ? (
            <div style={{ fontSize: 12, color: 'var(--txt-3)' }}>No hay otras sedes.</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {otras.map(s => (
                <label key={s.id} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: 'var(--txt)', cursor: 'pointer' }}>
                  <input type="checkbox" checked={extra.includes(s.id)} onChange={() => alternar(s.id)} />
                  {s.nombre}
                </label>
              ))}
            </div>
          )}
          {onCambiarSede && (
            <div style={{ marginTop: 10, paddingTop: 10, borderTop: '1px dashed var(--border)' }}>
              <Btn variant="ghost" size="sm" icon={<Building2 size={12}/>} onClick={() => onCambiarSede(tecnico)}>
                Cambiar de sede…
              </Btn>
            </div>
          )}
        </div>
      )}

      <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', paddingTop: 16, borderTop: '1px solid var(--border)' }}>
        <Btn variant="ghost" onClick={onClose}>Cancelar</Btn>
        <Btn variant="primary" onClick={() => mut.mutate()} loading={mut.isPending}>Guardar cambios</Btn>
      </div>
    </Modal>
  );
}

// ── Modal Cambiar de sede ─────────────────────────────────────
// Pasa al técnico a OTRA sede base llevándose todo su material (lo de la sede anterior).
function ModalCambiarSede({ open, onClose, tecnico }) {
  const qc = useQueryClient();
  const [sedeId,    setSedeId]    = useState('');
  const [motivo,    setMotivo]    = useState('');
  const [confirmar, setConfirmar] = useState(false);

  React.useEffect(() => { if (open) { setSedeId(''); setMotivo(''); setConfirmar(false); } }, [open, tecnico?.id]);

  const { data: sedes } = useQuery({
    queryKey: ['sedes-para-envio'],
    queryFn:  () => sedesApi.listarParaEnvio().then(r => r.data),
    enabled:  open,
  });
  const baseId = tecnico?.usuario?.sede?.id;
  const destinos = (sedes || []).filter(s => s.id !== baseId && s.activo !== false);

  const { data: plan, isFetching, error: errPlan } = useQuery({
    queryKey: ['cambio-sede', tecnico?.id, sedeId],
    queryFn:  () => tecnicosApi.resumenCambioSede(tecnico.id, sedeId).then(r => r.data),
    enabled:  open && !!tecnico?.id && !!sedeId,
    staleTime: 0,
    retry: false,
  });

  const mut = useMutation({
    mutationFn: () => tecnicosApi.cambiarSede(tecnico.id, { sedeId, motivo: motivo.trim() }),
    onSuccess: () => {
      toast.success(`${tecnico.usuario?.nombre} ahora es de ${plan?.a?.nombre || 'la nueva sede'}`);
      qc.invalidateQueries(['tecnicos']);
      qc.invalidateQueries(['inventario-tecnico']);
      onClose();
    },
    onError: e => {
      toast.error(e.response?.data?.error || 'Error al cambiar de sede');
      qc.invalidateQueries(['cambio-sede', tecnico?.id, sedeId]);
      setConfirmar(false);
    },
  });

  if (!tecnico) return null;
  const nombre = `${tecnico.usuario?.nombre || ''} ${tecnico.usuario?.apellido || ''}`.trim();
  const b = plan?.bloqueos;
  const hayMaterial = plan && (plan.items.length > 0 || plan.onus.length > 0 || plan.recojos > 0);
  const puede = !!plan && !plan.hayBloqueos && motivo.trim().length >= 3;

  const lineaItem = (it) => {
    if (it.tipo === 'ONU') return `${it.unidades} ONU${it.unidades !== 1 ? 's' : ''} de ${it.producto}`;
    if (it.tipo === 'METROS') {
      const partes = [];
      if (it.rollos > 0) partes.push(`${it.rollos} rollo${it.rollos !== 1 ? 's' : ''}`);
      if (it.sueltos !== 0) partes.push(`${it.sueltos} m`);
      return it.deuda > 0 ? `${it.producto}: debe ${it.deuda} m (la deuda también pasa)` : `${it.producto}: ${partes.join(' + ')} (${it.metros} m)`;
    }
    return it.deuda > 0 ? `${it.producto}: debe ${it.deuda} (la deuda también pasa)` : `${it.unidades} de ${it.producto}`;
  };

  const selectStyle = {
    width: '100%', padding: '9px 10px', background: 'var(--bg-3)', border: '1px solid var(--border-2)',
    borderRadius: 8, color: 'var(--txt)', fontSize: 13, outline: 'none', fontFamily: 'inherit',
  };
  const labelStyle = { display: 'block', fontSize: 11, fontWeight: 700, color: 'var(--txt-3)', marginBottom: 5, letterSpacing: '0.04em' };

  return (
    <Modal open={open} onClose={onClose} title="Cambiar de sede" width={520}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 16px', background: 'var(--bg-3)', borderRadius: 10 }}>
          <Avatar nombre={tecnico.usuario?.nombre} apellido={tecnico.usuario?.apellido} size={36} />
          <div>
            <div style={{ fontSize: 13, fontWeight: 700 }}>{nombre}</div>
            <div style={{ fontSize: 11, color: 'var(--txt-3)' }}>Hoy es de {tecnico.usuario?.sede?.nombre || '—'}</div>
          </div>
        </div>

        <div>
          <label style={labelStyle}>PASA A LA SEDE</label>
          <select value={sedeId} onChange={e => { setSedeId(e.target.value); setConfirmar(false); }} style={selectStyle}>
            <option value="">Selecciona la sede…</option>
            {destinos.map(s => <option key={s.id} value={s.id}>{s.nombre}</option>)}
          </select>
        </div>

        {sedeId && isFetching && <div style={{ padding: 8 }}><Spinner size={18}/></div>}
        {sedeId && errPlan && (
          <div style={{ fontSize: 12, color: 'var(--red)', padding: '8px 12px', background: 'var(--red-bg)', borderRadius: 8, borderLeft: '3px solid var(--red)' }}>
            {errPlan.response?.data?.error || 'No se pudo revisar el cambio'}
          </div>
        )}

        {plan && !isFetching && (
          <>
            <div style={{ padding: '10px 12px', background: 'var(--bg-3)', border: '1px solid var(--border)', borderRadius: 8, fontSize: 12, color: 'var(--txt-2)' }}>
              <div style={{ fontWeight: 700, marginBottom: 6, color: 'var(--txt)' }}>Se mueve de {plan.de.nombre} a {plan.a.nombre}</div>
              {!hayMaterial ? (
                <div>No tiene material de {plan.de.nombre}.</div>
              ) : (
                <ul style={{ margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 2 }}>
                  {plan.items.map(it => <li key={it.productoId}>{lineaItem(it)}</li>)}
                  {plan.recojos > 0 && <li>{plan.recojos} equipo{plan.recojos !== 1 ? 's' : ''} recogido{plan.recojos !== 1 ? 's' : ''} en mano</li>}
                </ul>
              )}
              {plan.onus.length > 0 && (
                <div style={{ marginTop: 6, fontFamily: 'var(--font-mono)', fontSize: 11, color: '#7c3aed' }}>◈ {plan.onus.map(o => o.codigoPon).join(', ')}</div>
              )}
              <div style={{ marginTop: 6, color: 'var(--txt-3)' }}>
                Lo que tenga de otras sedes donde también trabaja se queda donde está. Mejor hazlo cuando no esté trabajando.
              </div>
            </div>

            {plan.hayBloqueos && (
              <div style={{ fontSize: 12, color: 'var(--red)', padding: '10px 12px', background: 'var(--red-bg)', borderRadius: 8, borderLeft: '3px solid var(--red)', display: 'flex', flexDirection: 'column', gap: 4 }}>
                <div style={{ fontWeight: 700 }}>Antes de cambiarlo, resuelve esto:</div>
                {b.devoluciones.map(d => <div key={`d${d.id}`}>• Devolución #{d.id} pendiente de revisar en {plan.de.nombre}</div>)}
                {b.recojosEnRevision.length > 0 && <div>• {b.recojosEnRevision.length} equipo(s) en revisión en {plan.de.nombre}</div>}
                {b.ordenes.map(o => (
                  <div key={o.id}>
                    • Orden <a href={`/ordenes/${o.id}`} target="_blank" rel="noreferrer" style={{ color: 'inherit', fontWeight: 700 }}>{o.nServicio || o.id.slice(0, 8)}</a>
                    {o.abonado ? ` (${o.abonado})` : ''} de {o.sede || 'otra sede'} que no podrá atender: libérala o reasígnala
                  </div>
                ))}
                {b.dni && <div>• {b.dni}</div>}
              </div>
            )}

            <Input
              label="MOTIVO *"
              value={motivo}
              onChange={e => setMotivo(e.target.value)}
              placeholder="Ej: lo trasladan a la sede de Naranjillo"
            />
          </>
        )}

        {confirmar && plan && (
          <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--txt)', padding: '10px 12px', background: 'rgba(217,119,6,0.1)', borderRadius: 8, border: '1px solid rgba(217,119,6,0.3)' }}>
            {nombre} pasará a ser de {plan.a.nombre} y su material de {plan.de.nombre} se mueve con él. ¿Confirmas?
          </div>
        )}

        <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', paddingTop: 14, borderTop: '1px solid var(--border)' }}>
          <Btn variant="ghost" onClick={onClose}>Cancelar</Btn>
          {!confirmar ? (
            <Btn variant="primary" onClick={() => setConfirmar(true)} disabled={!puede}>Cambiar de sede</Btn>
          ) : (
            <Btn variant="primary" onClick={() => mut.mutate()} loading={mut.isPending}>Sí, cambiar</Btn>
          )}
        </div>
      </div>
    </Modal>
  );
}

// ── Modal Contraseña ──────────────────────────────────────────
function ModalPassword({ open, onClose, tecnico }) {
  const [password,  setPassword]  = useState('');
  const [confirmar, setConfirmar] = useState('');
  const [error,     setError]     = useState('');

  const mut = useMutation({
    mutationFn: () => tecnicosApi.resetPassword(tecnico.id, { password }),
    onSuccess:  () => { toast.success('Contraseña actualizada'); onClose(); setPassword(''); setConfirmar(''); },
    onError:    e  => toast.error(e.response?.data?.error || 'Error'),
  });

  const handleGuardar = () => {
    if (!password || password.length < 6) { setError('Mínimo 6 caracteres'); return; }
    if (password !== confirmar)            { setError('Las contraseñas no coinciden'); return; }
    setError('');
    mut.mutate();
  };

  if (!tecnico) return null;
  return (
    <Modal open={open} onClose={onClose} title="Cambiar contraseña" width={380}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 16px', background: 'var(--bg-3)', borderRadius: 10, marginBottom: 18 }}>
        <Avatar nombre={tecnico.usuario?.nombre} apellido={tecnico.usuario?.apellido} size={36} />
        <div style={{ fontSize: 13, fontWeight: 600 }}>{tecnico.usuario?.nombre} {tecnico.usuario?.apellido}</div>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginBottom: 16 }}>
        <Input label="Nueva contraseña" type="password" value={password}  onChange={e => setPassword(e.target.value)}  placeholder="Mínimo 6 caracteres" />
        <Input label="Confirmar"        type="password" value={confirmar} onChange={e => setConfirmar(e.target.value)} placeholder="Repite la contraseña" />
        {error && (
          <div style={{ fontSize: 12, color: 'var(--red)', padding: '8px 12px', background: 'var(--red-bg)', borderRadius: 8, borderLeft: '3px solid var(--red)' }}>
            {error}
          </div>
        )}
      </div>
      <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', paddingTop: 14, borderTop: '1px solid var(--border)' }}>
        <Btn variant="ghost" onClick={onClose}>Cancelar</Btn>
        <Btn variant="primary" onClick={handleGuardar} loading={mut.isPending}>Cambiar contraseña</Btn>
      </div>
    </Modal>
  );
}

// ── Página principal ──────────────────────────────────────────
export default function TecnicosPage() {
  const qc      = useQueryClient();
  const usuario = useAuthStore(s => s.usuario);
  const [showCrear,       setShowCrear]       = useState(false);
  const [showRecomponer,  setShowRecomponer]  = useState(false);
  const [tecnicoEditar,   setTecnicoEditar]   = useState(null);
  const [tecnicoPass,     setTecnicoPass]     = useState(null);
  const [tecnicoInventario, setTecnicoInventario] = useState(null);
  const [tecnicoTraspaso, setTecnicoTraspaso] = useState(null);
  const [tecnicoSede,     setTecnicoSede]     = useState(null);
  const [filtroOrigen,    setFiltroOrigen]    = useState('todos');   // todos | propios | otras

  const { data: tecnicos, isLoading } = useQuery({
    queryKey: ['tecnicos'],
    queryFn:  () => tecnicosApi.listar().then(r => r.data),
  });
  const propios    = (tecnicos || []).filter(t => !t.visitante);
  const visitantes = (tecnicos || []).filter(t => t.visitante);
  const lista = filtroOrigen === 'propios' ? propios : filtroOrigen === 'otras' ? visitantes : (tecnicos || []);

  const toggleActivoMut = useMutation({
    mutationFn: ({ id, activo }) => tecnicosApi.actualizar(id, { activo }),
    onSuccess:  (_, { activo }) => {
      toast.success(activo ? '✓ Técnico habilitado' : 'Técnico deshabilitado');
      qc.invalidateQueries(['tecnicos']);
    },
    onError: () => toast.error('Error al cambiar estado'),
  });

  return (
    <div style={{ padding: 28 }} className="animate-fade">

      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: 24 }}>
        <div>
          <h1 style={{ fontFamily: 'var(--font-display)', fontSize: 22, fontWeight: 800, letterSpacing: '-0.02em', color: 'var(--txt)' }}>
            Técnicos
          </h1>
          <p style={{ color: 'var(--txt-3)', fontSize: 12, marginTop: 4 }}>
            {propios.length} técnico{propios.length !== 1 ? 's' : ''} en {usuario?.sede?.nombre || 'tu sede'}
            {visitantes.length > 0 && ` · ${visitantes.length} de otra sede`}
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
          {['ADMIN', 'SUPERADMIN'].includes(usuario?.rol) && (
            <Btn variant="ghost" size="sm" icon={<Package size={13}/>} onClick={() => setShowRecomponer(true)}>
              Recomponer
            </Btn>
          )}
          {usuario?.rol !== 'SUPERVISOR' && (
          <Btn variant="primary" size="sm" icon={<UserPlus size={13}/>} onClick={() => setShowCrear(true)}>
            Nuevo técnico
          </Btn>
          )}
        </div>
      </div>

      {visitantes.length > 0 && (
        <div style={{ display: 'flex', gap: 6, marginBottom: 14 }}>
          {[['todos', 'Todos'], ['propios', 'De mi sede'], ['otras', 'De otras sedes']].map(([id, label]) => (
            <Btn key={id} size="sm" variant={filtroOrigen === id ? 'primary' : 'ghost'} onClick={() => setFiltroOrigen(id)}>{label}</Btn>
          ))}
        </div>
      )}

      {isLoading ? (
        <div style={{ display: 'flex', justifyContent: 'center', padding: 60 }}><Spinner size={28}/></div>
      ) : (tecnicos || []).length === 0 ? (
        <Empty icon="👷" title="Sin técnicos registrados" subtitle="Agrega tu primer técnico instalador"/>
      ) : (
        <Card style={{ padding: 0, overflow: 'hidden' }}>
          {lista.map((t, idx) => {
            const inventarioAbierto = tecnicoInventario?.id === t.id;
            const gestiona = t.puedeGestionar !== false;   // el admin de una sede extra solo ve y asigna
            return (
              <React.Fragment key={t.id}>
                <div style={{
                  display: 'flex', alignItems: 'center', gap: 14,
                  padding: '14px 18px',
                  borderBottom: (idx < lista.length - 1 && !inventarioAbierto) ? '1px solid var(--border)' : 'none',
                  transition: 'background .15s',
                }}
                  className="tec-row"
                  onMouseEnter={e => e.currentTarget.style.background = 'var(--bg-2)'}
                  onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                >
                  {/* Avatar */}
                  <div style={{ opacity: t.activo ? 1 : 0.4, display: 'flex' }}>
                    <Avatar nombre={t.usuario.nombre} apellido={t.usuario.apellido} size={42} />
                  </div>

                  {/* Info principal */}
                    <div style={{ flex: 1, minWidth: 0, opacity: t.activo ? 1 : 0.4 }}>                
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4, flexWrap: 'wrap' }}>
                      <span style={{ fontWeight: 700, fontSize: 14, color: 'var(--txt)' }}>
                        {t.usuario.nombre} {t.usuario.apellido}
                      </span>
                      <Badge color={t.activo ? 'green' : 'gray'}>{t.activo ? '● Activo' : '○ Inactivo'}</Badge>
                      {t.visitante && <Badge color="blue">De {t.sedeBase?.nombre || 'otra sede'}</Badge>}
                      {t.soloMaterial && <Badge color="gray">Ya no trabaja aquí · tiene material</Badge>}
                      {!t.visitante && (t.sedesExtra || []).length > 0 && (
                        <Badge color="blue">También en: {t.sedesExtra.map(s => s.nombre).join(', ')}</Badge>
                      )}
                      {t._count?.ordenes > 0 && (
                        <Badge color="yellow">{t._count.ordenes} orden{t._count.ordenes !== 1 ? 'es' : ''}</Badge>
                      )}
                    </div>
                    <div className="tec-info-meta" style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
                      {[
                        { icon: <Mail size={11}/>,       val: t.usuario.email,              hide: false },
                        { icon: <Phone size={11}/>,      val: t.usuario.telefono || '—',    hide: true  },
                        { icon: <CreditCard size={11}/>, val: `DNI: ${t.dni}`,              hide: false },
                        { icon: <MapPin size={11}/>,     val: t.zonaAsignada || 'Sin zona', hide: true  },
                        { icon: <Car size={11}/>,        val: t.vehiculo || 'Sin vehículo', hide: true  },
                      ].map((item, i) => (
                        <div key={i}
                          className={item.hide ? 'tec-meta-hide' : ''}
                          style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 11, color: 'var(--txt-3)' }}>
                          {item.icon} {item.val}
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Acciones */}
                  <div className="tec-acciones" style={{ display: 'flex', gap: 5, flexShrink: 0, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                    {/* Botones */}
                      <Btn
                        variant={inventarioAbierto ? 'primary' : 'ghost'}
                        size="sm"
                        icon={<Package size={11}/>}
                        onClick={() => setTecnicoInventario(prev => prev?.id === t.id ? null : t)}
                      >
                        <span className="tec-btn-label">Inventario</span>
                      </Btn>
                      {usuario?.rol !== 'SUPERVISOR' && gestiona && (<>
                      <Btn variant="ghost" size="sm" icon={<Pencil size={11}/>}   onClick={() => setTecnicoEditar(t)}>
                        <span className="tec-btn-label">Editar</span>
                      </Btn>
                      <Btn variant="ghost" size="sm" icon={<Lock size={11}/>}     onClick={() => setTecnicoPass(t)}>
                        <span className="tec-btn-label">Contraseña</span>
                      </Btn>
                      <Btn
                        variant={t.activo ? 'danger' : 'ghost'}
                        size="sm"
                        icon={t.activo ? <PowerOff size={11}/> : <Power size={11} color="#22c55e"/>}
                        style={!t.activo ? {
                          color: '#22c55e',
                          borderColor: 'rgba(34,197,94,0.4)',
                          background: 'rgba(34,197,94,0.08)',
                        } : {}}                    
                        onClick={() => toggleActivoMut.mutate({ id: t.id, activo: !t.activo })}
                        loading={toggleActivoMut.isPending}>
                        <span className="tec-btn-label">{t.activo ? 'Deshabilitar' : 'Habilitar'}</span>
                      </Btn>
                      </>)}
                  </div>
                </div>

                {/* Inventario desglosado inline */}
                {inventarioAbierto && (
                  <PanelInventario tecnico={t} onClose={() => setTecnicoInventario(null)}
                    onTraspaso={['ADMIN', 'SUPERADMIN', 'OPERADOR_NOC'].includes(usuario?.rol) ? () => setTecnicoTraspaso(t) : undefined} />
                )}
              </React.Fragment>
            );
          })}
        </Card>
      )}

      <ModalCrear       open={showCrear}             onClose={() => setShowCrear(false)} />
      <ModalRecomponer  open={showRecomponer}        onClose={() => setShowRecomponer(false)} tecnicos={tecnicos} />
      <ModalTraspaso    open={!!tecnicoTraspaso}      onClose={() => setTecnicoTraspaso(null)}   origen={tecnicoTraspaso} tecnicos={tecnicos} />
      <ModalEditar      open={!!tecnicoEditar}        onClose={() => setTecnicoEditar(null)}    tecnico={tecnicoEditar}
                        onCambiarSede={(t) => { setTecnicoEditar(null); setTecnicoSede(t); }} />
      <ModalCambiarSede open={!!tecnicoSede}          onClose={() => setTecnicoSede(null)}       tecnico={tecnicoSede} />
      <ModalPassword    open={!!tecnicoPass}          onClose={() => setTecnicoPass(null)}       tecnico={tecnicoPass} />
    </div>
  );
}