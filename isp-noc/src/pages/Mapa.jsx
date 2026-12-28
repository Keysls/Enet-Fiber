import React, { useState, useMemo, useEffect, useRef } from 'react';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { MapContainer, TileLayer, CircleMarker, Marker, Popup, useMap } from 'react-leaflet';
import L from 'leaflet';
import MarkerClusterGroup from 'react-leaflet-cluster';
import { Link } from 'react-router-dom';
import { Building2 } from 'lucide-react';
import 'leaflet/dist/leaflet.css';
import { agruparPorSector } from '../utils/sectores';
import { contratosApi, puntosRedApi, sedesApi, tecnicosApi } from '../services/api';

// Mapa del NOC: solo lectura. Muestra clientes, técnicos y puntos de red (NAP/CTO)
// de todas las sedes o de la sede elegida, con un filtro rápido arriba.

const ESTADO_CFG = {
  ACTIVO:         { label: 'Activo',         color: '#3fb950' },
  EN_INSTALACION: { label: 'En instalación', color: '#e3b341' },
  CORTADO:        { label: 'Cortado',        color: '#ef4444' },
  BAJA:           { label: 'Baja',           color: '#5a7a9a' },
  SIN_ACTIVIDAD:  { label: 'Sin actividad',  color: '#768999' },
};
const PUNTO_CFG = {
  NAP: { label: 'Caja NAP', color: '#1E3A8A' },
  CTO: { label: 'CTO',      color: '#7c3aed' },
};
const ESTADO_PUNTO_CFG = {
  ACTIVA:        { label: 'Activa',        color: '#3fb950' },
  SATURADA:      { label: 'Saturada',      color: '#ef4444' },
  MANTENIMIENTO: { label: 'Mantenimiento', color: '#e3b341' },
};

// Filtro rápido: qué capas se ven
const MODOS = [
  { key: 'todo',     label: 'Todo',           corto: 'Todo'     },
  { key: 'clientes', label: 'Solo clientes',  corto: 'Clientes' },
  { key: 'tecnicos', label: 'Solo técnicos',  corto: 'Técnicos' },
  { key: 'red',      label: 'Solo red',       corto: 'Red'      },
];
const LS_MODO = 'noc_mapa_filtro';

function leerModo() {
  try {
    const m = localStorage.getItem(LS_MODO);
    return MODOS.some(x => x.key === m) ? m : 'todo';
  } catch { return 'todo'; }
}
function guardarModo(m) {
  try { localStorage.setItem(LS_MODO, m); } catch { /* sin almacenamiento */ }
}

const BREAKPOINT_MOVIL = 768;
function useEsMovil() {
  const [esMovil, setEsMovil] = useState(
    typeof window !== 'undefined' && window.innerWidth < BREAKPOINT_MOVIL
  );
  useEffect(() => {
    const onResize = () => setEsMovil(window.innerWidth < BREAKPOINT_MOVIL);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return esMovil;
}

const coordOk = (lat, lng) => Number.isFinite(Number(lat)) && Number.isFinite(Number(lng)) && lat !== null && lng !== null;

function iconoTecnico(activo, iniciales) {
  return L.divIcon({
    className: '',
    html: `<div style="
      width:30px;height:30px;
      background:${activo ? '#3fb950' : '#94a3b8'};
      border:3px solid #fff;border-radius:50%;
      display:flex;align-items:center;justify-content:center;
      box-shadow:0 2px 6px rgba(0,0,0,0.4);
      color:#fff;font-weight:800;font-size:11px;font-family:sans-serif;
    ">${iniciales}</div>`,
    iconSize: [30, 30],
    iconAnchor: [15, 15],
    popupAnchor: [0, -15],
  });
}

function iconoPunto(color) {
  return L.divIcon({
    className: '',
    html: `<div style="
      width:18px;height:18px;
      background:${color};border:2.5px solid #fff;border-radius:3px;
      box-shadow:0 1px 5px rgba(0,0,0,0.45);
    "></div>`,
    iconSize: [18, 18],
    iconAnchor: [9, 9],
    popupAnchor: [0, -9],
  });
}

function iconoCluster(cluster) {
  const count = cluster.getChildCount();
  let color = '#3fb950';
  if (count >= 10) color = '#e3b341';
  if (count >= 25) color = '#ef4444';
  const size = count >= 25 ? 44 : count >= 10 ? 38 : 32;
  return L.divIcon({
    className: '',
    html: `<div style="
      width:${size}px;height:${size}px;
      background:${color};border:3px solid #fff;border-radius:50%;
      display:flex;align-items:center;justify-content:center;
      color:#fff;font-weight:800;font-size:13px;
      box-shadow:0 2px 8px rgba(0,0,0,0.45);
    ">${count}</div>`,
    iconSize: [size, size],
  });
}

// Encuadra el mapa a los puntos visibles solo cuando cambia la "clave"
// (sede, filtro o cantidad de puntos), para no mover el mapa en cada refresco de técnicos.
function AutoCentrar({ coords, clave }) {
  const map = useMap();
  const coordsRef = useRef(coords);
  coordsRef.current = coords;
  useEffect(() => {
    const c = coordsRef.current;
    if (!c.length) return;
    const lats = c.map(x => x[0]);
    const lngs = c.map(x => x[1]);
    map.fitBounds(
      [[Math.min(...lats), Math.min(...lngs)], [Math.max(...lats), Math.max(...lngs)]],
      { padding: [50, 50], maxZoom: 16 }
    );
  }, [clave, map]);
  return null;
}

const cajaFlotante = {
  background: 'var(--bg-card)',
  border: '1px solid var(--border)',
  borderRadius: 10,
  boxShadow: '0 4px 16px rgba(13,27,42,0.15)',
};

const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;

export default function MapaPage() {
  const esMovil = useEsMovil();
  const [sedeId, setSedeId] = useState('');
  const [modo,   setModo]   = useState(leerModo);

  const elegirModo = (m) => { setModo(m); guardarModo(m); };

  const verClientes = modo === 'todo' || modo === 'clientes';
  const verTecnicos = modo === 'todo' || modo === 'tecnicos';
  const verPuntos   = modo === 'todo' || modo === 'red';

  const params = sedeId ? { sedeId } : {};

  const { data: sedes = [] } = useQuery({
    queryKey: ['noc-mapa-sedes'],
    queryFn:  () => sedesApi.listar().then(r => r.data),
    staleTime: 5 * 60_000,
  });

  const gruposSedes = useMemo(() => agruparPorSector(sedes, s => s.sector), [sedes]);

  const { data: dataClientes, isFetching: cargandoClientes } = useQuery({
    queryKey: ['noc-mapa-clientes', sedeId],
    queryFn:  () => contratosApi.mapa(params).then(r => r.data),
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  });

  const { data: dataPuntos, isFetching: cargandoPuntos } = useQuery({
    queryKey: ['noc-mapa-puntos', sedeId],
    queryFn:  () => puntosRedApi.listar(params).then(r => r.data),
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  });

  const { data: dataTecnicos } = useQuery({
    queryKey: ['noc-mapa-tecnicos', sedeId],
    queryFn:  () => tecnicosApi.ubicaciones(params).then(r => r.data),
    refetchInterval: 15_000,
    staleTime: 0,
    placeholderData: keepPreviousData,
  });

  const clientes = useMemo(
    () => (dataClientes?.puntos || []).filter(p => coordOk(p.latitud, p.longitud)),
    [dataClientes]);
  const puntos = useMemo(
    () => (dataPuntos?.puntos || []).filter(p => coordOk(p.latitud, p.longitud)),
    [dataPuntos]);
  const tecnicos = useMemo(
    () => (dataTecnicos || []).filter(t => coordOk(t.ultimaLat, t.ultimaLng)),
    [dataTecnicos]);

  const coordsCentrado = useMemo(() => {
    const c = [];
    if (verClientes) clientes.forEach(p => c.push([Number(p.latitud), Number(p.longitud)]));
    if (verPuntos)   puntos.forEach(p => c.push([Number(p.latitud), Number(p.longitud)]));
    if (verTecnicos) tecnicos.forEach(t => c.push([Number(t.ultimaLat), Number(t.ultimaLng)]));
    return c;
  }, [clientes, puntos, tecnicos, verClientes, verPuntos, verTecnicos]);

  const claveCentrado = `${sedeId}|${modo}|${clientes.length}|${puntos.length}|${tecnicos.length}`;
  const cargando = cargandoClientes || cargandoPuntos;
  const mostrarSede = !sedeId;   // con todas las sedes, el popup indica a cuál pertenece

  // Texto del contador que acompaña al filtro rápido
  let textoModo = '';
  if (modo === 'tecnicos')      textoModo = `${plural(tecnicos.length, 'técnico', 'técnicos')} en el mapa`;
  else if (modo === 'clientes') textoModo = plural(clientes.length, 'cliente', 'clientes');
  else if (modo === 'red')      textoModo = plural(puntos.length, 'punto de red', 'puntos de red');

  const resumen = cargando
    ? 'Cargando...'
    : `${clientes.length} cli. · ${puntos.length} pto. · ${tecnicos.length} téc.`;

  return (
    <div style={{ height: 'calc(100vh - 56px)', display: 'flex', flexDirection: 'column' }}>

      {/* ════════ Barra superior: sede + filtro rápido ════════ */}
      <div style={{
        display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10,
        padding: esMovil ? '10px 12px' : '12px 16px',
        background: 'var(--bg-card)', borderBottom: '1px solid var(--border)',
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flex: esMovil ? '1 1 100%' : '0 0 auto' }}>
          <Building2 size={16} color="var(--txt-3)" style={{ flexShrink: 0 }}/>
          <select value={sedeId} onChange={e => setSedeId(e.target.value)}
            aria-label="Sede"
            style={{
              minHeight: 40, padding: '0 12px', borderRadius: 8, fontSize: 13, fontWeight: 600,
              background: 'var(--bg-3)', border: '1px solid var(--border-2)', color: 'var(--txt)',
              flex: esMovil ? 1 : '0 0 auto', minWidth: 0, maxWidth: '100%', cursor: 'pointer',
            }}>
            <option value="">Todas las sedes</option>
            {gruposSedes.map(g => (
              <optgroup key={g.sector.id ?? 'none'} label={g.sector.nombre}>
                {g.items.map(s => <option key={s.id} value={s.id}>{s.nombre}</option>)}
              </optgroup>
            ))}
          </select>
        </div>

        <div role="group" aria-label="Filtro rápido del mapa"
          style={{
            display: 'flex', borderRadius: 10, overflow: 'hidden',
            border: '1px solid var(--border-2)', background: 'var(--bg-3)',
            flex: esMovil ? '1 1 100%' : '0 0 auto',
          }}>
          {MODOS.map((m, i) => {
            const activo = modo === m.key;
            return (
              <button key={m.key} type="button" onClick={() => elegirModo(m.key)}
                aria-pressed={activo}
                style={{
                  flex: esMovil ? 1 : '0 0 auto', minHeight: 40, minWidth: 44,
                  padding: esMovil ? '0 6px' : '0 16px',
                  border: 'none', borderLeft: i ? '1px solid var(--border-2)' : 'none',
                  cursor: 'pointer', fontSize: 12, fontWeight: 700, whiteSpace: 'nowrap',
                  background: activo ? 'var(--accent)' : 'transparent',
                  color: activo ? '#fff' : 'var(--txt-2)',
                }}>
                {esMovil ? m.corto : m.label}
              </button>
            );
          })}
        </div>

        {textoModo && (
          <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--txt-2)' }}>{textoModo}</span>
        )}
      </div>

      {/* ════════ Mapa ════════ */}
      <div style={{ position: 'relative', flex: 1, minHeight: 0 }}>
        <MapContainer center={[-8.0859, -78.9610]} zoom={6} preferCanvas style={{ height: '100%', width: '100%' }}>
          <TileLayer attribution='&copy; OpenStreetMap' url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"/>
          <AutoCentrar coords={coordsCentrado} clave={claveCentrado}/>

          {verClientes && (
            <MarkerClusterGroup
              iconCreateFunction={iconoCluster}
              showCoverageOnHover={false}
              maxClusterRadius={50}
              spiderfyOnMaxZoom={true}
              chunkedLoading
            >
              {clientes.map(p => {
                const cfg = ESTADO_CFG[p.estado] || ESTADO_CFG.SIN_ACTIVIDAD;
                return (
                  <CircleMarker key={`c-${p.sede?.id || ''}-${p.numero}`} center={[Number(p.latitud), Number(p.longitud)]} radius={8}
                    pathOptions={{ color: '#fff', weight: 2, fillColor: cfg.color, fillOpacity: 0.9 }}>
                    <Popup>
                      <div style={{ minWidth: 180 }}>
                        <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 4 }}>{p.abonado}</div>
                        {mostrarSede && p.sede && (
                          <div style={{ fontSize: 11, color: '#3B9FD4', fontWeight: 700, marginBottom: 2 }}>Sede: {p.sede.nombre}</div>
                        )}
                        <div style={{ fontSize: 11, color: '#666', marginBottom: 2 }}>Contrato: <strong>{p.numero}</strong></div>
                        <div style={{ fontSize: 11, color: '#666', marginBottom: 2 }}>{p.direccion}</div>
                        {p.sector && <div style={{ fontSize: 11, color: '#666', marginBottom: 2 }}>Sector: {p.sector}</div>}
                        {p.servicio && <div style={{ fontSize: 11, color: '#666', marginBottom: 6 }}>Servicio: <strong>{p.servicio}</strong></div>}
                        <div style={{ display: 'inline-block', padding: '2px 8px', borderRadius: 4, fontSize: 10, fontWeight: 600, background: cfg.color + '22', color: cfg.color, marginBottom: 8 }}>
                          {cfg.label}
                        </div>
                        <div>
                          <Link to={`/clientes/${p.numero}`} state={{ sedeId: p.sede?.id }}
                            style={{ fontSize: 11, color: '#3b9fd4', fontWeight: 700 }}>Ver detalle →</Link>
                        </div>
                      </div>
                    </Popup>
                  </CircleMarker>
                );
              })}
            </MarkerClusterGroup>
          )}

          {verPuntos && puntos.map(pt => {
            const tipoCfg   = PUNTO_CFG[pt.tipo] || { label: pt.tipo, color: '#666' };
            const estadoCfg = ESTADO_PUNTO_CFG[pt.estado] || { label: pt.estado, color: '#666' };
            return (
              <Marker key={`p-${pt.id}`} position={[Number(pt.latitud), Number(pt.longitud)]} icon={iconoPunto(tipoCfg.color)}>
                <Popup>
                  <div style={{ minWidth: 190 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                      <span style={{ width: 10, height: 10, borderRadius: 2, background: tipoCfg.color, display: 'inline-block' }}/>
                      <span style={{ fontWeight: 700, fontSize: 13 }}>{pt.codigo}</span>
                    </div>
                    {mostrarSede && pt.sede && (
                      <div style={{ fontSize: 11, color: '#3B9FD4', fontWeight: 700, marginBottom: 2 }}>Sede: {pt.sede.nombre}</div>
                    )}
                    <div style={{ fontSize: 11, color: '#666', marginBottom: 2 }}>Tipo: <strong>{tipoCfg.label}</strong></div>
                    {pt.capacidad != null && (
                      <div style={{ fontSize: 11, color: '#666', marginBottom: 2 }}>Puertos: <strong>{pt.ocupados}/{pt.capacidad}</strong></div>
                    )}
                    {pt.direccion && <div style={{ fontSize: 11, color: '#666', marginBottom: 2 }}>{pt.direccion}</div>}
                    {pt.notas && <div style={{ fontSize: 11, color: '#888', marginBottom: 6, fontStyle: 'italic' }}>{pt.notas}</div>}
                    <div style={{ display: 'inline-block', padding: '2px 8px', borderRadius: 4, fontSize: 10, fontWeight: 600, background: estadoCfg.color + '22', color: estadoCfg.color }}>
                      {estadoCfg.label}
                    </div>
                  </div>
                </Popup>
              </Marker>
            );
          })}

          {verTecnicos && tecnicos.map(t => {
            const ts = t.ultimaUbicacionAt ? new Date(t.ultimaUbicacionAt).getTime() : NaN;
            const minutos = Number.isFinite(ts) ? (Date.now() - ts) / 60000 : null;
            const activo = minutos !== null && minutos < 5;
            const nombre = t.usuario?.nombre || '';
            const apellido = t.usuario?.apellido || '';
            const iniciales = `${nombre[0] || ''}${apellido[0] || ''}`.toUpperCase() || 'T';
            return (
              <Marker key={`t-${t.id}`} position={[Number(t.ultimaLat), Number(t.ultimaLng)]} icon={iconoTecnico(activo, iniciales)}>
                <Popup>
                  <div style={{ minWidth: 170 }}>
                    <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 4 }}>
                      {nombre} {apellido}
                    </div>
                    {t.sedeBase && (
                      <div style={{ fontSize: 11, color: '#3B9FD4', fontWeight: 600, marginBottom: 4 }}>
                        {t.visitante ? 'De ' : 'Sede: '}{t.sedeBase.nombre}
                      </div>
                    )}
                    <div style={{ fontSize: 11, color: activo ? '#3fb950' : '#94a3b8', fontWeight: 600, marginBottom: 4 }}>
                      {activo ? '● En línea' : '○ Sin señal reciente'}
                    </div>
                    <div style={{ fontSize: 11, color: '#666' }}>
                      Últ. actualización: {minutos === null ? 'sin datos' : `${Math.round(minutos)} min`}
                    </div>
                    {t.usuario?.telefono && (
                      <div style={{ marginTop: 6 }}>
                        <a href={`tel:${t.usuario.telefono}`} style={{ fontSize: 11, color: '#3b9fd4', fontWeight: 700 }}>
                          Llamar
                        </a>
                      </div>
                    )}
                  </div>
                </Popup>
              </Marker>
            );
          })}
        </MapContainer>

        {/* Leyenda (abajo-izquierda) */}
        <div style={{
          position: 'absolute', bottom: 12, left: 12, zIndex: 500, ...cajaFlotante,
          padding: '8px 12px', display: 'flex', flexWrap: 'wrap', gap: '4px 12px',
          maxWidth: 'calc(100% - 24px)', fontSize: 11, color: 'var(--txt-3)',
        }}>
          {verClientes && Object.entries(ESTADO_CFG).slice(0, 3).map(([k, v]) => (
            <span key={k} style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
              <span style={{ width: 10, height: 10, borderRadius: '50%', background: v.color, border: '2px solid #fff' }}/> {v.label}
            </span>
          ))}
          {verPuntos && Object.entries(PUNTO_CFG).map(([k, v]) => (
            <span key={k} style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
              <span style={{ width: 10, height: 10, borderRadius: 3, background: v.color, border: '2px solid #fff' }}/> {v.label}
            </span>
          ))}
          {verTecnicos && (
            <>
              <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                <span style={{ width: 10, height: 10, borderRadius: '50%', background: '#3fb950', border: '2px solid #fff' }}/> Técnico en línea
              </span>
              <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                <span style={{ width: 10, height: 10, borderRadius: '50%', background: '#94a3b8', border: '2px solid #fff' }}/> Sin señal
              </span>
            </>
          )}
        </div>

        {/* Contador (arriba-derecha, para no chocar con la leyenda en celular) */}
        <div style={{
          position: 'absolute', top: 12, right: 12, zIndex: 500, ...cajaFlotante,
          padding: '7px 12px', fontSize: 11, color: 'var(--txt-3)',
        }}>
          {resumen}
        </div>
      </div>
    </div>
  );
}
