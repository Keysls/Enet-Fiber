import React, { useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { Play, Copy, Eraser, ChevronDown, ChevronRight, TerminalSquare } from 'lucide-react';
import { monitoreoApi } from '../../services/api';
import { Card, Btn, Modal } from '../ui';

const MODELOS_C600 = ['C600', 'C610', 'C620'];
const MAX_HISTORIAL = 20;

// El borrador y el historial viven solo en memoria del navegador (se conservan al cambiar de pestaña)
let borradorGlobal = '';
let historialGlobal = [];

const hora = (d) => d.toLocaleTimeString('es-PE', { hour: 'numeric', minute: '2-digit', second: '2-digit' });

const estiloMono = { fontFamily: 'var(--font-mono)', fontSize: 12 };

// Comandos rápidos según el modelo y la ONU marcada (sin ONU: con marcadores S, P e ID)
const comandosRapidos = (modelo, onuSel) => {
  const c600 = MODELOS_C600.includes(String(modelo || '').toUpperCase());
  let slot = 'S', pon = 'P', id = 'ID';
  if (onuSel?.puertoId) { const [, s, p] = onuSel.puertoId.split('/'); slot = s; pon = p; id = onuSel.onuId; }
  const puertoOlt = c600 ? `gpon_olt-1/${slot}/${pon}` : `gpon-olt_1/${slot}/${pon}`;
  const puertoOnu = c600 ? `gpon_onu-1/${slot}/${pon}:${id}` : `gpon-onu_1/${slot}/${pon}:${id}`;
  return [
    { label: 'Estado del PON', cmd: `show gpon onu state ${puertoOlt}` },
    { label: 'Detalle de la ONU', cmd: `show gpon onu detail-info ${puertoOnu}` },
    { label: 'Atenuación', cmd: `show pon power attenuation ${puertoOnu}` },
    { label: 'Configuración de la ONU', cmd: `show running-config interface ${puertoOnu}` },
    { label: 'MACs de la ONU', cmd: `show mac gpon onu ${puertoOnu}` },
  ];
};

function ItemHistorial({ h }) {
  const [abierto, setAbierto] = useState(false);
  return (
    <div style={{ borderBottom: '1px solid var(--border)', padding: '6px 0' }}>
      <button onClick={() => setAbierto(a => !a)} style={{ display: 'flex', alignItems: 'center', gap: 6, width: '100%', textAlign: 'left', background: 'transparent', color: 'var(--txt-2)', cursor: 'pointer', fontSize: 12 }}>
        {abierto ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        <span style={{ ...estiloMono, color: 'var(--txt-3)' }}>{h.hora}</span>
        <span style={{ fontWeight: 600, color: 'var(--txt)' }}>{h.olt}</span>
        <span style={{ ...estiloMono, color: 'var(--txt-3)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }}>{h.comandos.split('\n')[0]}{h.comandos.includes('\n') ? ' …' : ''}</span>
        {h.error && <span style={{ color: 'var(--red)', fontSize: 11 }}>error</span>}
      </button>
      {abierto && (
        <div style={{ marginTop: 6 }}>
          <pre style={{ ...estiloMono, margin: 0, padding: 8, background: 'var(--bg-3)', borderRadius: 6, color: 'var(--txt-2)', whiteSpace: 'pre-wrap' }}>{h.comandos}</pre>
          <pre style={{ ...estiloMono, margin: '6px 0 0', padding: 8, background: '#0b0f14', borderRadius: 6, color: h.error ? 'var(--red)' : '#c9d1d9', whiteSpace: 'pre-wrap', maxHeight: 240, overflow: 'auto' }}>{h.error || h.salida || '(sin salida)'}</pre>
        </div>
      )}
    </div>
  );
}

export default function ConsolaSsh({ oltId, olt, onuSel }) {
  const [texto, setTexto] = useState(borradorGlobal);
  const [salida, setSalida] = useState('');
  const [error, setError] = useState('');
  const [corriendo, setCorriendo] = useState(false);
  const [duracion, setDuracion] = useState(null);
  const [peligrosos, setPeligrosos] = useState(null); // líneas a confirmar
  const [historial, setHistorial] = useState(historialGlobal);
  const areaRef = useRef(null);

  const cambiarTexto = (t) => { borradorGlobal = t; setTexto(t); };
  const insertar = (cmd) => {
    const base = texto.trimEnd();
    cambiarTexto(base ? `${base}\n${cmd}` : cmd);
    areaRef.current?.focus();
  };

  const ejecutar = async (confirmado = false) => {
    if (corriendo || !texto.trim()) return;
    setCorriendo(true); setError(''); setPeligrosos(null);
    const t0 = Date.now();
    const registrar = (extra) => {
      historialGlobal = [{ hora: hora(new Date()), olt: olt?.nombre || oltId, comandos: texto.trim(), ...extra }, ...historialGlobal].slice(0, MAX_HISTORIAL);
      setHistorial(historialGlobal);
    };
    try {
      const r = await monitoreoApi.consola(oltId, texto, confirmado);
      setSalida(r.data.salida || '(sin salida)');
      setDuracion(r.data.duracionMs ?? Date.now() - t0);
      registrar({ salida: r.data.salida });
    } catch (e) {
      const d = e.response?.data;
      if (e.response?.status === 409 && d?.codigo === 'confirmar') {
        setPeligrosos(d.peligrosos || []);
      } else {
        const msg = d?.error || 'No se pudo ejecutar la consulta';
        setError(msg); setDuracion(null);
        registrar({ error: msg });
      }
    } finally { setCorriendo(false); }
  };

  const copiar = () => {
    navigator.clipboard?.writeText(salida).then(() => toast.success('Salida copiada'), () => toast.error('No se pudo copiar'));
  };
  const rapidos = comandosRapidos(olt?.modelo, onuSel);

  return (
    <Card style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ fontSize: 12, color: 'var(--yellow)', background: 'var(--yellow-bg)', borderRadius: 6, padding: '8px 10px' }}>
        Cada envío abre una sesión nueva: escribe todo el bloque (p. ej. configure terminal … exit) en un solo envío. Todo queda registrado.
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
        <span style={{ fontSize: 11, color: 'var(--txt-3)' }}>{onuSel ? `ONU marcada ${onuSel.puertoId}:${onuSel.onuId}` : 'Sin ONU marcada (se insertan marcadores S, P, ID)'}:</span>
        {rapidos.map(r => (
          <button key={r.label} title={r.cmd} onClick={() => insertar(r.cmd)} disabled={corriendo}
            style={{ padding: '3px 10px', borderRadius: 14, fontSize: 11, cursor: 'pointer', background: 'transparent', color: 'var(--txt-2)', border: '1px solid var(--border-2)' }}>
            {r.label}
          </button>
        ))}
      </div>

      <textarea ref={areaRef} value={texto} onChange={e => cambiarTexto(e.target.value)} rows={7} spellCheck={false}
        onKeyDown={e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); ejecutar(false); } }}
        placeholder={'Un comando por línea\nshow gpon onu state gpon-olt_1/1/1'}
        style={{ ...estiloMono, width: '100%', resize: 'vertical', padding: 10, background: 'var(--bg-3)', border: '1px solid var(--border-2)', borderRadius: 6, color: 'var(--txt)', outline: 'none' }} />

      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <Btn size="sm" icon={<Play size={13} />} onClick={() => ejecutar(false)} loading={corriendo} disabled={!texto.trim()}>Ejecutar</Btn>
        <span style={{ fontSize: 11, color: 'var(--txt-3)' }}>
          {corriendo ? 'Ejecutando en la OLT…' : <>Ctrl+Enter ejecuta · {olt?.nombre || ''}{duracion != null ? ` · ${(duracion / 1000).toFixed(1)} s` : ''}</>}
        </span>
      </div>

      {error && <div role="alert" style={{ fontSize: 12, color: 'var(--red)', background: 'var(--red-bg)', borderRadius: 6, padding: '8px 10px' }}>{error}</div>}

      <div>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
          <span style={{ fontSize: 11, color: 'var(--txt-3)', display: 'inline-flex', alignItems: 'center', gap: 5 }}><TerminalSquare size={13} /> Salida</span>
          <div style={{ display: 'flex', gap: 6 }}>
            <Btn variant="ghost" size="sm" icon={<Copy size={12} />} onClick={copiar} disabled={!salida}>Copiar</Btn>
            <Btn variant="ghost" size="sm" icon={<Eraser size={12} />} onClick={() => { setSalida(''); setError(''); setDuracion(null); }} disabled={!salida && !error}>Limpiar</Btn>
          </div>
        </div>
        <pre style={{ ...estiloMono, margin: 0, padding: 12, background: '#0b0f14', color: '#c9d1d9', borderRadius: 6, minHeight: 160, maxHeight: '55vh', overflow: 'auto', whiteSpace: 'pre', border: '1px solid var(--border)' }}>
          {salida || (corriendo ? '' : 'La salida de la OLT aparecerá aquí.')}
        </pre>
      </div>

      {historial.length > 0 && (
        <div>
          <div style={{ fontSize: 11, color: 'var(--txt-3)', marginBottom: 2 }}>Historial de esta sesión del navegador (últimas {MAX_HISTORIAL})</div>
          {historial.map((h, i) => <ItemHistorial key={`${h.hora}-${i}`} h={h} />)}
        </div>
      )}

      <Modal open={!!peligrosos} onClose={() => setPeligrosos(null)} title="Confirmar comandos que cambian la OLT" width={480}>
        <div style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ fontSize: 12, color: 'var(--txt-2)' }}>Estas líneas pueden modificar la configuración o reiniciar equipos:</div>
          <pre style={{ ...estiloMono, margin: 0, padding: 10, background: 'var(--red-bg)', color: 'var(--red)', borderRadius: 6, whiteSpace: 'pre-wrap' }}>{(peligrosos || []).join('\n')}</pre>
          <div style={{ fontSize: 13, color: 'var(--txt)', fontWeight: 600 }}>¿Ejecutar igual?</div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Btn variant="ghost" size="sm" onClick={() => setPeligrosos(null)}>Cancelar</Btn>
            <Btn variant="danger" size="sm" onClick={() => ejecutar(true)}>Ejecutar igual</Btn>
          </div>
        </div>
      </Modal>
    </Card>
  );
}
