import React, { useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import { Printer, FileSpreadsheet, FileText, AlertTriangle } from 'lucide-react';
import { Modal, Btn } from '../ui';
import { fechaHoraPeru, duracion, TZ } from '../../utils/monitoreo';
import { nivelRxOnu, nivelRxOlt, nivelOnu, esCaida, potenciaElevada, peoresRx, pasaFiltro } from '../../utils/potenciaOnu';

const COLUMNAS = [
  { k: 'puerto', label: 'Puerto' },
  { k: 'id', label: 'ID' },
  { k: 'nombre', label: 'Nombre' },
  { k: 'cliente', label: 'Cliente / contrato' },
  { k: 'serie', label: 'Serie' },
  { k: 'estado', label: 'Estado' },
  { k: 'desde', label: 'Desde' },
  { k: 'rxOnu', label: 'Rx ONU' },
  { k: 'rxOlt', label: 'Rx OLT' },
  { k: 'txOnu', label: 'Tx ONU' },
];
const NUM = ['rxOnu', 'rxOlt', 'txOnu'];

const nombreOnu = (o) => o.nombre || o.descripcion || o.cliente?.abonado || '';
const clienteOnu = (o) => (o.cliente ? [o.cliente.abonado, o.cliente.contrato].filter(Boolean).join(' · ') : '');
const textoDesde = (o, ahora = Date.now()) => (o.desde ? `${esCaida(o) ? 'caída ' : ''}hace ${duracion(ahora - new Date(o.desde).getTime())}` : '—');

const valorCelda = (o, k, formato) => {
  switch (k) {
    case 'puerto': return o.puertoId;
    case 'id': return o.onuId;
    case 'nombre': return nombreOnu(o);
    case 'cliente': return clienteOnu(o);
    case 'serie': return o.serie || '';
    case 'estado': return o.estado;
    case 'desde': return o.desde ? (formato === 'print' ? textoDesde(o) : `${fechaHoraPeru(o.desde)} (hace ${duracion(Date.now() - new Date(o.desde).getTime())})`) : '';
    default: return o[k] ?? (formato === 'print' ? '' : null);
  }
};

export const slug = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '');
export const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export const fechaArchivo = () => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
    .formatToParts(new Date()).map(x => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}_${p.hour === '24' ? '00' : p.hour}${p.minute}`;
};

const COL_ESTADO = { working: '#16a34a', logging: '#2563eb', syncMib: '#2563eb', LOS: '#dc2626', OffLine: '#dc2626', DyingGasp: '#d97706' };
const COL_NIVEL = { critico: '#dc2626', advertencia: '#d97706' };

// Agrupa por tarjeta y puerto, respetando el orden del árbol
const agrupar = (onus) => {
  const tarjetas = new Map();
  for (const o of onus) {
    if (!tarjetas.has(o.slot)) tarjetas.set(o.slot, new Map());
    const pu = tarjetas.get(o.slot);
    if (!pu.has(o.puertoId)) pu.set(o.puertoId, []);
    pu.get(o.puertoId).push(o);
  }
  return tarjetas;
};

const resumenEstados = (onus) => {
  const m = {};
  for (const o of onus) m[o.estado] = (m[o.estado] || 0) + 1;
  return m;
};
const contarNiveles = (onus) => {
  let critico = 0, advertencia = 0;
  for (const o of onus) { const n = nivelOnu(o); if (n === 'critico') critico++; else if (n) advertencia++; }
  return { critico, advertencia };
};

// Imprime un documento HTML completo en un iframe oculto
export function imprimirHtml(html) {
  const f = document.createElement('iframe');
  f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  document.body.appendChild(f);
  const limpiar = () => setTimeout(() => f.remove(), 1500);
  f.onload = () => {
    const w = f.contentWindow;
    w.onafterprint = limpiar;
    setTimeout(() => { w.focus(); w.print(); }, 250); // deja cargar el logo
  };
  f.srcdoc = html;
}

// Imprime una lista de ONUs en un iframe oculto con estilos de impresión (fondo blanco, colores exactos)
export function imprimirLista({ onus, cols, meta }) {
  const columnas = COLUMNAS.filter(c => cols.includes(c.k) && c.k !== 'puerto'); // el puerto ya va en el subtítulo
  const celda = (o, c) => {
    const v = valorCelda(o, c.k, 'print');
    if (c.k === 'estado') return `<td><span class="chip" style="color:${COL_ESTADO[o.estado] || '#64748b'}">${esc(v)}</span></td>`;
    if (c.k === 'rxOnu' || c.k === 'rxOlt') {
      const n = c.k === 'rxOnu' ? nivelRxOnu(o.rxOnu) : nivelRxOlt(o.rxOlt);
      return `<td class="num" style="${n ? `color:${COL_NIVEL[n]};font-weight:700` : ''}">${v === '' || v == null ? '—' : Number(v).toFixed(2)}</td>`;
    }
    if (c.k === 'txOnu') return `<td class="num">${v === '' || v == null ? '—' : Number(v).toFixed(2)}</td>`;
    return `<td>${esc(v) || '—'}</td>`;
  };
  const tarjetas = agrupar(onus);
  const est = resumenEstados(onus), niv = contarNiveles(onus);
  let cuerpo = '';
  let primera = true;
  for (const [slot, puertos] of tarjetas) {
    cuerpo += `<section class="${primera ? '' : 'salto'}"><h2>Tarjeta ${esc(slot)}</h2>`;
    primera = false;
    for (const [puerto, lista] of puertos) {
      const e = resumenEstados(lista), n = contarNiveles(lista);
      cuerpo += `<h3>Puerto ${esc(puerto)} <small>${lista.length} ONUs · ${Object.entries(e).map(([k, v]) => `${esc(k)}: ${v}`).join(' · ')}${n.critico || n.advertencia ? ` · críticas: ${n.critico} · advertencia: ${n.advertencia}` : ''}</small></h3>`;
      cuerpo += `<table><thead><tr>${columnas.map(c => `<th class="${NUM.includes(c.k) ? 'num' : ''}">${esc(c.label)}</th>`).join('')}</tr></thead><tbody>`;
      for (const o of lista) cuerpo += `<tr>${columnas.map(c => celda(o, c)).join('')}</tr>`;
      cuerpo += `</tbody><tfoot><tr><td colspan="${columnas.length || 1}">Subtotal puerto ${esc(puerto)}: ${lista.length} ONUs</td></tr></tfoot></table>`;
    }
    cuerpo += '</section>';
  }
  if (!onus.length) cuerpo = '<p>No hay ONUs con este filtro.</p>';

  const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>${esc(meta.titulo)}</title><style>
    @page { size: A4 landscape; margin: 12mm; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    body { margin: 0; background: #fff; color: #111827; font: 12px/1.4 Arial, Helvetica, sans-serif; }
    header { display: flex; gap: 14px; align-items: center; border-bottom: 2px solid #111827; padding-bottom: 8px; margin-bottom: 10px; }
    header img { height: 44px; }
    header h1 { font-size: 18px; margin: 0 0 2px; }
    .meta { color: #374151; font-size: 11px; }
    .tot { margin: 8px 0 14px; padding: 6px 10px; border: 1px solid #d1d5db; border-radius: 4px; font-size: 11px; }
    h2 { font-size: 15px; margin: 0 0 6px; padding: 4px 8px; background: #e5e7eb; }
    h3 { font-size: 12px; margin: 12px 0 4px; } h3 small { font-weight: 400; color: #4b5563; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 4px; }
    th, td { border: 0.5px solid #9ca3af; padding: 3px 6px; text-align: left; vertical-align: top; }
    th { background: #f3f4f6; font-size: 10px; text-transform: uppercase; }
    td.num, th.num { text-align: right; font-family: Consolas, monospace; }
    thead { display: table-header-group; } tr { page-break-inside: avoid; }
    tfoot td { background: #f9fafb; font-weight: 700; font-size: 11px; }
    .chip { font-weight: 700; font-family: Consolas, monospace; font-size: 11px; }
    .salto { page-break-before: always; }
  </style></head><body>
  <header><img src="${esc(meta.logo)}" alt="" onerror="this.style.display='none'"><div>
    <h1>${esc(meta.empresa)} · Monitoreo OLT</h1>
    <div class="meta"><b>OLT:</b> ${esc(meta.olt)} · <b>Sede:</b> ${esc(meta.sede || '—')} · <b>Modelo:</b> ${esc(meta.modelo || '—')}</div>
    <div class="meta"><b>Alcance:</b> ${esc(meta.alcance)} · <b>Filtro:</b> ${esc(meta.filtro)}</div>
    <div class="meta"><b>Lectura:</b> ${esc(fechaHoraPeru(meta.leidoEn))} (hora Perú)</div>
  </div></header>
  <div class="tot"><b>ONUs listadas: ${onus.length}</b> · ${Object.entries(est).map(([k, v]) => `<span style="color:${COL_ESTADO[k] || '#64748b'};font-weight:700">${esc(k)}: ${v}</span>`).join(' · ') || '—'}
    · <span style="color:#dc2626;font-weight:700">Críticas: ${niv.critico}</span> · <span style="color:#d97706;font-weight:700">Advertencia: ${niv.advertencia}</span>
    ${meta.pendientes ? '<br><i>Algunas potencias aún se estaban leyendo al generar este reporte.</i>' : ''}</div>
  ${cuerpo}</body></html>`;

  imprimirHtml(html);
}

export function descargarArchivo({ onus, cols, formato, nombreBase }) {
  const columnas = COLUMNAS.filter(c => cols.includes(c.k));
  const filas = onus.map(o => columnas.map(c => valorCelda(o, c.k, 'csv')));
  const cab = columnas.map(c => c.label);
  if (formato === 'xlsx') {
    const ws = XLSX.utils.aoa_to_sheet([cab, ...filas]);
    ws['!cols'] = columnas.map(c => ({ wch: c.k === 'nombre' || c.k === 'cliente' || c.k === 'desde' ? 30 : 12 }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'ONUs');
    XLSX.writeFile(wb, `${nombreBase}.xlsx`);
    return;
  }
  const q = (v) => { const s = v == null ? '' : String(v); return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const csv = '﻿' + [cab, ...filas].map(r => r.map(q).join(';')).join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url; a.download = `${nombreBase}.csv`; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

const lbl = { fontSize: 11, color: 'var(--txt-3)', fontFamily: 'var(--font-mono)', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 6 };
const sel = { padding: '6px 10px', background: 'var(--bg-3)', border: '1px solid var(--border-2)', borderRadius: 6, color: 'var(--txt)', fontSize: 12 };

// Modal Imprimir / Exportar. `onus` ya trae puertoId, slot y desde.
export default function ExportarOnus({ open, onClose, arbol, sede, onus, slots, filtro, puertoAbierto, pendientes, pedirPotencias }) {
  const [alcance, setAlcance] = useState('olt');
  const [slotSel, setSlotSel] = useState('');
  const [puertoSel, setPuertoSel] = useState('');
  const [contenido, setContenido] = useState(() => (filtro?.tipo === 'estado' ? 'estado' : ['problemas', 'elevada', 'caidas'].includes(filtro?.tipo) ? filtro.tipo : 'todas'));
  const [nivel, setNivel] = useState('ambas');
  const [estadoSel, setEstadoSel] = useState(filtro?.estado || '');
  const [n, setN] = useState(20);
  const [cols, setCols] = useState(() => COLUMNAS.map(c => c.k));
  const [formato, setFormato] = useState('print');

  // ZXAN: las potencias de toda la OLT solo se leen cuando el reporte las necesita
  useEffect(() => {
    if (alcance !== 'puerto' && cols.some(c => c === 'rxOnu' || c === 'txOnu')) pedirPotencias?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [alcance, cols]);

  const estados = useMemo(() => [...new Set(onus.map(o => o.estado))].sort(), [onus]);
  const slotEf = slotSel || String(slots[0]?.slot ?? '');
  const puertosTodos = useMemo(() => slots.flatMap(s => s.puertos.map(p => ({ slot: s.slot, puerto: p.puerto }))), [slots]);
  const puertoEf = puertoSel || puertoAbierto || puertosTodos[0]?.puerto || '';

  const lista = useMemo(() => {
    let r = onus;
    if (alcance === 'tarjeta') r = r.filter(o => String(o.slot) === slotEf);
    if (alcance === 'puerto') r = r.filter(o => o.puertoId === puertoEf);
    if (contenido === 'problemas') r = r.filter(o => pasaFiltro(o, { tipo: 'problemas' }));
    else if (contenido === 'elevada') r = r.filter(o => (nivel === 'criticas' ? nivelOnu(o) === 'critico' : potenciaElevada(o)));
    else if (contenido === 'caidas') r = r.filter(esCaida);
    else if (contenido === 'estado') r = r.filter(o => o.estado === estadoSel);
    else if (contenido === 'peores') r = peoresRx(r, Math.max(1, Number(n) || 1));
    return r;
  }, [onus, alcance, slotEf, puertoEf, contenido, nivel, estadoSel, n]);

  const textoAlcance = alcance === 'olt' ? 'OLT completa' : alcance === 'tarjeta' ? `Tarjeta ${slotEf}` : `Puerto ${puertoEf}`;
  const textoContenido = {
    todas: 'Todas las ONUs', problemas: 'Solo problemas',
    elevada: `Potencia elevada (${nivel === 'criticas' ? 'solo críticas' : 'críticas + advertencia'})`,
    caidas: 'Solo caídas (LOS, DyingGasp, OffLine)', estado: `Estado ${estadoSel || '—'}`, peores: `Peores ${n} (Rx ONU, working)`,
  }[contenido];
  const slugContenido = { todas: 'todas', problemas: 'problemas', elevada: 'potencia-elevada', caidas: 'caidas', estado: `estado-${slug(estadoSel)}`, peores: `peores-${n}` }[contenido];
  const slugAlcance = alcance === 'olt' ? 'completa' : alcance === 'tarjeta' ? `tarjeta-${slotEf}` : slug(puertoEf);

  const hacer = () => {
    const columnas = cols.length ? cols : COLUMNAS.map(c => c.k);
    if (formato === 'print') {
      imprimirLista({
        onus: lista, cols: columnas,
        meta: {
          titulo: `${arbol.olt.nombre} ${textoAlcance}`, empresa: 'Enet Fiber', logo: `${window.location.origin}/logo-e.png`,
          olt: arbol.olt.nombre, sede, modelo: arbol.olt.modelo, alcance: textoAlcance, filtro: textoContenido, leidoEn: arbol.leidoEn, pendientes,
        },
      });
    } else {
      descargarArchivo({ onus: lista, cols: columnas, formato, nombreBase: `${slug(arbol.olt.nombre)}_${slugAlcance}_${slugContenido}_${fechaArchivo()}` });
    }
  };
  const alternarCol = (k) => setCols(c => (c.includes(k) ? c.filter(x => x !== k) : [...c, k]));
  const radio = (valor, actual, set, texto) => (
    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, color: 'var(--txt)', cursor: 'pointer' }}>
      <input type="radio" checked={actual === valor} onChange={() => set(valor)} /> {texto}
    </label>
  );

  return (
    <Modal open={open} onClose={onClose} title="Imprimir / Exportar" width={620}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        {pendientes && (
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '8px 12px', borderRadius: 8, background: 'var(--yellow-bg)', color: 'var(--yellow)', fontSize: 12 }}>
            <AlertTriangle size={14} /> Algunas potencias aún se están leyendo; esas ONUs saldrán sin Rx/Tx. Espera a que termine para un reporte completo.
          </div>
        )}
        <div>
          <div style={lbl}>Alcance</div>
          <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'center' }}>
            {radio('olt', alcance, setAlcance, 'OLT completa')}
            {radio('tarjeta', alcance, setAlcance, 'Tarjeta')}
            {alcance === 'tarjeta' && <select style={sel} value={slotEf} onChange={e => setSlotSel(e.target.value)}>{slots.map(s => <option key={s.slot} value={s.slot}>Tarjeta {s.slot}</option>)}</select>}
            {radio('puerto', alcance, setAlcance, 'Puerto')}
            {alcance === 'puerto' && <select style={sel} value={puertoEf} onChange={e => setPuertoSel(e.target.value)}>{puertosTodos.map(p => <option key={p.puerto} value={p.puerto}>{p.puerto}</option>)}</select>}
          </div>
        </div>
        <div>
          <div style={lbl}>Contenido</div>
          <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'center' }}>
            {radio('todas', contenido, setContenido, 'Todas')}
            {radio('problemas', contenido, setContenido, 'Solo problemas')}
            {radio('elevada', contenido, setContenido, 'Solo potencia elevada')}
            {contenido === 'elevada' && <select style={sel} value={nivel} onChange={e => setNivel(e.target.value)}><option value="criticas">Solo críticas</option><option value="ambas">Críticas + advertencia</option></select>}
            {radio('caidas', contenido, setContenido, 'Solo caídas')}
            {radio('estado', contenido, setContenido, 'Por estado')}
            {contenido === 'estado' && <select style={sel} value={estadoSel} onChange={e => setEstadoSel(e.target.value)}><option value="">Elige…</option>{estados.map(s => <option key={s} value={s}>{s}</option>)}</select>}
            {radio('peores', contenido, setContenido, 'Peores N')}
            {contenido === 'peores' && <input type="number" min={1} max={500} value={n} onChange={e => setN(e.target.value)} style={{ ...sel, width: 70 }} />}
          </div>
        </div>
        <div>
          <div style={lbl}>Columnas</div>
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
            {COLUMNAS.map(c => (
              <label key={c.k} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, color: 'var(--txt)', cursor: 'pointer' }}>
                <input type="checkbox" checked={cols.includes(c.k)} onChange={() => alternarCol(c.k)} /> {c.label}
              </label>
            ))}
          </div>
          {formato === 'print' && <div style={{ fontSize: 11, color: 'var(--txt-3)', marginTop: 4 }}>En la impresión el puerto va en cada subtítulo, no como columna.</div>}
        </div>
        <div>
          <div style={lbl}>Formato</div>
          <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>
            {radio('print', formato, setFormato, 'Imprimir / PDF')}
            {radio('xlsx', formato, setFormato, 'Excel (.xlsx)')}
            {radio('csv', formato, setFormato, 'CSV (;)')}
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <span style={{ fontSize: 12, color: 'var(--txt-3)' }}>{lista.length} ONUs · {textoAlcance} · {textoContenido}</span>
          <div style={{ display: 'flex', gap: 8 }}>
            <Btn variant="ghost" onClick={onClose}>Cerrar</Btn>
            <Btn icon={formato === 'print' ? <Printer size={13} /> : formato === 'xlsx' ? <FileSpreadsheet size={13} /> : <FileText size={13} />}
              onClick={hacer} disabled={!lista.length || (contenido === 'estado' && !estadoSel)}>
              {formato === 'print' ? 'Imprimir' : 'Descargar'}
            </Btn>
          </div>
        </div>
      </div>
    </Modal>
  );
}
