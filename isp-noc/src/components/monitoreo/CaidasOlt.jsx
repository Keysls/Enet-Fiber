import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import * as XLSX from 'xlsx';
import { ArrowUp, ArrowDown, History, MapPin, Printer, FileSpreadsheet, Search, X, Siren, TrendingDown, Filter } from 'lucide-react';
import { monitoreoApi } from '../../services/api';
import { Card, Btn, Spinner, Empty } from '../ui';
import { fechaHoraPeru, horaPeru, diaHoraPeru, duracion, esHoyPeru, diaISOPeru } from '../../utils/monitoreo';
import BarrasCaidas, { LeyendaTipos, COLOR_TIPO } from './BarrasCaidas';
import { imprimirHtml, esc, slug, fechaArchivo } from './ExportarOnus';

export const FILTRO_CAIDAS_INICIAL = { periodo: '24h', desde: '', hasta: '', puerto: '', tipo: '', soloActivas: false, q: '', hora: null, grupo: null };

const PERIODOS = [
  { k: 'hoy', label: 'Hoy' }, { k: '24h', label: '24 h' }, { k: '7d', label: '7 días' }, { k: '30d', label: '30 días' }, { k: 'rango', label: 'Rango' },
];
const HORAS_PERIODO = { '24h': 24, '7d': 168, '30d': 720 };

export const paramsPeriodo = (f) => {
  if (f.periodo === 'hoy') { const h = diaISOPeru(); return { desde: h, hasta: h }; }
  if (f.periodo === 'rango') return { ...(f.desde && { desde: f.desde }), ...(f.hasta && { hasta: f.hasta }) };
  return { horas: HORAS_PERIODO[f.periodo] || 24 };
};
const textoPeriodo = (f, data) => (f.periodo === 'rango' ? `${f.desde || '…'} a ${f.hasta || '…'}` : PERIODOS.find(p => p.k === f.periodo)?.label || '')
  + (data ? ` (${fechaHoraPeru(data.desde)} – ${fechaHoraPeru(data.hasta)})` : '');

const colorTipo = (e) => COLOR_TIPO[e] || COLOR_TIPO.otros;
const hora0 = (t) => new Date(t).getTime();
const textoHora = (v) => (esHoyPeru(v) ? horaPeru(v) : diaHoraPeru(v));
const textoDuracion = (i) => {
  if (i.recuperadaEn) return `volvió a las ${textoHora(i.recuperadaEn)} · ${duracion((i.duracionMin ?? 0) * 60000)}`;
  if (i.sigueCaida) return `sigue caída · ${duracion((i.duracionMin ?? 0) * 60000)}`;
  return 'sin dato';
};
const nombreCliente = (i) => i.nombre || i.cliente?.abonado || 'Sin nombre';
const detalleCliente = (i) => (i.cliente ? [i.cliente.abonado, i.cliente.contrato].filter(Boolean).join(' · ') : '');

const ORD = {
  hora:     (i) => hora0(i.ocurridoEn),
  puerto:   (i) => i.puerto,
  id:       (i) => i.onuId,
  cliente:  (i) => nombreCliente(i).toLowerCase(),
  serie:    (i) => i.serie || '',
  caida:    (i) => i.estadoNuevo,
  duracion: (i) => (i.duracionMin == null ? null : i.duracionMin),
};

const estiloSel = { padding: '6px 10px', background: 'var(--bg-3)', border: '1px solid var(--border-2)', borderRadius: 6, color: 'var(--txt)', fontSize: 12 };
const lbl = { fontSize: 10, color: 'var(--txt-3)', fontFamily: 'var(--font-mono)', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 4 };

function Tarjeta({ titulo, valor, color }) {
  return (
    <div style={{ flex: '1 1 130px', padding: '10px 14px', borderRadius: 8, background: 'var(--bg-2)', border: '1px solid var(--border)' }}>
      <div style={{ fontSize: 10, color: 'var(--txt-3)', fontFamily: 'var(--font-mono)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>{titulo}</div>
      <div style={{ fontSize: 22, fontWeight: 700, color: color || 'var(--txt)', fontFamily: 'var(--font-mono)' }}>{valor}</div>
    </div>
  );
}

function Chip({ children, onQuitar }) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '3px 6px 3px 11px', borderRadius: 14, fontSize: 12, fontWeight: 600, background: 'var(--accent-glow)', color: 'var(--accent)', border: '1px solid var(--accent)' }}>
      {children}
      <button title="Quitar filtro" onClick={onQuitar} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'inherit', display: 'inline-flex', padding: 0 }}><X size={13} /></button>
    </span>
  );
}

// ── Exportar ──────────────────────────────────────────────────
const filasExport = (lista) => lista.map(i => ({
  hora: fechaHoraPeru(i.ocurridoEn), puerto: i.puerto, id: i.onuId, cliente: nombreCliente(i), contrato: detalleCliente(i),
  serie: i.serie || '', caida: `${i.estadoAnterior} → ${i.estadoNuevo}`, recuperada: i.recuperadaEn ? fechaHoraPeru(i.recuperadaEn) : '',
  duracion: i.recuperadaEn || i.sigueCaida ? duracion((i.duracionMin ?? 0) * 60000) : '', estado: i.sigueCaida ? 'Sigue caída' : i.recuperadaEn ? 'Recuperada' : '—',
}));

const exportarExcel = ({ lista, meta }) => {
  const f = filasExport(lista);
  const cab = ['Hora (Perú)', 'Puerto', 'ID', 'Cliente', 'Abonado / contrato', 'Serie', 'Caída', 'Recuperada', 'Duración', 'Estado'];
  const ws = XLSX.utils.aoa_to_sheet([cab, ...f.map(r => [r.hora, r.puerto, r.id, r.cliente, r.contrato, r.serie, r.caida, r.recuperada, r.duracion, r.estado])]);
  ws['!cols'] = [18, 10, 6, 34, 30, 16, 22, 18, 14, 12].map(wch => ({ wch }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Caídas');
  XLSX.writeFile(wb, `${slug(meta.olt)}_caidas_${fechaArchivo()}.xlsx`);
};

const imprimirCaidas = ({ lista, meta, tot }) => {
  const f = filasExport(lista);
  const cuerpo = f.map((r, k) => `<tr><td>${esc(r.hora)}</td><td>${esc(r.puerto)}</td><td>${esc(r.id)}</td><td><b>${esc(r.cliente)}</b>${r.contrato && r.contrato !== r.cliente ? `<br><small>${esc(r.contrato)}</small>` : ''}</td>
    <td>${esc(r.serie)}</td><td><span class="chip" style="color:${colorTipo(lista[k].estadoNuevo)}">${esc(r.caida)}</span></td>
    <td style="color:${lista[k].sigueCaida ? '#dc2626' : '#16a34a'}">${esc(lista[k].recuperadaEn ? `volvió ${horaPeru(lista[k].recuperadaEn)} · ${r.duracion}` : lista[k].sigueCaida ? `sigue caída · ${r.duracion}` : '—')}</td></tr>`).join('');
  imprimirHtml(`<!doctype html><html lang="es"><head><meta charset="utf-8"><title>${esc(meta.olt)} caídas</title><style>
    @page { size: A4 landscape; margin: 12mm; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    body { margin: 0; background: #fff; color: #111827; font: 12px/1.4 Arial, Helvetica, sans-serif; }
    header { display: flex; gap: 14px; align-items: center; border-bottom: 2px solid #111827; padding-bottom: 8px; margin-bottom: 10px; }
    header img { height: 44px; } header h1 { font-size: 18px; margin: 0 0 2px; }
    .meta { color: #374151; font-size: 11px; }
    .tot { margin: 8px 0 14px; padding: 6px 10px; border: 1px solid #d1d5db; border-radius: 4px; font-size: 11px; }
    table { width: 100%; border-collapse: collapse; }
    th, td { border: 0.5px solid #9ca3af; padding: 3px 6px; text-align: left; vertical-align: top; }
    th { background: #f3f4f6; font-size: 10px; text-transform: uppercase; } small { color: #4b5563; }
    thead { display: table-header-group; } tr { page-break-inside: avoid; }
    .chip { font-weight: 700; font-family: Consolas, monospace; font-size: 11px; }
  </style></head><body>
  <header><img src="${esc(`${window.location.origin}/logo-e.png`)}" alt="" onerror="this.style.display='none'"><div>
    <h1>Enet Fiber · Caídas de ONUs</h1>
    <div class="meta"><b>OLT:</b> ${esc(meta.olt)} · <b>Sede:</b> ${esc(meta.sede || '—')}</div>
    <div class="meta"><b>Periodo:</b> ${esc(meta.periodo)} (hora Perú) · <b>Filtros:</b> ${esc(meta.filtros)}</div>
    <div class="meta"><b>Generado:</b> ${esc(fechaHoraPeru(new Date()))}</div>
  </div></header>
  <div class="tot"><b>Caídas listadas: ${tot.total}</b> · siguen caídas: <b style="color:#dc2626">${tot.siguen}</b> · recuperadas: <b style="color:#16a34a">${tot.recuperadas}</b> · puertos afectados: <b>${tot.puertos}</b></div>
  ${lista.length ? `<table><thead><tr><th>Hora</th><th>Puerto</th><th>ID</th><th>Cliente</th><th>Serie</th><th>Caída</th><th>Duración</th></tr></thead><tbody>${cuerpo}</tbody></table>` : '<p>Sin caídas con este filtro.</p>'}
  </body></html>`);
};

// ── Pestaña Caídas ────────────────────────────────────────────
export default function CaidasOlt({ oltId, olt, sede, slots, filtro, setFiltro, onHistorial, onIrAPuerto }) {
  const [orden, setOrden] = useState({ k: 'hora', dir: 'desc' });
  const cambiar = (patch) => setFiltro(f => ({ ...f, ...patch }));
  const periodoListo = filtro.periodo !== 'rango' || (filtro.desde && filtro.hasta);

  const { data, isLoading, isFetching, error } = useQuery({
    queryKey: ['monitoreo-caidas', oltId, filtro.periodo, filtro.desde, filtro.hasta, filtro.puerto, filtro.tipo],
    enabled: !!oltId && !!periodoListo,
    retry: false,
    refetchInterval: 60000,
    placeholderData: keepPreviousData,
    queryFn: () => monitoreoApi.caidas(oltId, { ...paramsPeriodo(filtro), ...(filtro.puerto && { puerto: filtro.puerto }), ...(filtro.tipo && { tipo: filtro.tipo }) }).then(r => r.data),
  });

  const puertos = useMemo(() => slots.flatMap(s => s.puertos.map(p => p.puerto)), [slots]);
  const q = filtro.q.trim().toLowerCase();

  // Base: lo que pide el usuario salvo "solo activas" (así las tarjetas siguen mostrando las recuperadas)
  const base = useMemo(() => (data?.items || []).filter(i => {
    if (filtro.hora) { const t = hora0(i.ocurridoEn); const h0 = hora0(filtro.hora); if (t < h0 || t >= h0 + 3600000) return false; }
    if (filtro.grupo) {
      const g = filtro.grupo;
      if (i.puerto !== g.puerto || !g.onuIds.includes(i.onuId)) return false;
      const t = hora0(i.ocurridoEn);
      if (t < hora0(g.desde) - 60000 || t > hora0(g.hasta) + 60000) return false;
    }
    if (q && ![i.nombre, i.serie, i.cliente?.abonado, i.cliente?.contrato].some(v => v && String(v).toLowerCase().includes(q))) return false;
    return true;
  }), [data, filtro.hora, filtro.grupo, q]);

  const lista = useMemo(() => {
    const r = filtro.soloActivas ? base.filter(i => i.sigueCaida) : base;
    const f = ORD[orden.k], d = orden.dir === 'asc' ? 1 : -1;
    return [...r].sort((a, b) => {
      const va = f(a), vb = f(b);
      if (va == null && vb == null) return 0;
      if (va == null) return 1;
      if (vb == null) return -1;
      return (typeof va === 'string' ? va.localeCompare(vb, undefined, { numeric: true }) : va - vb) * d;
    });
  }, [base, filtro.soloActivas, orden]);

  const tot = useMemo(() => ({
    total: base.length, siguen: base.filter(i => i.sigueCaida).length, recuperadas: base.filter(i => i.recuperadaEn).length,
    puertos: new Set(base.map(i => i.puerto)).size,
  }), [base]);

  const alternar = (k) => setOrden(o => (o.k !== k ? { k, dir: k === 'hora' ? 'desc' : 'asc' } : { k, dir: o.dir === 'asc' ? 'desc' : 'asc' }));
  const th = { textAlign: 'left', padding: '8px 10px', fontSize: 10, color: 'var(--txt-3)', fontFamily: 'var(--font-mono)', textTransform: 'uppercase', letterSpacing: '0.06em', borderBottom: '1px solid var(--border)', whiteSpace: 'nowrap', position: 'sticky', top: 0, zIndex: 1, background: 'var(--bg-2)' };
  const td = { padding: '8px 10px', fontSize: 12, borderBottom: '1px solid var(--border)', verticalAlign: 'top' };
  const cab = (k, label) => (
    <th style={{ ...th, cursor: 'pointer', userSelect: 'none' }} onClick={() => alternar(k)}>
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>{label}{orden.k === k && (orden.dir === 'asc' ? <ArrowUp size={10} /> : <ArrowDown size={10} />)}</span>
    </th>
  );

  const textoFiltros = [
    filtro.puerto && `puerto ${filtro.puerto}`, filtro.tipo && `tipo ${filtro.tipo}`, filtro.soloActivas && 'solo las que siguen caídas',
    filtro.hora && `hora ${horaPeru(filtro.hora)}–${horaPeru(hora0(filtro.hora) + 3600000)}`, filtro.grupo && `grupo ${filtro.grupo.puerto}`, q && `búsqueda "${filtro.q.trim()}"`,
  ].filter(Boolean).join(' · ') || 'ninguno';
  const meta = { olt: olt?.nombre || '', sede, periodo: textoPeriodo(filtro, data), filtros: textoFiltros };
  const horaChip = filtro.hora ? `${horaPeru(filtro.hora)}–${horaPeru(hora0(filtro.hora) + 3600000)}` : null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <Card>
        <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <div>
            <div style={lbl}>Periodo</div>
            <div style={{ display: 'flex', gap: 5 }}>
              {PERIODOS.map(p => {
                const act = filtro.periodo === p.k;
                return <button key={p.k} onClick={() => cambiar({ periodo: p.k, hora: null, grupo: null })}
                  style={{ padding: '5px 11px', borderRadius: 6, fontSize: 12, fontWeight: 700, cursor: 'pointer', border: `1px solid ${act ? 'var(--accent)' : 'var(--border-2)'}`, background: act ? 'var(--accent-glow)' : 'transparent', color: act ? 'var(--accent)' : 'var(--txt-3)' }}>{p.label}</button>;
              })}
            </div>
          </div>
          {filtro.periodo === 'rango' && (
            <div style={{ display: 'flex', gap: 6, alignItems: 'flex-end' }}>
              <div><div style={lbl}>Desde</div><input type="date" value={filtro.desde} max={filtro.hasta || undefined} onChange={e => cambiar({ desde: e.target.value, hora: null, grupo: null })} style={estiloSel} /></div>
              <div><div style={lbl}>Hasta</div><input type="date" value={filtro.hasta} min={filtro.desde || undefined} onChange={e => cambiar({ hasta: e.target.value, hora: null, grupo: null })} style={estiloSel} /></div>
            </div>
          )}
          <div>
            <div style={lbl}>Puerto</div>
            <select value={filtro.puerto} onChange={e => cambiar({ puerto: e.target.value, grupo: null })} style={estiloSel}>
              <option value="">Todos</option>
              {puertos.map(p => <option key={p} value={p}>{p}</option>)}
            </select>
          </div>
          <div>
            <div style={lbl}>Tipo</div>
            <select value={filtro.tipo} onChange={e => cambiar({ tipo: e.target.value })} style={estiloSel}>
              <option value="">Todas</option><option value="LOS">LOS</option><option value="DyingGasp">DyingGasp</option><option value="OffLine">OffLine</option>
            </select>
          </div>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--txt)', cursor: 'pointer', paddingBottom: 7 }}>
            <input type="checkbox" checked={filtro.soloActivas} onChange={e => cambiar({ soloActivas: e.target.checked })} /> Solo las que siguen caídas
          </label>
          <div style={{ position: 'relative', flex: '1 1 220px', maxWidth: 340 }}>
            <Search size={14} style={{ position: 'absolute', left: 10, top: 9, color: 'var(--txt-3)' }} />
            <input value={filtro.q} onChange={e => cambiar({ q: e.target.value })} placeholder="Buscar nombre, serie o contrato…"
              style={{ ...estiloSel, width: '100%', padding: '6px 10px 6px 30px', fontFamily: 'var(--font-mono)' }} />
          </div>
          <span style={{ marginLeft: 'auto', display: 'inline-flex', gap: 8 }}>
            <Btn variant="ghost" size="sm" icon={<FileSpreadsheet size={13} />} disabled={!lista.length} onClick={() => exportarExcel({ lista, meta })}>Excel</Btn>
            <Btn variant="ghost" size="sm" icon={<Printer size={13} />} disabled={!data} onClick={() => imprimirCaidas({ lista, meta, tot })}>Imprimir / PDF</Btn>
          </span>
        </div>
      </Card>

      {!periodoListo && <Empty icon={<Filter size={28} />} title="Elige el rango de fechas" subtitle="Indica desde y hasta para ver las caídas" />}
      {isLoading && periodoListo && <div style={{ display: 'flex', gap: 8, alignItems: 'center', justifyContent: 'center', padding: 30, color: 'var(--txt-3)', fontSize: 12 }}><Spinner size={14} /> Cargando caídas…</div>}
      {error && <Card accent="var(--red)"><span style={{ fontSize: 12, color: 'var(--red)' }}>{error.response?.data?.error || 'No se pudieron cargar las caídas'}</span></Card>}

      {data && periodoListo && (
        <>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <Tarjeta titulo="Caídas en el periodo" valor={tot.total} />
            <Tarjeta titulo="Siguen caídas" valor={tot.siguen} color={tot.siguen ? 'var(--red)' : undefined} />
            <Tarjeta titulo="Recuperadas" valor={tot.recuperadas} color={tot.recuperadas ? 'var(--green)' : undefined} />
            <Tarjeta titulo="Puertos afectados" valor={tot.puertos} />
          </div>

          <Card>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8, flexWrap: 'wrap', gap: 8 }}>
              <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--txt)' }}>Caídas por hora <span style={{ fontWeight: 400, color: 'var(--txt-3)' }}>(hora Perú · clic en una barra para filtrar la lista)</span></span>
              <LeyendaTipos />
            </div>
            <BarrasCaidas filas={data.porHora} horaSel={filtro.hora} onHora={(f) => cambiar({ hora: filtro.hora === f.t ? null : f.t, grupo: null })} alto={200} />
          </Card>

          {data.grupos.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {data.grupos.map((g, k) => {
                const tipos = [...new Set(data.items.filter(i => i.puerto === g.puerto && g.onuIds.includes(i.onuId) && Math.abs(hora0(i.ocurridoEn) - hora0(g.desde)) <= 15 * 60000).map(i => i.estadoNuevo))];
                const activo = filtro.grupo && filtro.grupo.puerto === g.puerto && filtro.grupo.desde === g.desde;
                return (
                  <div key={`${g.puerto}-${g.desde}-${k}`} style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', padding: '9px 14px', borderRadius: 8, background: 'var(--red-bg)', borderLeft: '4px solid var(--red)', fontSize: 12, color: 'var(--txt)' }}>
                    <TrendingDown size={15} color="var(--red)" />
                    <span><b>Puerto {g.puerto}</b> · {g.cantidad} clientes cayeron a las {textoHora(g.desde)}{tipos.length ? ` (${tipos.join(', ')})` : ''}</span>
                    <span style={{ marginLeft: 'auto', display: 'inline-flex', gap: 8, alignItems: 'center' }}>
                      {g.alertaId && <Link to={`/alertas-olt?alerta=${g.alertaId}`} style={{ color: 'var(--red)', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 4 }}><Siren size={13} /> Ver alerta</Link>}
                      <Btn size="sm" variant={activo ? 'primary' : 'ghost'} onClick={() => cambiar({ grupo: activo ? null : g, hora: null })}>{activo ? 'Quitar filtro' : 'Ver solo este grupo'}</Btn>
                    </span>
                  </div>
                );
              })}
            </div>
          )}

          {(horaChip || filtro.grupo) && (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {horaChip && <Chip onQuitar={() => cambiar({ hora: null })}>{horaChip}</Chip>}
              {filtro.grupo && <Chip onQuitar={() => cambiar({ grupo: null })}>Grupo {filtro.grupo.puerto} · {textoHora(filtro.grupo.desde)}</Chip>}
            </div>
          )}

          <Card style={{ padding: 0 }}>
            {!lista.length ? (
              <Empty icon={<Siren size={28} />} title={data.total === 0 ? 'Sin caídas en este periodo' : 'Ninguna caída coincide con los filtros'} subtitle={data.total === 0 ? 'Todo estable en la OLT' : 'Quita algún filtro para ver más'} />
            ) : (
              <div style={{ overflow: 'auto', maxHeight: '65vh', opacity: isFetching ? 0.75 : 1 }}>
                <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                  <thead>
                    <tr>{cab('hora', 'Hora')}{cab('puerto', 'Puerto')}{cab('id', 'ID')}{cab('cliente', 'Cliente')}{cab('serie', 'Serie')}{cab('caida', 'Caída')}{cab('duracion', 'Duración')}<th style={th}>Acciones</th></tr>
                  </thead>
                  <tbody>
                    {lista.map(i => (
                      <tr key={i.id}>
                        <td style={{ ...td, fontFamily: 'var(--font-mono)', whiteSpace: 'nowrap' }}>{textoHora(i.ocurridoEn)}</td>
                        <td style={{ ...td, fontFamily: 'var(--font-mono)' }}>{i.puerto}</td>
                        <td style={{ ...td, fontFamily: 'var(--font-mono)' }}>{i.onuId}</td>
                        <td style={td}>
                          <div style={{ color: 'var(--txt)', fontWeight: 600 }}>{nombreCliente(i)}</div>
                          {i.cliente && <div style={{ fontSize: 11, color: 'var(--txt-3)' }}>{detalleCliente(i)}</div>}
                        </td>
                        <td style={{ ...td, fontFamily: 'var(--font-mono)' }}>{i.serie || '—'}</td>
                        <td style={td}>
                          <span style={{ display: 'inline-block', padding: '2px 9px', borderRadius: 4, fontSize: 11, fontWeight: 700, fontFamily: 'var(--font-mono)', color: colorTipo(i.estadoNuevo), background: `${colorTipo(i.estadoNuevo)}1A`, whiteSpace: 'nowrap' }}>
                            {i.estadoAnterior} → {i.estadoNuevo}
                          </span>
                        </td>
                        <td style={{ ...td, fontSize: 11, whiteSpace: 'nowrap', fontWeight: 600, color: i.recuperadaEn ? 'var(--green)' : i.sigueCaida ? 'var(--red)' : 'var(--txt-3)' }}>{textoDuracion(i)}</td>
                        <td style={{ ...td, whiteSpace: 'nowrap' }}>
                          <button title="Ver historial de caídas" onClick={() => onHistorial(i)} style={botonAccion}><History size={12} /> Historial</button>{' '}
                          <button title="Ir al puerto en la pestaña Puertos" onClick={() => onIrAPuerto(i)} style={botonAccion}><MapPin size={12} /> Puerto</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      )}
    </div>
  );
}

const botonAccion = { display: 'inline-flex', alignItems: 'center', gap: 4, padding: '2px 8px', borderRadius: 4, fontSize: 11, cursor: 'pointer', border: '1px solid var(--border-2)', background: 'transparent', color: 'var(--txt-3)' };
