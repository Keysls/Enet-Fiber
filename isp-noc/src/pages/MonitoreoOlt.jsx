import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { Router, RefreshCw, Activity, Unplug, Search, ChevronDown, ChevronRight, ArrowUp, ArrowDown, History, Zap, Siren, Printer, TrendingDown, X, LineChart, ListTree, MoreHorizontal, ChevronsDownUp, ChevronsUpDown, Check, Pencil, RefreshCcw, TerminalSquare, Trash2, AlertTriangle } from 'lucide-react';
import { oltApi, monitoreoApi } from '../services/api';
import { useAuthStore } from '../store/auth.store';
import HistorialOnu from '../components/monitoreo/HistorialOnu';
import GraficosOlt from '../components/monitoreo/GraficosOlt';
import CaidasOlt, { FILTRO_CAIDAS_INICIAL } from '../components/monitoreo/CaidasOlt';
import ConsolaSsh from '../components/monitoreo/ConsolaSsh';
import MacsOnu from '../components/monitoreo/MacsOnu';
import BuscarMac from '../components/monitoreo/BuscarMac';
import LimpiezaOnus from '../components/monitoreo/LimpiezaOnus';
import { agruparPorSector } from '../utils/sectores';
import { normalizarMac } from '../utils/mac';
import ExportarOnus, { imprimirLista, descargarArchivo } from '../components/monitoreo/ExportarOnus';
import { haceCuanto, duracion, TIPOS_ALERTA } from '../utils/monitoreo';
import { colorRx, pasaFiltro, FILTROS, etiquetaFiltro, peoresRx, esCaida } from '../utils/potenciaOnu';
import { Card, Btn, Select, Spinner, Empty, Modal, Input } from '../components/ui';

// working = verde · sincronizando = azul · LOS y offline = rojo · DyingGasp = desconectado · otros = gris
const GRUPOS = {
  working:       { label: 'Working',       color: 'var(--green)', bg: 'var(--green-bg)' },
  sincronizando: { label: 'Sincronizando', color: 'var(--blue)',  bg: 'var(--blue-bg)' },
  los:           { label: 'LOS',           color: 'var(--red)',   bg: 'var(--red-bg)' },
  dyingGasp:     { label: 'Dying gasp',    color: 'var(--yellow)', bg: 'var(--yellow-bg)' },
  offline:       { label: 'Offline',       color: 'var(--red)',   bg: 'var(--red-bg)' },
  otros:         { label: 'Otros',         color: 'var(--txt-3)', bg: 'rgba(100,116,139,0.1)' },
};
const ORDEN_GRUPOS = ['working', 'sincronizando', 'los', 'dyingGasp', 'offline', 'otros'];

const grupoDe = (estado) => {
  if (estado === 'working') return 'working';
  if (estado === 'logging' || estado === 'syncMib') return 'sincronizando';
  if (estado === 'LOS') return 'los';
  if (estado === 'DyingGasp') return 'dyingGasp';
  if (estado === 'OffLine') return 'offline';
  return 'otros';
};

function EstadoChip({ estado }) {
  const g = GRUPOS[grupoDe(estado)];
  return (
    <span style={{
      display: 'inline-flex', alignItems: 'center', gap: 5, padding: '2px 9px', borderRadius: 4,
      fontSize: 11, fontWeight: 600, color: g.color, background: g.bg, fontFamily: 'var(--font-mono)',
    }}>
      {estado === 'DyingGasp'
        ? <Unplug size={12} />
        : <span style={{ width: 6, height: 6, borderRadius: '50%', background: g.color }} />}
      {estado}
    </span>
  );
}

function Contador({ grupo, n, mostrarCero = false, tam = 11 }) {
  if (!n && !mostrarCero) return null;
  const g = GRUPOS[grupo];
  return (
    <span title={g.label} style={{
      display: 'inline-flex', alignItems: 'center', gap: 4, padding: '1px 7px', borderRadius: 10,
      fontSize: tam, fontWeight: 700, color: g.color, background: g.bg, fontFamily: 'var(--font-mono)',
    }}>
      {grupo === 'dyingGasp' && <Unplug size={tam} />}{n}
    </span>
  );
}

const CHIP_RESUMEN = { working: 'OK', sincronizando: 'Sinc', los: 'LOS', dyingGasp: 'DG', offline: 'Off', otros: 'Otros' };
function ChipResumen({ grupo, n }) {
  const g = GRUPOS[grupo];
  return (
    <span title={`${g.label}: ${n}`} style={{
      display: 'inline-flex', alignItems: 'center', gap: 4, padding: '2px 8px', borderRadius: 10,
      fontSize: 11, fontWeight: 700, color: g.color, background: g.bg, fontFamily: 'var(--font-mono)', whiteSpace: 'nowrap',
    }}>
      {grupo === 'working' ? <Check size={11} /> : grupo === 'sincronizando' ? <RefreshCw size={10} /> : grupo === 'dyingGasp' ? <Unplug size={11} /> : null}
      {n} <span style={{ fontWeight: 600, opacity: 0.85 }}>{CHIP_RESUMEN[grupo]}</span>
    </span>
  );
}

const ESTILOS = `
.mo-fila { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.mo-ico { display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; border-radius: 6px; border: none; background: transparent; color: var(--txt-3); cursor: pointer; }
.mo-ico:hover { background: var(--bg-3); color: var(--txt); }
.mo-ico:focus, .mo-tab:focus, .mo-item:focus, .mo-link:focus { outline: none; }
.mo-ico:focus-visible, .mo-tab:focus-visible, .mo-item:focus-visible, .mo-link:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
.mo-tab { display: inline-flex; align-items: center; gap: 6px; padding: 6px 12px; font-size: 13px; font-weight: 700; cursor: pointer; background: transparent; border: none; }
.mo-item { display: flex; align-items: center; gap: 8px; width: 100%; padding: 7px 10px; font-size: 12px; font-family: var(--font-mono); color: var(--txt-2); background: transparent; border: none; border-radius: 6px; cursor: pointer; text-align: left; }
.mo-item:hover:not(:disabled) { background: var(--bg-3); color: var(--txt); }
.mo-item:disabled { opacity: .4; cursor: not-allowed; }
.mo-link { background: none; border: none; color: var(--red); font-size: 12px; font-weight: 600; text-decoration: underline; cursor: pointer; }
.mo-sel:focus { outline: none; }
.mo-sel:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
`;

function Potencia({ v, tipo }) {
  const c = colorRx(v, tipo);
  return (
    <span style={{ fontFamily: 'var(--font-mono)', fontSize: 12, color: c, fontWeight: c === 'var(--txt)' || v == null ? 400 : 700 }}>
      {v == null ? '—' : v.toFixed(2)}
    </span>
  );
}

// "caída hace 2 h 15 min" · "en línea hace 3 d" · "—"
const textoDesde = (o) => {
  if (!o.desde) return '—';
  const t = `hace ${duracion(Date.now() - new Date(o.desde).getTime())}`;
  return o.estado === 'working' ? `en línea ${t}` : esCaida(o) ? `caída ${t}` : `${o.estado} ${t}`;
};

// Permite abrir el historial de una ONU desde la tabla compartida
const HistorialCtx = createContext(null);
// Permite cambiar el nombre de una ONU en la OLT (null si el rol no puede)
const RenombrarCtx = createContext(null);
// Permite ver las MAC de una ONU (null si el rol no puede)
const MacsCtx = createContext(null);

// Misma regla que el servidor: letras, números, espacios y . , - / ( ) & ; sin tildes; máx. 64
const sanearNombre = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').replace(/[^A-Za-z0-9 .,\/()&-]/g, '').replace(/ {2,}/g, ' ').trim().slice(0, 64).trim();

function ModalRenombrar({ oltId, onu, onCerrar }) {
  const qc = useQueryClient();
  const [texto, setTexto] = useState(onu.nombre || '');
  const [error, setError] = useState('');
  const [guardando, setGuardando] = useState(false);
  const final = sanearNombre(texto);
  const guardar = async () => {
    if (!final) { setError('Escribe un nombre (letras, números, guion, guion bajo o punto)'); return; }
    setGuardando(true); setError('');
    try {
      const [, slot, puerto] = onu.puertoId.split('/');
      await monitoreoApi.renombrarOnu(oltId, slot, puerto, onu.onuId, final);
      toast.success(`Nombre cambiado en la OLT: ${final}`);
      qc.invalidateQueries({ queryKey: ['snmp-arbol', oltId] });
      qc.invalidateQueries({ queryKey: ['snmp-puerto', oltId] });
      onCerrar();
    } catch (e) {
      setError(e.response?.data?.error || 'No se pudo cambiar el nombre en la OLT');
      setGuardando(false);
    }
  };
  return (
    <Modal open onClose={guardando ? () => {} : onCerrar} title="Cambiar nombre de la ONU" width={440}>
      <div style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ fontSize: 12, color: 'var(--txt-3)', fontFamily: 'var(--font-mono)' }}>
          {onu.puertoId}:{onu.onuId}{onu.serie ? ` · ${onu.serie}` : ''}
        </div>
        <div style={{ fontSize: 12, color: 'var(--txt-2)' }}>Nombre actual: <b style={{ color: 'var(--txt)' }}>{onu.nombre || 'Sin nombre'}</b></div>
        <Input label="Nombre nuevo" value={texto} maxLength={80} autoFocus disabled={guardando}
          onChange={e => { setTexto(e.target.value); setError(''); }}
          onKeyDown={e => { if (e.key === 'Enter' && !guardando) guardar(); }}
          helper={final && final !== texto ? `Se guardará como: ${final}` : 'Sin tildes; máx. 64 caracteres'} />
        <div style={{ fontSize: 12, color: 'var(--yellow)', background: 'var(--yellow-bg)', borderRadius: 6, padding: '8px 10px' }}>
          Esto cambia el nombre en la OLT (por SSH).
        </div>
        {error && <div role="alert" style={{ fontSize: 12, color: 'var(--red)', background: 'var(--red-bg)', borderRadius: 6, padding: '8px 10px' }}>{error}</div>}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <Btn variant="ghost" size="sm" onClick={onCerrar} disabled={guardando}>Cancelar</Btn>
          <Btn size="sm" onClick={guardar} loading={guardando} disabled={!final}>Guardar</Btn>
        </div>
      </div>
    </Modal>
  );
}

const ORD_ONU = {
  id:     { val: (o) => o.onuId },
  nombre: { val: (o) => (o.nombre || o.cliente?.abonado || '').toLowerCase(), texto: true },
  estado: { val: (o) => o.estado, texto: true },
  rxOnu:  { val: (o) => o.rxOnu },
  rxOlt:  { val: (o) => o.rxOlt },
  desde:  { val: (o) => (o.desde ? new Date(o.desde).getTime() : null) },
};

function TablaOnus({ onus, mostrarPuerto, onElegir, filaSel }) {
  const abrirHistorial = useContext(HistorialCtx);
  const renombrar = useContext(RenombrarCtx);
  const verMacs = useContext(MacsCtx);
  const [orden, setOrden] = useState(null); // { k, dir }
  const th = { textAlign: 'left', padding: '8px 10px', fontSize: 10, color: 'var(--txt-3)', fontFamily: 'var(--font-mono)', textTransform: 'uppercase', letterSpacing: '0.06em', borderBottom: '1px solid var(--border)', whiteSpace: 'nowrap', position: 'sticky', top: 0, zIndex: 1, background: 'var(--bg-2)' };
  const td = { padding: '8px 10px', fontSize: 12, borderBottom: '1px solid var(--border)', verticalAlign: 'top' };
  const filas = useMemo(() => {
    if (!orden) return onus;
    const col = ORD_ONU[orden.k], f = orden.dir === 'asc' ? 1 : -1;
    return [...onus].sort((a, b) => {
      const va = col.val(a), vb = col.val(b);
      if (va == null && vb == null) return 0;
      if (va == null) return 1;
      if (vb == null) return -1;
      return (col.texto ? String(va).localeCompare(String(vb), undefined, { numeric: true }) : va - vb) * f;
    });
  }, [onus, orden]);
  if (!onus.length) return <Empty icon={<Activity size={28} />} title="Sin ONUs" subtitle="No hay ONUs para mostrar" />;
  const alternar = (k) => setOrden(o => (o?.k !== k ? { k, dir: 'asc' } : o.dir === 'asc' ? { k, dir: 'desc' } : null));
  const cab = (k, label, extra = {}) => (
    <th style={{ ...th, ...extra, cursor: 'pointer', userSelect: 'none' }} onClick={() => alternar(k)}
      title={k === 'rxOnu' || k === 'rxOlt' ? 'Primer clic: peor primero' : undefined}>
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
        {label}{orden?.k === k && (orden.dir === 'asc' ? <ArrowUp size={10} /> : <ArrowDown size={10} />)}
      </span>
    </th>
  );
  const lapiz = (o) => renombrar && (
    <>
      <button title="Cambiar nombre en la OLT" aria-label="Cambiar nombre en la OLT" onClick={(e) => { e.stopPropagation(); renombrar(o); }}
        style={{ marginLeft: 6, verticalAlign: 'middle', display: 'inline-flex', alignItems: 'center', padding: 3, borderRadius: 4, cursor: 'pointer', border: '1px solid var(--border-2)', background: 'transparent', color: 'var(--txt-3)' }}>
        <Pencil size={11} />
      </button>
      {verMacs && (
        <button title="Ver MAC de la ONU y de los equipos detrás" aria-label="Ver MAC" onClick={(e) => { e.stopPropagation(); verMacs(o); }}
          style={{ marginLeft: 4, verticalAlign: 'middle', display: 'inline-flex', alignItems: 'center', padding: '2px 5px', borderRadius: 4, cursor: 'pointer', border: '1px solid var(--border-2)', background: 'transparent', color: 'var(--txt-3)', fontSize: 9, fontWeight: 700, fontFamily: 'var(--font-mono)' }}>
          MAC
        </button>
      )}
    </>
  );
  return (
    <div style={{ overflow: 'auto', maxHeight: '60vh' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse' }}>
        <thead>
          <tr>
            {mostrarPuerto && <th style={th}>Puerto</th>}
            {cab('id', 'ID')}{cab('nombre', 'Nombre')}<th style={th}>SN</th>{cab('estado', 'Estado')}
            {cab('desde', 'Desde')}
            {cab('rxOnu', 'Rx ONU', { textAlign: 'right' })}
            {cab('rxOlt', 'Rx OLT', { textAlign: 'right' })}
            <th style={{ ...th, textAlign: 'right' }}>Tx ONU</th>
            {abrirHistorial && <th style={th}>Historial</th>}
          </tr>
        </thead>
        <tbody>
          {filas.map(o => {
            const clave = `${o.puertoId}-${o.onuId}`;
            return (
            <tr key={clave} data-onu={clave} onClick={onElegir ? () => onElegir(o) : undefined}
              style={{ cursor: onElegir ? 'pointer' : 'default', background: filaSel === clave ? 'var(--accent-glow)' : undefined }}>
              {mostrarPuerto && <td style={{ ...td, fontFamily: 'var(--font-mono)' }}>{o.puertoId}</td>}
              <td style={{ ...td, fontFamily: 'var(--font-mono)' }}>{o.onuId}</td>
              <td style={td}>
                {o.nombre ? (
                  <>
                    <div style={{ color: 'var(--txt)', fontWeight: 600 }}>{o.nombre}{lapiz(o)}</div>
                    {o.cliente?.contrato && <div style={{ fontSize: 11, color: 'var(--txt-3)' }}>{o.cliente.contrato}</div>}
                  </>
                ) : o.cliente ? (
                  <>
                    <div style={{ color: 'var(--txt)', fontWeight: 600 }}>{o.cliente.abonado}{lapiz(o)}</div>
                    {o.cliente.contrato && <div style={{ fontSize: 11, color: 'var(--txt-3)' }}>{o.cliente.contrato}</div>}
                  </>
                ) : <><span style={{ color: 'var(--txt-3)' }}>Sin nombre</span>{lapiz(o)}</>}
              </td>
              <td style={{ ...td, fontFamily: 'var(--font-mono)' }}>{o.serie || '—'}</td>
              <td style={td}><EstadoChip estado={o.estado} /></td>
              <td style={{ ...td, fontSize: 11, color: 'var(--txt-3)', whiteSpace: 'nowrap' }}>{textoDesde(o)}</td>
              <td style={{ ...td, textAlign: 'right' }}><Potencia v={o.rxOnu} tipo="onu" /></td>
              <td style={{ ...td, textAlign: 'right' }}><Potencia v={o.rxOlt} tipo="olt" /></td>
              <td style={{ ...td, textAlign: 'right' }}><Potencia v={o.txOnu} tipo="tx" /></td>
              {abrirHistorial && (
                <td style={td}>
                  <button title="Ver historial de caídas" onClick={(e) => { e.stopPropagation(); abrirHistorial(o); }}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '2px 8px', borderRadius: 4, fontSize: 11, cursor: 'pointer', border: '1px solid var(--border-2)', background: 'transparent', color: 'var(--txt-3)' }}>
                    <History size={12} /> Historial
                  </button>
                </td>
              )}
            </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const sumar = (puertos) => {
  const t = { working: 0, sincronizando: 0, los: 0, dyingGasp: 0, offline: 0, otros: 0, total: 0 };
  for (const p of puertos) for (const k of Object.keys(t)) t[k] += p.contadores[k];
  return t;
};

const detallePuerto = (p) => {
  const c = p.contadores;
  const detalle = ORDEN_GRUPOS.filter(g => c[g]).map(g => `${GRUPOS[g].label}: ${c[g]}`).join(' · ');
  return `${p.nombre || p.puerto} · ${p.estado === 'up' ? 'up' : 'down'} · ${c.total} ONUs${detalle ? ` — ${detalle}` : ''}`;
};

// Panel con cabecera de puerto + contadores + tabla de ONUs (filtrada)
function PanelPuerto({ puerto, filaSel, filtro, leyendo }) {
  const abrirHistorial = useContext(HistorialCtx);
  const visibles = useMemo(() => (puerto ? puerto.onus.filter(o => pasaFiltro(o, filtro)) : []), [puerto, filtro]);
  if (!puerto) return null;
  return (
    <>
      <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--txt)', marginBottom: 8 }}>
        {puerto.nombre} <span style={{ fontWeight: 400, color: 'var(--txt-3)' }}>· puerto {puerto.estado === 'up' ? 'activo' : 'inactivo'} · {puerto.contadores.total} ONUs
          {filtro.tipo !== 'todas' && ` · ${visibles.length} coinciden con "${etiquetaFiltro(filtro)}"`}</span>
        {leyendo && (
          <span style={{ marginLeft: 10, fontSize: 11, fontWeight: 400, color: 'var(--blue)', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <Spinner size={11} color="var(--blue)" /> Leyendo el puerto…
          </span>
        )}
      </div>
      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginBottom: 10 }}>
        {ORDEN_GRUPOS.map(g => <Contador key={g} grupo={g} n={puerto.contadores[g]} />)}
      </div>
      <TablaOnus onus={visibles} filaSel={filaSel} />
    </>
  );
}

// Tabla resumen de puertos con acordeón de ONUs
const peorRxOnu = (p) => {
  let m = null;
  for (const o of p.onus) if (o.estado === 'working' && o.rxOnu != null && (m == null || o.rxOnu < m)) m = o.rxOnu;
  return m;
};
const peorRxSlot = (s) => s.puertos.reduce((m, p) => { const v = peorRxOnu(p); return v != null && (m == null || v < m) ? v : m; }, null);

function VistaC({ slots, abierto, filaSel, abrirPuerto, filtro, plegadas, alternarSlot, leyendoPuerto }) {
  const [orden, setOrden] = useState(null); // { k, dir }
  const filtrando = filtro.tipo !== 'todas';
  const coinc = (p) => p.onus.filter(o => pasaFiltro(o, filtro)).length;
  const columnas = [
    { k: 'puerto', label: 'Puerto', val: (p) => p.puerto, texto: true },
    { k: 'total', label: 'ONUs', val: (p) => p.contadores.total },
    ...(filtrando ? [{ k: 'coinc', label: 'Coincidencias', val: coinc }] : []),
    { k: 'working', label: 'Working', val: (p) => p.contadores.working },
    { k: 'los', label: 'LOS', val: (p) => p.contadores.los },
    { k: 'dying', label: 'Dying', val: (p) => p.contadores.dyingGasp },
    { k: 'offline', label: 'OffLine', val: (p) => p.contadores.offline },
    { k: 'rx', label: 'Peor Rx ONU', val: (p) => peorRxOnu(p) },
    { k: 'estado', label: 'Estado', val: (p) => p.estado, texto: true },
  ];
  const th = { padding: '8px 10px', fontSize: 10, color: 'var(--txt-3)', fontFamily: 'var(--font-mono)', textTransform: 'uppercase', letterSpacing: '0.06em', borderBottom: '1px solid var(--border)', whiteSpace: 'nowrap', cursor: 'pointer', userSelect: 'none' };
  const td = { padding: '7px 10px', fontSize: 12, borderBottom: '1px solid var(--border)', fontFamily: 'var(--font-mono)' };
  const alternarOrden = (k) => setOrden(o => (o?.k !== k ? { k, dir: 'asc' } : o.dir === 'asc' ? { k, dir: 'desc' } : null));
  const ordenar = (puertos) => {
    if (!orden) return puertos;
    const col = columnas.find(c => c.k === orden.k);
    if (!col) return puertos;
    const f = orden.dir === 'asc' ? 1 : -1;
    return [...puertos].sort((a, b) => {
      const va = col.val(a), vb = col.val(b);
      if (va == null && vb == null) return 0;
      if (va == null) return 1;   // vacíos siempre al final
      if (vb == null) return -1;
      return (col.texto ? String(va).localeCompare(String(vb), undefined, { numeric: true }) : va - vb) * f;
    });
  };
  const num = (n, color) => <span style={{ color: n ? color : 'var(--txt-hint)', fontWeight: n ? 700 : 400 }}>{n}</span>;
  return (
    <Card style={{ padding: 0 }}>
      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead>
            <tr>
              {columnas.map(c => (
                <th key={c.k} onClick={() => alternarOrden(c.k)} style={{ ...th, textAlign: c.k === 'puerto' || c.k === 'estado' ? 'left' : 'right' }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                    {c.label}{orden?.k === c.k && (orden.dir === 'asc' ? <ArrowUp size={10} /> : <ArrowDown size={10} />)}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {slots.map(s => {
              const c = sumar(s.puertos);
              const nCoinc = s.puertos.reduce((a, p) => a + coinc(p), 0);
              const sinCoinc = filtrando && nCoinc === 0;
              const plegada = plegadas.has(s.slot) || sinCoinc;
              const tdT = { padding: '8px 10px', background: 'var(--bg-3)', borderTop: '2px solid var(--accent)', borderBottom: '1px solid var(--border-2)', fontFamily: 'var(--font-mono)', fontSize: 11, textAlign: 'right' };
              return (
              <React.Fragment key={s.slot}>
                <tr onClick={() => alternarSlot(s.slot)} style={{ cursor: 'pointer', opacity: sinCoinc ? 0.5 : 1 }} title={plegada ? 'Desplegar tarjeta' : 'Plegar tarjeta'}>
                  <td style={{ ...tdT, textAlign: 'left', fontSize: 12, fontWeight: 700, color: 'var(--txt)' }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      {plegada ? <ChevronRight size={14} /> : <ChevronDown size={14} />}Tarjeta {s.slot}
                      {sinCoinc && <span style={{ fontSize: 10, fontWeight: 400, color: 'var(--txt-3)' }}>0 coincidencias</span>}
                    </span>
                  </td>
                  <td style={{ ...tdT, fontWeight: 700 }}>{c.total}</td>
                  {filtrando && <td style={{ ...tdT, fontWeight: 700 }}>{nCoinc}</td>}
                  <td style={{ ...tdT, fontWeight: 700, color: 'var(--green)' }}>{c.working}</td>
                  <td style={{ ...tdT, fontWeight: 700, color: c.los ? 'var(--red)' : 'var(--txt-hint)' }}>{c.los}</td>
                  <td style={{ ...tdT, fontWeight: 700, color: c.dyingGasp ? 'var(--yellow)' : 'var(--txt-hint)' }}>{c.dyingGasp}</td>
                  <td style={{ ...tdT, fontWeight: 700, color: c.offline ? 'var(--red)' : 'var(--txt-hint)' }}>{c.offline}</td>
                  <td style={tdT}><Potencia v={peorRxSlot(s)} tipo="onu" /></td>
                  <td style={tdT} />
                </tr>
                {!plegada && ordenar(s.puertos).map(p => {
                  const cp = p.contadores;
                  const abre = abierto?.slot === s.slot && abierto?.puerto === p.puerto;
                  const rx = peorRxOnu(p);
                  const down = p.estado !== 'up';
                  return (
                    <React.Fragment key={p.puerto}>
                      <tr onClick={() => abrirPuerto(s.slot, p.puerto)} title={detallePuerto(p)}
                        style={{ cursor: 'pointer', background: abre ? 'var(--accent-glow)' : undefined, opacity: down || cp.total === 0 ? 0.65 : 1 }}>
                        <td style={{ ...td, fontWeight: 700, color: abre ? 'var(--accent)' : 'var(--txt)' }}>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                            {abre ? <ChevronDown size={13} /> : <ChevronRight size={13} />}{p.puerto}
                          </span>
                        </td>
                        <td style={{ ...td, textAlign: 'right' }}>{cp.total}</td>
                        {filtrando && <td style={{ ...td, textAlign: 'right' }}>{num(coinc(p), 'var(--accent)')}</td>}
                        <td style={{ ...td, textAlign: 'right' }}>{num(cp.working, 'var(--green)')}</td>
                        <td style={{ ...td, textAlign: 'right' }}>{num(cp.los, 'var(--red)')}</td>
                        <td style={{ ...td, textAlign: 'right' }}>{num(cp.dyingGasp, 'var(--yellow)')}</td>
                        <td style={{ ...td, textAlign: 'right' }}>{num(cp.offline, 'var(--red)')}</td>
                        <td style={{ ...td, textAlign: 'right' }}><Potencia v={rx} tipo="onu" /></td>
                        <td style={{ ...td }}>
                          <span style={{ color: down ? 'var(--txt-3)' : 'var(--green)', fontWeight: 600 }}>{down ? 'down' : 'up'}</span>
                        </td>
                      </tr>
                      {abre && (
                        <tr>
                          <td colSpan={columnas.length} style={{ padding: 12, background: 'var(--bg-2)', borderBottom: '1px solid var(--border)' }}>
                            <PanelPuerto puerto={p} filaSel={filaSel} filtro={filtro} leyendo={leyendoPuerto} />
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </React.Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function Chip({ activo, onClick, children }) {
  return (
    <button onClick={onClick} style={{
      padding: '3px 11px', borderRadius: 14, fontSize: 12, fontWeight: 600, cursor: 'pointer',
      border: `1px solid ${activo ? 'var(--accent)' : 'var(--border-2)'}`,
      background: activo ? 'var(--accent-glow)' : 'transparent', color: activo ? 'var(--accent)' : 'var(--txt-3)',
    }}>{children}</button>
  );
}

// Las 20 ONUs working con peor Rx ONU de toda la OLT
function ModalPeores({ open, onClose, onus, arbol, sede, pendientes }) {
  const lista = useMemo(() => peoresRx(onus, 20), [onus]);
  const cols = ['puerto', 'id', 'nombre', 'cliente', 'serie', 'rxOnu', 'rxOlt'];
  const meta = () => ({
    titulo: `${arbol.olt.nombre} peores 20`, empresa: 'Enet Fiber', logo: `${window.location.origin}/logo-e.png`, olt: arbol.olt.nombre, sede,
    modelo: arbol.olt.modelo, alcance: 'OLT completa', filtro: 'Peores 20 (Rx ONU, working)', leidoEn: arbol.leidoEn, pendientes,
  });
  const th = { textAlign: 'left', padding: '6px 8px', fontSize: 10, color: 'var(--txt-3)', fontFamily: 'var(--font-mono)', textTransform: 'uppercase', borderBottom: '1px solid var(--border)' };
  const td = { padding: '6px 8px', fontSize: 12, borderBottom: '1px solid var(--border)' };
  return (
    <Modal open={open} onClose={onClose} title="Peores 20 · Rx ONU" width={820}>
      {pendientes && <div style={{ fontSize: 12, color: 'var(--yellow)', marginBottom: 8 }}>Algunas potencias aún se están leyendo; la lista puede cambiar.</div>}
      {lista.length === 0 ? <Empty icon={<TrendingDown size={28} />} title="Sin potencias" subtitle="Aún no hay ONUs working con Rx ONU medido" /> : (
        <div style={{ overflow: 'auto', maxHeight: '55vh' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr>
              <th style={th}>#</th><th style={th}>Puerto</th><th style={th}>ID</th><th style={th}>Nombre / cliente</th><th style={th}>Serie</th>
              <th style={{ ...th, textAlign: 'right' }}>Rx ONU</th><th style={{ ...th, textAlign: 'right' }}>Rx OLT</th>
            </tr></thead>
            <tbody>
              {lista.map((o, i) => (
                <tr key={`${o.puertoId}-${o.onuId}`}>
                  <td style={{ ...td, color: 'var(--txt-3)' }}>{i + 1}</td>
                  <td style={{ ...td, fontFamily: 'var(--font-mono)' }}>{o.puertoId}</td>
                  <td style={{ ...td, fontFamily: 'var(--font-mono)' }}>{o.onuId}</td>
                  <td style={td}>{o.nombre || o.cliente?.abonado || <span style={{ color: 'var(--txt-3)' }}>Sin nombre</span>}
                    {o.cliente?.contrato && <div style={{ fontSize: 11, color: 'var(--txt-3)' }}>{o.cliente.contrato}</div>}</td>
                  <td style={{ ...td, fontFamily: 'var(--font-mono)' }}>{o.serie || '—'}</td>
                  <td style={{ ...td, textAlign: 'right' }}><Potencia v={o.rxOnu} tipo="onu" /></td>
                  <td style={{ ...td, textAlign: 'right' }}><Potencia v={o.rxOlt} tipo="olt" /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 12 }}>
        <Btn variant="ghost" onClick={onClose}>Cerrar</Btn>
        <Btn variant="ghost" disabled={!lista.length} onClick={() => descargarArchivo({ onus: lista, cols, formato: 'xlsx', nombreBase: `${arbol.olt.nombre.replace(/[^A-Za-z0-9]+/g, '-')}_peores-20` })}>Exportar Excel</Btn>
        <Btn icon={<Printer size={13} />} disabled={!lista.length} onClick={() => imprimirLista({ onus: lista, cols, meta: meta() })}>Imprimir</Btn>
      </div>
    </Modal>
  );
}

export default function MonitoreoOlt() {
  const [params, setParams] = useSearchParams();
  const [oltId, setOltId] = useState(params.get('olt') || '');
  const [abierto, setAbierto] = useState(null); // { slot, puerto }
  const [filaSel, setFilaSel] = useState(null);
  const [busqueda, setBusqueda] = useState('');
  const [resSnmp, setResSnmp] = useState(null);
  const [filtro, setFiltro] = useState({ tipo: 'todas' });
  const [verExportar, setVerExportar] = useState(false);
  const [plegadas, setPlegadas] = useState(() => new Set());
  const [verSubir, setVerSubir] = useState(false);
  const [verPeores, setVerPeores] = useState(false);
  const forzar = useRef(false);
  const forzarPuerto = useRef(false);
  const [leidos, setLeidos] = useState({}); // 'oltId|1/3/1' → respuesta del puerto (se mezcla sobre el árbol si es más nueva)
  const [quierePot, setQuierePot] = useState(false);
  const puertoInicial = useRef(params.get('puerto') || null); // ?puerto=1/3/12 desde una alerta
  const [onuHistorial, setOnuHistorial] = useState(null);
  const [onuRenombrar, setOnuRenombrar] = useState(null);
  const [onuMacs, setOnuMacs] = useState(null);
  const [verLimpieza, setVerLimpieza] = useState(null); // 'manual' | 'propuesta'
  const marcarTrasCambio = useRef(null); // resultado de búsqueda por MAC en otra OLT: se marca al cargar su árbol
  const rolUsuario = useAuthStore(s => s.usuario?.rol);
  const puedeEditar = rolUsuario === 'SUPERADMIN' || rolUsuario === 'OPERADOR_NOC';
  const [menuMas, setMenuMas] = useState(false);
  // Aviso automático: limpieza de ONUs caídas pendiente de autorizar (SUPERADMIN y OPERADOR_NOC)
  const { data: limpiezaPend } = useQuery({
    queryKey: ['limpieza-propuesta'], enabled: puedeEditar, retry: false, refetchInterval: 5 * 60 * 1000,
    queryFn: () => monitoreoApi.limpiezaPropuesta().then(r => r.data.propuesta),
  });
  const [verAlertas, setVerAlertas] = useState(false);
  const menuRef = useRef(null);
  const [filtroCaidas, setFiltroCaidas] = useState(FILTRO_CAIDAS_INICIAL);
  const [diasGraf, setDiasGraf] = useState(1);
  const [alcanceGraf, setAlcanceGraf] = useState('olt');
  const qc = useQueryClient();

  // Pestaña activa en la URL (?tab=caidas | graficos); sin parámetro = Puertos
  const esSuper = rolUsuario === 'SUPERADMIN';
  const tab = ['caidas', 'graficos', ...(esSuper ? ['consola'] : [])].includes(params.get('tab')) ? params.get('tab') : 'puertos';
  const setTab = (t) => setParams(prev => {
    const n = new URLSearchParams(prev);
    if (t === 'puertos') n.delete('tab'); else n.set('tab', t);
    return n;
  }, { replace: true });

  const { data: olts = [], isLoading: cargandoOlts } = useQuery({
    queryKey: ['snmp-olts'],
    queryFn: () => oltApi.snmpOlts().then(r => r.data),
  });

  const { data: arbol, isFetching, error, refetch } = useQuery({
    queryKey: ['snmp-arbol', oltId],
    enabled: !!oltId,
    retry: false,
    staleTime: 2 * 60 * 1000,
    // El servidor responde al instante con lo que tiene y lee la OLT en segundo plano: mientras diga
    // `actualizando` (o lea potencias de toda la OLT) se vuelve a pedir cada 3 s. Solo con la pantalla abierta.
    refetchInterval: (q) => (q.state.data?.actualizando || q.state.data?.potenciasOnu === 'pendiente' ? 3000 : false),
    queryFn: () => {
      const refrescar = forzar.current;
      forzar.current = false;
      return oltApi.snmpArbol(oltId, refrescar).then(r => r.data);
    },
  });

  // Al desplegar un puerto se lee solo ese puerto (con potencias); mientras tanto se ve lo que ya haya del árbol
  const { data: puertoLeido, isFetching: leyendoPuerto, refetch: refetchPuerto } = useQuery({
    queryKey: ['snmp-puerto', oltId, abierto?.puerto],
    enabled: !!oltId && !!abierto && !!arbol,
    retry: false,
    staleTime: 60 * 1000,
    queryFn: () => {
      const refrescar = forzarPuerto.current;
      forzarPuerto.current = false;
      return oltApi.snmpPuerto(oltId, abierto.slot, Number(abierto.puerto.split('/')[2]), refrescar).then(r => r.data);
    },
  });
  useEffect(() => {
    if (!puertoLeido) return;
    setLeidos(l => ({ ...l, [`${oltId}|${puertoLeido.puerto.puerto}`]: puertoLeido }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [puertoLeido]);

  // Desde cuándo está cada ONU en su estado actual (datos propios del monitoreo)
  const { data: estadoActual } = useQuery({
    queryKey: ['monitoreo-estado-actual', oltId],
    enabled: !!oltId,
    refetchInterval: 60000,
    queryFn: () => monitoreoApi.estadoActual(oltId).then(r => r.data.items),
  });
  const desdeMap = useMemo(() => {
    const m = new Map();
    for (const e of estadoActual || []) m.set(`${e.puerto}/${e.onuId}`, e);
    return m;
  }, [estadoActual]);

  const probar = useMutation({
    mutationFn: () => oltApi.snmpTest(oltId).then(r => r.data),
    onSuccess: setResSnmp,
    onError: (e) => setResSnmp({ estado: 'sin_respuesta', mensaje: e.response?.data?.error || 'No se pudo probar SNMP' }),
  });

  const { data: alertasActivas = [] } = useQuery({
    queryKey: ['monitoreo-alertas-olt', oltId],
    enabled: !!oltId,
    refetchInterval: 60000,
    queryFn: () => monitoreoApi.alertas({ estado: 'activas', oltId, pageSize: 20 }).then(r => r.data.items),
  });

  const leerAhora = useMutation({
    mutationFn: () => monitoreoApi.leerAhora(oltId).then(r => r.data),
    onSuccess: (r) => {
      if (r.omitida) toast('La lectura se omitió: ya hay otra en curso');
      else toast.success(`Lectura lista: ${r.onus} ONUs, ${r.eventos} cambios, ${r.alertasNuevas} alertas nuevas, ${r.alertasResueltas} resueltas`);
      qc.invalidateQueries({ queryKey: ['monitoreo-alertas-olt'] });
      qc.invalidateQueries({ queryKey: ['monitoreo-alertas'] });
      qc.invalidateQueries({ queryKey: ['monitoreo-resumen'] });
      qc.invalidateQueries({ queryKey: ['monitoreo-graficos'] });
      qc.invalidateQueries({ queryKey: ['monitoreo-historial'] });
      qc.invalidateQueries({ queryKey: ['monitoreo-estado-actual'] });
    },
    onError: (e) => {
      const st = e.response?.status, cod = e.response?.data?.codigo;
      if (st === 429 || cod === 'demasiado_pronto') toast.error('Se leyó hace muy poco. Espera un momento antes de volver a leer esta OLT.');
      else if (st === 504 || cod === 'sin_respuesta') toast.error('La OLT no respondió a la lectura. Revisa que esté encendida y alcanzable.');
      else toast.error(e.response?.data?.error || 'No se pudo leer la OLT');
    },
  });

  const sincronizar = useMutation({
    mutationFn: () => monitoreoApi.sincronizar(oltId).then(r => r.data),
    onSuccess: (r) => {
      toast.success(`Sincronizado: ${r.nuevas} nuevas, ${r.actualizadas} actualizadas, ${r.eliminadas} eliminadas`);
      if (!r.completa) toast(r.aviso || 'La lectura quedó incompleta: no se eliminó ninguna ONU', { icon: '⚠️', duration: 8000 });
      qc.invalidateQueries({ queryKey: ['snmp-arbol', oltId] });
      qc.invalidateQueries({ queryKey: ['snmp-puerto', oltId] });
      qc.invalidateQueries({ queryKey: ['monitoreo-estado-actual'] });
    },
    onError: (e) => {
      const st = e.response?.status;
      if (st === 429) toast.error(e.response?.data?.error || 'Se sincronizó hace poco. Espera un momento.');
      else toast.error(e.response?.data?.error || 'No se pudo sincronizar la OLT');
    },
  });

  // Sector → Sede → OLT (ordenado por orden del sector, nombre de sede y nombre de OLT)
  const [sectorFiltro, setSectorFiltro] = useState(() => { try { return localStorage.getItem('mo-sector') || ''; } catch { return ''; } });
  const elegirSector = (id) => { setSectorFiltro(id); try { localStorage.setItem('mo-sector', id); } catch { /* sin almacenamiento */ } };
  const sinPrefijoSede = (n) => String(n ?? '').replace(/^sede\s+/i, '');
  const porSectorTodos = useMemo(() => {
    // La misma OLT física registrada en varias sedes se muestra UNA vez (con las sedes entre paréntesis)
    const unicas = new Map();
    for (const o of olts) {
      const k = o.canonicaId || o.id;
      const previa = unicas.get(k);
      if (!previa || (o.id === k && previa.id !== k)) unicas.set(k, o);
    }
    return agruparPorSector([...unicas.values()], o => o.sede?.sector).map(g => {
      const m = new Map();
      for (const o of g.items) {
        const k = o.sede?.nombre || 'Sin sede';
        if (!m.has(k)) m.set(k, []);
        m.get(k).push(o);
      }
      const sedes = [...m.entries()]
        .sort((x, y) => x[0].localeCompare(y[0], 'es'))
        .map(([sede, lista]) => [sede, lista.sort((x, y) => String(x.nombre).localeCompare(String(y.nombre), 'es'))]);
      return { sector: g.sector, sedes };
    });
  }, [olts]);
  const sectoresPresentes = porSectorTodos.map(g => g.sector);
  const filtroValido = sectoresPresentes.some(sc => String(sc.id ?? 'none') === sectorFiltro);
  const porSector = filtroValido ? porSectorTodos.filter(g => String(g.sector.id ?? 'none') === sectorFiltro) : porSectorTodos;
  const sedeNombre = (() => {
    const o = olts.find(x => x.id === oltId);
    const compartidas = o?.sedesCompartidas || [];
    return compartidas.length > 1 ? compartidas.map(s => s.nombre).join(', ') : (o?.sede?.nombre || null);
  })();

  const cambiarOlt = (id) => {
    puertoInicial.current = null;
    setOltId(id); setParams(id ? { olt: id, ...(tab !== 'puertos' && { tab }) } : {}, { replace: true });
    setAbierto(null); setFilaSel(null); setBusqueda(''); setResSnmp(null); setFiltro({ tipo: 'todas' }); setFiltroCaidas(FILTRO_CAIDAS_INICIAL); setAlcanceGraf('olt');
  };
  const actualizarTodo = () => { forzar.current = true; refetch(); };
  // Con un puerto desplegado, "Actualizar" refresca solo ese puerto
  const actualizarPuerto = () => { forzarPuerto.current = true; refetchPuerto(); };
  const soloPuerto = tab === 'puertos' && !!abierto && !!arbol;
  const actualizar = () => (soloPuerto ? actualizarPuerto() : actualizarTodo());

  // ZXAN: Rx/Tx de toda la OLT solo cuando hace falta (Peores 20, exportar, potencia elevada)
  const esZxan = arbol?.olt?.familia === 'ZXAN';
  const pedirPotencias = () => { if (esZxan) setQuierePot(true); };
  useEffect(() => {
    if (!quierePot || !arbol || arbol.origen === 'bd') return;
    setQuierePot(false);
    if (!esZxan || ['pendiente', 'completa'].includes(arbol.potenciasOnu)) return;
    oltApi.snmpPotencias(oltId)
      .then(() => qc.invalidateQueries({ queryKey: ['snmp-arbol', oltId] }))
      .catch(() => toast.error('No se pudieron pedir las potencias de la OLT'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quierePot, arbol]);

  // Árbol con puertoId, slot y "desde" en cada ONU. Un puerto leído por separado reemplaza al del árbol si es igual o más nuevo.
  const slots = useMemo(() => (arbol?.slots || []).map(s => ({
    ...s,
    puertos: s.puertos.map(pa => {
      const l = leidos[`${oltId}|${pa.puerto}`];
      const p = l && Date.parse(l.leidoEn) >= Date.parse(arbol.leidoEn) ? l.puerto : pa;
      return {
        ...p,
        onus: p.onus.map(o => ({ ...o, puertoId: p.puerto, slot: s.slot, desde: desdeMap.get(`${p.puerto}/${o.onuId}`)?.desde || null })),
      };
    }),
  })), [arbol, desdeMap, leidos, oltId]);

  const resumen = useMemo(() => sumar(slots.flatMap(s => s.puertos)), [slots]);
  const todasOnus = useMemo(() => slots.flatMap(s => s.puertos.flatMap(p => p.onus)), [slots]);
  const estadosPresentes = useMemo(() => [...new Set(todasOnus.map(o => o.estado))].sort(), [todasOnus]);

  const q = busqueda.trim().toLowerCase();
  const resultados = q ? todasOnus.filter(o =>
    [o.nombre, o.descripcion, o.serie, o.cliente?.abonado, o.cliente?.contrato]
      .some(v => v && String(v).toLowerCase().includes(q))) : null;
  const macBuscada = normalizarMac(busqueda);
  const onuSel = filaSel ? todasOnus.find(o => `${o.puertoId}-${o.onuId}` === filaSel) || null : null;

  const claveLs = `noc.olt.plegadas.${oltId}`;
  useEffect(() => {
    try { setPlegadas(new Set(JSON.parse(localStorage.getItem(claveLs) || '[]'))); } catch { setPlegadas(new Set()); }
  }, [claveLs]);
  const guardarPlegadas = (set) => { setPlegadas(set); try { localStorage.setItem(claveLs, JSON.stringify([...set])); } catch { /* sin almacenamiento */ } };
  const alternarSlot = (slot) => { const n = new Set(plegadas); n.has(slot) ? n.delete(slot) : n.add(slot); guardarPlegadas(n); };
  // Si el puerto abierto (buscador, "Ir al puerto", alerta) está en una tarjeta plegada, se despliega
  useEffect(() => {
    if (!abierto || !plegadas.has(abierto.slot)) return;
    const n = new Set(plegadas); n.delete(abierto.slot); guardarPlegadas(n);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abierto]);
  useEffect(() => {
    const onScroll = () => setVerSubir(window.scrollY > 300);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  const abrirPuerto = (slot, pu) => {
    setFilaSel(null);
    setAbierto(a => (a?.slot === slot && a?.puerto === pu ? null : { slot, puerto: pu }));
  };
  // Desde la pestaña Caídas: ir al puerto, desplegarlo y resaltar la ONU
  const irAPuerto = (i) => {
    setFiltro({ tipo: 'todas' }); setBusqueda('');
    setAbierto({ slot: i.slot, puerto: i.puerto }); setFilaSel(`${i.puerto}-${i.onuId}`);
    setTab('puertos');
  };
  // Desde la pestaña Gráficos: clic en una hora → lista de caídas de esa hora
  const verCaidasDeHora = (t, dias, puerto) => {
    setFiltroCaidas({ ...FILTRO_CAIDAS_INICIAL, periodo: dias === 1 ? '24h' : dias === 7 ? '7d' : '30d', puerto: puerto || '', hora: t });
    setTab('caidas');
  };
  const elegirResultado = (o) => {
    setAbierto({ slot: o.slot, puerto: o.puertoId }); setFilaSel(`${o.puertoId}-${o.onuId}`); setBusqueda('');
  };
  // Resultado de "Buscar MAC": misma OLT → abre el puerto; otra OLT → cambia de OLT y marca al cargar
  const elegirPorMac = (r) => {
    const [, slot] = r.puerto.split('/');
    if (r.oltId === oltId) {
      setAbierto({ slot: Number(slot), puerto: r.puerto }); setFilaSel(`${r.puerto}-${r.onuId}`); setBusqueda('');
    } else {
      marcarTrasCambio.current = r;
      cambiarOlt(r.oltId);
    }
  };
  useEffect(() => {
    const r = marcarTrasCambio.current;
    if (!r || !arbol || r.oltId !== oltId) return;
    const sl = arbol.slots.find(s => s.puertos.some(p => p.puerto === r.puerto));
    marcarTrasCambio.current = null;
    if (!sl) return;
    setAbierto({ slot: sl.slot, puerto: r.puerto }); setFilaSel(`${r.puerto}-${r.onuId}`);
  }, [arbol, oltId]);
  // Llegada desde una alerta (?puerto=1/3/12): se abre ese puerto una sola vez
  useEffect(() => {
    const pu = puertoInicial.current;
    if (!pu || !arbol) return;
    puertoInicial.current = null;
    const sl = arbol.slots.find(s => s.puertos.some(p => p.puerto === pu));
    if (!sl) return;
    setAbierto({ slot: sl.slot, puerto: pu });
  }, [arbol]);
  useEffect(() => {
    if (!filaSel || resultados) return;
    const el = document.querySelector(`tr[data-onu="${filaSel}"]`);
    if (el) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [filaSel, abierto, resultados]);
  const msgError = error?.response?.data?.error || (error ? 'No se pudo leer la OLT por SNMP' : null);
  const estilosSnmp = {
    ok:             { color: 'var(--green)',  bg: 'var(--green-bg)' },
    vista_limitada: { color: 'var(--yellow)', bg: 'var(--yellow-bg)' },
    sin_respuesta:  { color: 'var(--red)',    bg: 'var(--red-bg)' },
  };
  const pendientes = arbol?.potenciasOnu === 'pendiente' || quierePot;
  const hace = (v) => haceCuanto(v);
  // Menú "Más": se cierra con clic fuera o Esc
  useEffect(() => {
    if (!menuMas) return;
    const fuera = (e) => { if (menuRef.current && !menuRef.current.contains(e.target)) setMenuMas(false); };
    const tecla = (e) => { if (e.key === 'Escape') setMenuMas(false); };
    document.addEventListener('mousedown', fuera); document.addEventListener('keydown', tecla);
    return () => { document.removeEventListener('mousedown', fuera); document.removeEventListener('keydown', tecla); };
  }, [menuMas]);

  return (
    <HistorialCtx.Provider value={oltId ? setOnuHistorial : null}>
    <RenombrarCtx.Provider value={oltId && puedeEditar ? setOnuRenombrar : null}>
    <MacsCtx.Provider value={oltId && puedeEditar ? setOnuMacs : null}>
    <div style={{ padding: '14px 20px', display: 'flex', flexDirection: 'column', gap: 10 }}>
      <style>{ESTILOS}</style>
      {puedeEditar && limpiezaPend && (
        <div role="status" style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', padding: '8px 14px', borderRadius: 8, background: 'var(--yellow-bg)', borderLeft: '3px solid var(--yellow)', fontSize: 12 }}>
          <AlertTriangle size={15} color="var(--yellow)" />
          <span style={{ color: 'var(--txt)', fontWeight: 600 }}>Hay una limpieza pendiente de autorizar ({(limpiezaPend.items || []).length} ONUs)</span>
          <Btn size="sm" variant="yellow" onClick={() => setVerLimpieza('propuesta')} style={{ marginLeft: 'auto' }}>Revisar</Btn>
        </div>
      )}
      <Card style={{ padding: '10px 14px' }}>
        <div className="mo-fila" style={{ gap: 10 }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }} title="SNMP · solo lectura">
            <Router size={16} color="var(--accent)" />
            <h1 style={{ fontSize: 15, fontWeight: 700, color: 'var(--txt)', whiteSpace: 'nowrap' }}>Monitoreo OLT</h1>
          </span>
          <div style={{ flex: '0 1 320px', minWidth: 200 }}>
            <Select aria-label="OLT" value={oltId} onChange={e => cambiarOlt(e.target.value)} disabled={cargandoOlts} style={{ padding: '6px 10px', fontSize: 12 }}>
              <option value="">Selecciona una OLT…</option>
              {porSector.map(g => (
                <optgroup key={g.sector.id ?? 'none'} label={String(g.sector.nombre).toUpperCase()}>
                  {g.sedes.flatMap(([sede, lista]) => lista.map(o => (
                    <option key={o.id} value={o.id}>
                      {`${sinPrefijoSede(sede)} — ${o.nombre} (${o.modelo || '—'})`}{(o.sedesCompartidas?.length || 0) > 1 ? ` · ${o.sedesCompartidas.map(s => sinPrefijoSede(s.nombre)).join(', ')}` : ''}
                    </option>
                  )))}
                </optgroup>
              ))}
            </Select>
          </div>
          {sectoresPresentes.length > 1 && (
            <div className="mo-fila" role="group" aria-label="Filtrar por sector" style={{ gap: 4 }}>
              {[{ id: '', nombre: 'Todos' }, ...sectoresPresentes.map(sc => ({ id: String(sc.id ?? 'none'), nombre: sc.nombre }))].map(sc => (
                <Btn key={sc.id || 'todos'} size="sm" variant={(filtroValido ? sectorFiltro : '') === sc.id ? 'primary' : 'ghost'}
                  onClick={() => elegirSector(sc.id)} style={{ padding: '4px 10px', fontSize: 11 }}>{sc.nombre}</Btn>
              ))}
            </div>
          )}
          {arbol && (
            <div className="mo-fila" style={{ gap: 5 }}>
              {ORDEN_GRUPOS.filter(g => g === 'working' || resumen[g] > 0).map(g => <ChipResumen key={g} grupo={g} n={resumen[g]} />)}
            </div>
          )}
          <div className="mo-fila" style={{ marginLeft: 'auto', gap: 6 }}>
            <Btn size="sm" icon={<RefreshCw size={13} />} onClick={actualizar} disabled={!oltId}
              loading={soloPuerto ? leyendoPuerto : (isFetching || !!arbol?.actualizando)} style={{ padding: '6px 12px' }}
              title={soloPuerto ? `Actualizar solo el puerto ${abierto.puerto}` : 'Actualizar toda la OLT'}>{soloPuerto ? `Actualizar ${abierto.puerto}` : 'Actualizar'}</Btn>
            {puedeEditar && (
              <Btn size="sm" variant="ghost" icon={<RefreshCcw size={13} />} onClick={() => sincronizar.mutate()} disabled={!oltId || sincronizar.isPending}
                loading={sincronizar.isPending} style={{ padding: '6px 12px' }}
                title="Lee toda la OLT y agrega, actualiza o quita ONUs en el panel">Sincronizar</Btn>
            )}
            {puedeEditar && (
              <Btn size="sm" variant="ghost" icon={<Trash2 size={13} />} onClick={() => setVerLimpieza('manual')} disabled={!oltId} style={{ padding: '6px 12px' }}
                title="Borra de la OLT las ONUs que llevan muchas horas caídas (con vista previa y respaldo)">Limpiar caídas</Btn>
            )}
            <div ref={menuRef} style={{ position: 'relative' }}>
              <Btn variant="ghost" size="sm" icon={<MoreHorizontal size={14} />} onClick={() => setMenuMas(v => !v)} style={{ padding: '6px 10px' }}>Más</Btn>
              {menuMas && (
                <div role="menu" style={{ position: 'absolute', right: 0, top: 'calc(100% + 4px)', zIndex: 40, minWidth: 190, padding: 4, borderRadius: 8, background: 'var(--bg-card)', border: '1px solid var(--border-2)', boxShadow: '0 6px 20px rgba(0,0,0,.35)' }}>
                  {[
                    ...(soloPuerto ? [{ label: 'Actualizar toda la OLT', icon: <RefreshCw size={14} />, off: !oltId || !!arbol?.actualizando, run: actualizarTodo }] : []),
                    { label: 'Imprimir / Exportar', icon: <Printer size={14} />, off: !arbol, run: () => setVerExportar(true) },
                    { label: 'Peores 20', icon: <TrendingDown size={14} />, off: !arbol, run: () => { pedirPotencias(); setVerPeores(true); } },
                    { label: 'Leer ahora', icon: <Zap size={14} />, off: !oltId || leerAhora.isPending, load: leerAhora.isPending, run: () => leerAhora.mutate() },
                    { label: 'Probar SNMP', icon: <Activity size={14} />, off: !oltId || probar.isPending, load: probar.isPending, run: () => probar.mutate() },
                  ].map(it => (
                    <button key={it.label} role="menuitem" className="mo-item" disabled={it.off} onClick={() => { setMenuMas(false); it.run(); }}>
                      {it.load ? <Spinner size={12} color="currentColor" /> : it.icon}{it.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

        {arbol && (
          <div className="mo-fila" style={{ marginTop: 6, fontSize: 11, color: 'var(--txt-3)', fontFamily: 'var(--font-mono)' }}>
            <span>{arbol.olt.modelo} · {resumen.total} ONUs · {arbol.origen === 'bd' ? 'último estado guardado' : 'leído'} {new Date(arbol.leidoEn).toLocaleTimeString('es-PE', { hour: 'numeric', minute: '2-digit' })} ({hace(arbol.leidoEn)})</span>
            {arbol.actualizando && (
              <span style={{ color: 'var(--blue)', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Spinner size={11} color="var(--blue)" /> Actualizando…
              </span>
            )}
            {pendientes && (
              <span style={{ color: 'var(--blue)', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Spinner size={11} color="var(--blue)" /> Leyendo potencias de toda la OLT…
              </span>
            )}
            {arbol.origen === 'bd' && <span title="Sin potencias hasta que termine la lectura de la OLT">sin potencias todavía</span>}
          </div>
        )}

        {oltId && alertasActivas.length > 0 && (
          <div style={{ marginTop: 8, padding: '5px 10px', borderRadius: 6, background: 'var(--red-bg)', borderLeft: '3px solid var(--red)' }}>
            <div className="mo-fila" style={{ justifyContent: 'space-between', fontSize: 12 }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 700, color: 'var(--red)' }}>
                <Siren size={14} /> {alertasActivas.length} {alertasActivas.length === 1 ? 'alerta activa' : 'alertas activas'}
              </span>
              <button className="mo-link" onClick={() => setVerAlertas(v => !v)}>{verAlertas ? 'Ocultar' : 'Ver'}</button>
            </div>
            {verAlertas && alertasActivas.map(a => (
              <div key={a.id} style={{ fontSize: 12, color: 'var(--txt)', padding: '2px 0' }}>
                <span style={{ fontWeight: 700, color: 'var(--red)' }}>{TIPOS_ALERTA[a.tipo]?.label || a.tipo}</span>{' · '}
                <Link to={`/alertas-olt?alerta=${a.id}`} style={{ color: 'var(--txt)', textDecoration: 'underline' }}>{a.mensaje}</Link>
                <span style={{ color: 'var(--txt-3)' }}> · {haceCuanto(a.creadaEn)}</span>
              </div>
            ))}
          </div>
        )}

        {resSnmp && (() => {
          const e = estilosSnmp[resSnmp.estado] || estilosSnmp.sin_respuesta;
          return (
            <div style={{ marginTop: 8, padding: '6px 10px', borderRadius: 6, background: e.bg, color: e.color, fontSize: 12 }}>
              <strong>{resSnmp.estado === 'ok' ? 'SNMP OK' : resSnmp.estado === 'vista_limitada' ? 'Vista limitada' : 'Sin respuesta'}</strong>
              {resSnmp.sysName ? ` · ${resSnmp.sysName}` : ''}{resSnmp.latenciaMs ? ` · ${resSnmp.latenciaMs} ms` : ''}
              <div style={{ color: 'var(--txt-3)', marginTop: 2 }}>{resSnmp.mensaje}</div>
            </div>
          );
        })()}

        {arbol && (
          <div className="mo-fila" style={{ marginTop: 8, justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', gap: 2 }}>
              {[{ k: 'puertos', label: 'Puertos', icon: <ListTree size={14} /> }, { k: 'caidas', label: 'Caídas', icon: <TrendingDown size={14} /> }, { k: 'graficos', label: 'Gráficos', icon: <LineChart size={14} /> }, ...(esSuper ? [{ k: 'consola', label: 'Consola SSH', icon: <TerminalSquare size={14} /> }] : [])].map(t => (
                <button key={t.k} className="mo-tab" onClick={() => setTab(t.k)} style={{
                  borderBottom: `2px solid ${tab === t.k ? 'var(--accent)' : 'transparent'}`, color: tab === t.k ? 'var(--accent)' : 'var(--txt-3)',
                }}>{t.icon}{t.label}</button>
              ))}
            </div>
            {tab === 'puertos' && (
              <div style={{ position: 'relative', flex: '0 1 340px', minWidth: 200 }}>
                <Search size={14} style={{ position: 'absolute', left: 10, top: 8, color: 'var(--txt-3)' }} />
                <input value={busqueda} onChange={e => setBusqueda(e.target.value)}
                  placeholder="Buscar nombre, SN, contrato o MAC…"
                  style={{ width: '100%', padding: '6px 10px 6px 30px', background: 'var(--bg-3)', border: '1px solid var(--border-2)', borderRadius: 6, color: 'var(--txt)', fontSize: 12, fontFamily: 'var(--font-mono)', outline: 'none' }} />
              </div>
            )}
          </div>
        )}
      </Card>

      {!oltId && <Empty icon={<Router size={28} />} title="Elige una OLT" subtitle="Se leerá por SNMP en el momento" />}

      {oltId && !arbol && isFetching && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10, padding: 40, color: 'var(--txt-3)' }}>
          <Spinner /> Leyendo la OLT por SNMP…
        </div>
      )}

      {oltId && msgError && !arbol && (
        <Card accent="var(--red)">
          <div style={{ color: 'var(--red)', fontWeight: 600, fontSize: 13 }}>{msgError}</div>
          <div style={{ color: 'var(--txt-3)', fontSize: 12, marginTop: 4 }}>Las demás OLTs siguen disponibles en el selector.</div>
        </Card>
      )}

      {arbol && (
        <>
          {msgError && (
            <Card accent="var(--yellow)"><span style={{ fontSize: 12, color: 'var(--yellow)' }}>No se pudo actualizar: {msgError}. Se muestra la última lectura.</span></Card>
          )}
          {!msgError && arbol.errorLectura && (
            <Card accent="var(--yellow)"><span style={{ fontSize: 12, color: 'var(--yellow)' }}>No se pudo leer la OLT: {arbol.errorLectura.mensaje}. Se muestra lo último guardado.</span></Card>
          )}



          {tab === 'caidas' && (
            <CaidasOlt oltId={oltId} olt={arbol.olt} sede={sedeNombre} slots={slots} filtro={filtroCaidas} setFiltro={setFiltroCaidas}
              onHistorial={(i) => setOnuHistorial({ nombre: i.nombre, cliente: i.cliente, serie: i.serie, puertoId: i.puerto, onuId: i.onuId })} onIrAPuerto={irAPuerto} />
          )}
          {tab === 'consola' && esSuper && <ConsolaSsh oltId={oltId} olt={arbol.olt} onuSel={onuSel} />}
          {tab === 'graficos' && (
            <GraficosOlt oltId={oltId} puerto={abierto?.puerto} dias={diasGraf} setDias={setDiasGraf} alcance={alcanceGraf} setAlcance={setAlcanceGraf} onHora={verCaidasDeHora} />
          )}
          {tab === 'puertos' && (
            <>
            {macBuscada && <BuscarMac mac12={macBuscada} oltActual={oltId} onElegir={elegirPorMac} />}
            {resultados && !(macBuscada && resultados.length === 0) && (
              <Card style={{ padding: 12 }}>
                <div style={{ fontSize: 11, color: 'var(--txt-3)', marginBottom: 6 }}>{resultados.length} resultado(s)</div>
                <TablaOnus onus={resultados} mostrarPuerto onElegir={elegirResultado} />
              </Card>
            )}

            {!resultados && (
              <>
                {slots.length === 0 && <Empty icon={<Activity size={28} />} title="Sin datos" subtitle="La OLT no devolvió ONUs ni puertos" />}
                {slots.length > 0 && (
                  <>
                    <div className="mo-fila" style={{ justifyContent: 'space-between' }}>
                      <div className="mo-fila">
                        {FILTROS.map(f => <Chip key={f.tipo} activo={filtro.tipo === f.tipo} onClick={() => { setFiltro({ tipo: f.tipo }); if (f.tipo === 'elevada') pedirPotencias(); }}>{f.label}</Chip>)}
                        <select value={filtro.tipo === 'estado' ? filtro.estado : ''} onChange={e => setFiltro(e.target.value ? { tipo: 'estado', estado: e.target.value } : { tipo: 'todas' })}
                          className="mo-sel"
                          style={{ padding: '3px 10px', borderRadius: 14, fontSize: 12, background: filtro.tipo === 'estado' ? 'var(--accent-glow)' : 'transparent', color: filtro.tipo === 'estado' ? 'var(--accent)' : 'var(--txt-3)', border: `1px solid ${filtro.tipo === 'estado' ? 'var(--accent)' : 'var(--border-2)'}` }}>
                          <option value="">Estado ▾</option>
                          {estadosPresentes.map(s => <option key={s} value={s}>{s}</option>)}
                        </select>
                        {filtro.tipo !== 'todas' && (
                          <span style={{ fontSize: 11, color: 'var(--txt-3)', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                            {todasOnus.filter(o => pasaFiltro(o, filtro)).length} ONUs coinciden
                            <button className="mo-ico" title="Quitar filtro" onClick={() => setFiltro({ tipo: 'todas' })} style={{ width: 20, height: 20 }}><X size={12} /></button>
                          </span>
                        )}
                      </div>
                      <div className="mo-fila" style={{ gap: 2 }}>
                        <button className="mo-ico" title="Plegar todas" aria-label="Plegar todas" onClick={() => guardarPlegadas(new Set(slots.map(x => x.slot)))}><ChevronsDownUp size={15} /></button>
                        <button className="mo-ico" title="Desplegar todas" aria-label="Desplegar todas" onClick={() => guardarPlegadas(new Set())}><ChevronsUpDown size={15} /></button>
                      </div>
                    </div>
                    <VistaC slots={slots} abierto={abierto} filaSel={filaSel} abrirPuerto={abrirPuerto} filtro={filtro} plegadas={plegadas} alternarSlot={alternarSlot} leyendoPuerto={leyendoPuerto} />
                  </>
                )}
              </>
            )}
            </>
          )}
        </>
      )}
      {verSubir && (
        <button title="Subir" onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
          style={{ position: 'fixed', right: 24, bottom: 24, zIndex: 50, width: 40, height: 40, borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--accent)', color: '#fff', boxShadow: '0 2px 10px rgba(0,0,0,.4)' }}>
          <ArrowUp size={18} />
        </button>
      )}
      {verLimpieza === 'manual' && oltId && <LimpiezaOnus oltId={oltId} oltNombre={arbol?.olt?.nombre} onCerrar={() => setVerLimpieza(null)} />}
      {verLimpieza === 'propuesta' && limpiezaPend && <LimpiezaOnus propuesta={limpiezaPend} onCerrar={() => setVerLimpieza(null)} />}
      {onuMacs && <MacsOnu oltId={oltId} onu={onuMacs} onCerrar={() => setOnuMacs(null)} />}
      {onuRenombrar && <ModalRenombrar oltId={oltId} onu={onuRenombrar} onCerrar={() => setOnuRenombrar(null)} />}
      {onuHistorial && <HistorialOnu oltId={oltId} onu={onuHistorial} onCerrar={() => setOnuHistorial(null)} />}
      {arbol && verExportar && (
        <ExportarOnus open onClose={() => setVerExportar(false)} arbol={arbol} sede={sedeNombre} onus={todasOnus} slots={slots}
          filtro={filtro} puertoAbierto={abierto?.puerto} pendientes={pendientes} pedirPotencias={pedirPotencias} />
      )}
      {arbol && verPeores && <ModalPeores open onClose={() => setVerPeores(false)} onus={todasOnus} arbol={arbol} sede={sedeNombre} pendientes={pendientes} />}
    </div>
    </MacsCtx.Provider>
    </RenombrarCtx.Provider>
    </HistorialCtx.Provider>
  );
}
