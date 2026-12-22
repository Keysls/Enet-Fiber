import React, { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { Siren, Boxes, Cable, Cpu, ZapOff, ServerOff, ChevronDown, ChevronRight, Check, Eye, MapPin, Settings } from 'lucide-react';
import { oltApi, monitoreoApi } from '../services/api';
import { useAuthStore } from '../store/auth.store';
import { Card, Btn, Select, Input, Modal, Spinner, Empty } from '../components/ui';
import { colorEstado } from '../components/monitoreo/HistorialOnu';
import { useResumenAlertasOlt } from '../hooks/useResumenAlertasOlt';
import { fechaHoraPeru, haceCuanto, duracion, TIPOS_ALERTA } from '../utils/monitoreo';

const ICONOS = { CAJA: Boxes, PUERTO: Cable, TARJETA: Cpu, CORTE_LUZ: ZapOff, OLT_SIN_RESPUESTA: ServerOff };
const PAGE_SIZE = 20;
const TIPO_SNMP = 'OLT_SIN_RESPUESTA';
const TIPOS_EQUIPOS = Object.entries(TIPOS_ALERTA).filter(([k]) => k !== TIPO_SNMP);

function SeccionWhatsApp({ open }) {
  const [grupos, setGrupos] = useState(null);
  const { data: est } = useQuery({ queryKey: ['monitoreo-whatsapp'], enabled: open, queryFn: () => monitoreoApi.whatsappEstado().then(r => r.data) });
  const probar = useMutation({
    mutationFn: () => monitoreoApi.whatsappProbar().then(r => r.data),
    onSuccess: (d) => {
      const bien = d.resultados.filter(x => x.ok).length;
      const mal = d.resultados.filter(x => !x.ok);
      if (!mal.length) toast.success(`Prueba enviada a ${bien} destino(s)`);
      else toast.error(`${bien} enviados; fallaron: ${mal.map(x => `${x.destino} (${x.error})`).join(', ')}`);
    },
    onError: (e) => toast.error(e.response?.data?.error || 'No se pudo enviar la prueba'),
  });
  const ver = useMutation({
    mutationFn: () => monitoreoApi.whatsappGrupos().then(r => r.data),
    onSuccess: setGrupos,
    onError: (e) => toast.error(e.response?.data?.error || 'No se pudieron cargar los grupos'),
  });
  const copiar = (id) => { navigator.clipboard?.writeText(id).then(() => toast.success('ID copiado')).catch(() => {}); };
  return (
    <div style={{ borderTop: '1px solid var(--border)', paddingTop: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--txt)' }}>
        Alertas por WhatsApp{' '}
        <span style={{ fontSize: 11, fontWeight: 700, color: est?.configurado ? 'var(--green)' : 'var(--txt-3)' }}>
          {est ? (est.configurado ? `· configurado (${est.destinos} destino${est.destinos === 1 ? '' : 's'})` : '· no configurado en el servidor') : ''}
        </span>
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <Btn size="sm" variant="ghost" onClick={() => probar.mutate()} loading={probar.isPending} disabled={!est?.configurado}>Enviar prueba</Btn>
        <Btn size="sm" variant="ghost" onClick={() => ver.mutate()} loading={ver.isPending} disabled={!est?.urlConfigurada || !est?.keyConfigurada || !est?.instanciaConfigurada}>Ver grupos</Btn>
      </div>
      {grupos && (
        <div style={{ maxHeight: 180, overflowY: 'auto', border: '1px solid var(--border)', borderRadius: 6 }}>
          {!grupos.length && <div style={{ padding: 8, fontSize: 12, color: 'var(--txt-3)' }}>La instancia no tiene grupos.</div>}
          {grupos.map(g => (
            <div key={g.id} onClick={() => copiar(g.id)} title="Clic para copiar el ID" style={{ padding: '5px 10px', fontSize: 12, borderBottom: '1px solid var(--border)', cursor: 'pointer' }}>
              <div style={{ fontWeight: 600, color: 'var(--txt)' }}>{g.subject || 'Sin nombre'}</div>
              <div style={{ fontFamily: 'var(--font-mono)', color: 'var(--txt-3)', userSelect: 'all' }}>{g.id}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function ModalConfig({ open, onClose }) {
  const qc = useQueryClient();
  const [f, setF] = useState(null);
  const [error, setError] = useState('');
  const { data } = useQuery({ queryKey: ['monitoreo-config'], enabled: open, queryFn: () => monitoreoApi.config().then(r => r.data) });
  useEffect(() => { if (data && open) { setF(data); setError(''); } }, [data, open]);
  const guardar = useMutation({
    mutationFn: () => monitoreoApi.guardarConfig({
      activo: !!f.activo, trapsActivos: !!f.trapsActivos,
      intervaloMin: Number(f.intervaloMin), umbralCaja: Number(f.umbralCaja), umbralLuz: Number(f.umbralLuz),
      retencionEventosDias: Number(f.retencionEventosDias), retencionResumenDias: Number(f.retencionResumenDias),
      limpiezaActiva: !!f.limpiezaActiva, limpiezaCadaDias: Number(f.limpiezaCadaDias),
      limpiezaHorasMin: Number(f.limpiezaHorasMin), limpiezaMax: Number(f.limpiezaMax),
    }),
    onSuccess: () => { toast.success('Configuración guardada'); qc.invalidateQueries({ queryKey: ['monitoreo-config'] }); onClose(); },
    onError: (e) => setError(e.response?.data?.error || 'No se pudo guardar la configuración'),
  });
  const num = (k, label, helper) => <Input label={label} helper={helper} type="number" min="1" value={f[k] ?? ''} onChange={e => setF({ ...f, [k]: e.target.value })} />;
  const check = (k, label) => (
    <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: 'var(--txt)', cursor: 'pointer' }}>
      <input type="checkbox" checked={!!f[k]} onChange={e => setF({ ...f, [k]: e.target.checked })} /> {label}
    </label>
  );
  return (
    <Modal open={open} onClose={onClose} title="Configuración del monitoreo" width={460}>
      {!f ? <Spinner /> : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {check('activo', 'Monitoreo activo (lectura periódica de las OLTs)')}
          {check('trapsActivos', 'Recibir traps de las OLTs')}
          {num('intervaloMin', 'Intervalo de lectura (min)', 'Cada cuántos minutos se lee cada OLT')}
          {num('umbralCaja', 'Umbral de caja caída (clientes)', 'Clientes en LOS en un mismo puerto para alertar caja/splitter')}
          {num('umbralLuz', 'Umbral de corte de luz (clientes)', 'Clientes en Dying gasp para alertar corte de luz')}
          {num('retencionEventosDias', 'Retención de eventos (días)')}
          {num('retencionResumenDias', 'Retención de resúmenes (días)')}
          <div style={{ borderTop: '1px solid var(--border)', paddingTop: 12, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--txt)' }}>Aviso automático de limpieza</div>
            <div style={{ fontSize: 11, color: 'var(--txt-3)' }}>
              Cada cierto tiempo (entre 3:00 y 5:00, hora de Lima) se avisa de las ONUs caídas por muchas horas. No se borra nada hasta que un administrador lo autorice en Monitoreo OLT.
            </div>
            {check('limpiezaActiva', 'Activar el aviso automático')}
            <Select label="Avisar cada" value={f.limpiezaCadaDias ?? 7} onChange={e => setF({ ...f, limpiezaCadaDias: Number(e.target.value) })}>
              {[...new Set([3, 5, 7, 10, 14, Number(f.limpiezaCadaDias) || 7])].sort((a, b) => a - b).map(d => <option key={d} value={d}>{d} días</option>)}
            </Select>
            {num('limpiezaHorasMin', 'Horas mínimas caída', 'Solo cuentan las ONUs con más de estas horas en rojo (42 por defecto)')}
            {num('limpiezaMax', 'Máximo por aviso (ONUs)', 'Tope de ONUs que entran en cada aviso')}
            <div style={{ fontSize: 11, color: 'var(--txt-3)' }}>Última revisión: {f.limpiezaUltima ? fechaHoraPeru(f.limpiezaUltima) : 'nunca'}</div>
          </div>
          <SeccionWhatsApp open={open} />
          {error && <div style={{ fontSize: 12, color: 'var(--red)', background: 'var(--red-bg)', padding: '8px 12px', borderRadius: 6 }}>{error}</div>}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Btn variant="ghost" onClick={onClose}>Cancelar</Btn>
            <Btn onClick={() => { setError(''); guardar.mutate(); }} loading={guardar.isPending}>Guardar</Btn>
          </div>
        </div>
      )}
    </Modal>
  );
}

function FilaAlerta({ a, abierta, onAlternar, onVer, onResolver, onVista, ocupada }) {
  const Icono = ICONOS[a.tipo] || Siren;
  const tipo = TIPOS_ALERTA[a.tipo] || { label: a.tipo, color: 'var(--red)' };
  const dur = a.resueltaEn ? duracion(new Date(a.resueltaEn) - new Date(a.creadaEn)) : null;
  const onus = a.detalle?.onus || [];
  return (
    <div data-alerta={a.id} style={{ borderBottom: '1px solid var(--border)' }}>
      <div onClick={onAlternar} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 4px', cursor: 'pointer', flexWrap: 'wrap' }}>
        {abierta ? <ChevronDown size={14} color="var(--txt-3)" /> : <ChevronRight size={14} color="var(--txt-3)" />}
        <div style={{ width: 32, height: 32, borderRadius: 8, display: 'flex', alignItems: 'center', justifyContent: 'center', background: a.activa ? 'var(--red-bg)' : 'var(--bg-2)', flexShrink: 0 }}>
          <Icono size={16} color={a.activa ? tipo.color : 'var(--txt-3)'} />
        </div>
        <div style={{ flex: '1 1 280px', minWidth: 0 }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--txt)' }}>{a.mensaje}</div>
          <div style={{ fontSize: 11, color: 'var(--txt-3)', marginTop: 2 }}>
            {tipo.label} · {a.oltNombre}{a.sedeNombre ? ` (${a.sedeNombre})` : ''}{a.puerto ? ` · puerto ${a.puerto}` : ''}{a.cantidad ? ` · ${a.cantidad} ${a.cantidad === 1 ? 'cliente' : 'clientes'}` : ''}
          </div>
        </div>
        <div style={{ textAlign: 'right', fontSize: 11, color: 'var(--txt-3)', fontFamily: 'var(--font-mono)' }}>
          <div title={fechaHoraPeru(a.creadaEn)}>{haceCuanto(a.creadaEn)}</div>
          <div>{fechaHoraPeru(a.creadaEn)}</div>
        </div>
        <span style={{ fontSize: 11, fontWeight: 700, padding: '2px 10px', borderRadius: 10, whiteSpace: 'nowrap',
          color: a.activa ? 'var(--red)' : 'var(--green)', background: a.activa ? 'var(--red-bg)' : 'var(--green-bg)' }}>
          {a.activa ? 'Activa' : `Resuelta · duró ${dur}`}
        </span>
        <span style={{ fontSize: 11, color: 'var(--txt-3)', minWidth: 90 }}>{a.vistaPor ? `Vista por ${a.vistaPor}` : 'Sin ver'}</span>
      </div>
      {abierta && (
        <div style={{ padding: '4px 4px 14px 50px', display: 'flex', flexDirection: 'column', gap: 10 }}>
          {a.resueltaEn && <div style={{ fontSize: 11, color: 'var(--txt-3)' }}>Resuelta el {fechaHoraPeru(a.resueltaEn)}</div>}
          {a.detalle?.causa && <div style={{ fontSize: 12, color: 'var(--txt-3)' }}>Causa: {String(a.detalle.causa)}</div>}
          {onus.length > 0 ? (
            <div>
              <div style={{ fontSize: 11, color: 'var(--txt-3)', marginBottom: 4, fontFamily: 'var(--font-mono)', textTransform: 'uppercase' }}>Clientes afectados ({onus.length})</div>
              <div style={{ maxHeight: 220, overflowY: 'auto', border: '1px solid var(--border)', borderRadius: 6 }}>
                {onus.map((o, i) => (
                  <div key={`${o.puerto}-${o.onuId}-${i}`} style={{ display: 'flex', gap: 10, padding: '5px 10px', fontSize: 12, borderBottom: '1px solid var(--border)', alignItems: 'center' }}>
                    <span style={{ flex: 1, minWidth: 0, color: 'var(--txt)', fontWeight: 600 }}>{o.nombre || 'Sin nombre'}</span>
                    <span style={{ fontFamily: 'var(--font-mono)', color: 'var(--txt-3)' }}>{o.serie || '—'}</span>
                    <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 700, color: colorEstado(o.estado) }}>{o.estado}</span>
                  </div>
                ))}
              </div>
            </div>
          ) : <div style={{ fontSize: 12, color: 'var(--txt-3)' }}>Esta alerta no tiene clientes detallados.</div>}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {!a.vistaPor && <Btn size="sm" variant="ghost" icon={<Eye size={12} />} onClick={() => onVista(a)} disabled={ocupada}>Marcar vista</Btn>}
            {a.activa && <Btn size="sm" variant="yellow" icon={<Check size={12} />} onClick={() => onResolver(a)} disabled={ocupada}>Resolver</Btn>}
            <Btn size="sm" variant="blue" icon={<MapPin size={12} />} onClick={() => onVer(a)}>Ver puerto</Btn>
          </div>
        </div>
      )}
    </div>
  );
}

export default function AlertasOlt() {
  const usuario = useAuthStore(s => s.usuario);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [params] = useSearchParams();
  const [pestana, setPestana] = useState('equipos'); // 'equipos' | 'snmp'
  const [estado, setEstado] = useState('activas');
  const [oltId, setOltId] = useState('');
  const [tipo, setTipo] = useState('');
  const [desde, setDesde] = useState('');
  const [hasta, setHasta] = useState('');
  const [page, setPage] = useState(1);
  const [abierta, setAbierta] = useState(params.get('alerta'));
  const [config, setConfig] = useState(false);

  const { data: resumen } = useResumenAlertasOlt();
  const esSnmp = pestana === 'snmp';
  const { data: olts = [] } = useQuery({ queryKey: ['snmp-olts'], queryFn: () => oltApi.snmpOlts().then(r => r.data) });
  const { data, isLoading, isFetching, error } = useQuery({
    queryKey: ['monitoreo-alertas', pestana, estado, oltId, tipo, desde, hasta, page],
    refetchInterval: 60000,
    placeholderData: (prev) => prev,
    queryFn: () => monitoreoApi.alertas({
      estado, page, pageSize: PAGE_SIZE,
      ...(oltId && { oltId }), ...(esSnmp ? { tipo: TIPO_SNMP } : tipo && { tipo }), ...(desde && { desde }), ...(hasta && { hasta }),
    }).then(r => r.data),
  });

  const refrescar = () => {
    qc.invalidateQueries({ queryKey: ['monitoreo-alertas'] });
    qc.invalidateQueries({ queryKey: ['monitoreo-resumen'] });
    qc.invalidateQueries({ queryKey: ['monitoreo-alertas-olt'] });
  };
  const vista = useMutation({
    mutationFn: (a) => monitoreoApi.marcarVista(a.id),
    onSuccess: () => { toast.success('Alerta marcada como vista'); refrescar(); },
    onError: (e) => toast.error(e.response?.data?.error || 'No se pudo marcar como vista'),
  });
  const resolver = useMutation({
    mutationFn: (a) => monitoreoApi.resolver(a.id),
    onSuccess: () => { toast.success('Alerta resuelta'); refrescar(); },
    onError: (e) => toast.error(e.response?.data?.error || 'No se pudo resolver la alerta'),
  });

  const verPuerto = (a) => {
    const q = new URLSearchParams({ olt: a.oltId });
    if (a.puerto) q.set('puerto', a.puerto);
    navigate(`/monitoreo-olt?${q.toString()}`);
  };
  const cambiarPestana = (p) => { setPestana(p); setTipo(''); setPage(1); setAbierta(null); };
  const cambiar = (set) => (e) => { set(e.target.value); setPage(1); };
  const items = data?.items || [];
  const paginas = Math.max(1, Math.ceil((data?.total || 0) / PAGE_SIZE));
  const campoFecha = { padding: '8px 12px', background: 'var(--bg-3)', border: '1px solid var(--border-2)', borderRadius: 6, color: 'var(--txt)', fontSize: 13, fontFamily: 'var(--font-mono)' };
  const lbl = { fontSize: 11, color: 'var(--txt-3)', fontFamily: 'var(--font-mono)', letterSpacing: '0.06em', textTransform: 'uppercase' };

  return (
    <div style={{ padding: 24, display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <Siren size={20} color="var(--accent)" />
        <h1 style={{ fontSize: 18, fontWeight: 700, color: 'var(--txt)' }}>Alertas OLT</h1>
        <span style={{ fontSize: 11, color: 'var(--txt-3)' }}>Caídas detectadas por el monitoreo · hora de Perú</span>
        {usuario?.rol === 'SUPERADMIN' && (
          <span style={{ marginLeft: 'auto' }}><Btn variant="ghost" icon={<Settings size={13} />} onClick={() => setConfig(true)}>Configuración</Btn></span>
        )}
      </div>

      <div style={{ display: 'flex', gap: 6, borderBottom: '1px solid var(--border)' }}>
        {[
          { id: 'equipos', label: 'Caídas y equipos', n: resumen?.activas },
          { id: 'snmp', label: 'Conexión SNMP', n: resumen?.sinRespuesta },
        ].map(t => (
          <button key={t.id} onClick={() => cambiarPestana(t.id)} style={{
            padding: '8px 14px', fontSize: 13, fontWeight: 600, cursor: 'pointer', background: 'transparent', border: 'none',
            color: pestana === t.id ? 'var(--accent)' : 'var(--txt-3)',
            borderBottom: pestana === t.id ? '2px solid var(--accent)' : '2px solid transparent', marginBottom: -1,
          }}>
            {t.label}
            <span style={{ marginLeft: 8, fontSize: 11, padding: '1px 8px', borderRadius: 10,
              color: t.n ? 'var(--red)' : 'var(--txt-3)', background: t.n ? 'var(--red-bg)' : 'var(--bg-2)' }}>{t.n || 0}</span>
          </button>
        ))}
      </div>
      {esSnmp && <div style={{ fontSize: 12, color: 'var(--txt-3)' }}>OLTs que no respondieron por SNMP. No generan notificación ni cuentan en el contador del menú.</div>}

      <Card>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <div style={{ minWidth: 130 }}>
            <Select label="Estado" value={estado} onChange={cambiar(setEstado)}>
              <option value="activas">Activas</option><option value="todas">Todas</option>
            </Select>
          </div>
          <div style={{ minWidth: 200 }}>
            <Select label="OLT" value={oltId} onChange={cambiar(setOltId)}>
              <option value="">Todas las OLTs</option>
              {olts.map(o => <option key={o.id} value={o.id}>{o.nombre}</option>)}
            </Select>
          </div>
          {!esSnmp && (
            <div style={{ minWidth: 170 }}>
              <Select label="Tipo" value={tipo} onChange={cambiar(setTipo)}>
                <option value="">Todos los tipos</option>
                {TIPOS_EQUIPOS.map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
              </Select>
            </div>
          )}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
            <label style={lbl}>Desde</label><input type="date" value={desde} onChange={cambiar(setDesde)} style={campoFecha} />
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
            <label style={lbl}>Hasta</label><input type="date" value={hasta} onChange={cambiar(setHasta)} style={campoFecha} />
          </div>
          {(oltId || tipo || desde || hasta) && (
            <Btn variant="ghost" onClick={() => { setOltId(''); setTipo(''); setDesde(''); setHasta(''); setPage(1); }}>Limpiar</Btn>
          )}
          {isFetching && <Spinner size={14} />}
        </div>
      </Card>

      <Card>
        {isLoading && <div style={{ display: 'flex', justifyContent: 'center', padding: 30 }}><Spinner /></div>}
        {error && <div style={{ color: 'var(--red)', fontSize: 13 }}>{error.response?.data?.error || 'No se pudieron cargar las alertas'}</div>}
        {data && !items.length && (
          <Empty icon={<Siren size={28} />} title={estado === 'activas' ? 'Sin alertas activas' : 'Sin alertas'} subtitle="Todo en orden con los filtros actuales" />
        )}
        {items.map(a => (
          <FilaAlerta key={a.id} a={a} abierta={abierta === a.id}
            onAlternar={() => setAbierta(abierta === a.id ? null : a.id)}
            onVer={verPuerto} onVista={(x) => vista.mutate(x)} onResolver={(x) => resolver.mutate(x)}
            ocupada={vista.isPending || resolver.isPending} />
        ))}
        {data && data.total > PAGE_SIZE && (
          <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 12, paddingTop: 14, fontSize: 12, color: 'var(--txt-3)' }}>
            <Btn size="sm" variant="ghost" disabled={page <= 1} onClick={() => setPage(p => p - 1)}>Anterior</Btn>
            Página {page} de {paginas} · {data.total} alertas
            <Btn size="sm" variant="ghost" disabled={page >= paginas} onClick={() => setPage(p => p + 1)}>Siguiente</Btn>
          </div>
        )}
      </Card>

      {usuario?.rol === 'SUPERADMIN' && <ModalConfig open={config} onClose={() => setConfig(false)} />}
    </div>
  );
}
