import React, { useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Tag, Pencil, Plus, ToggleLeft, ToggleRight } from 'lucide-react';
import toast from 'react-hot-toast';
import { Link } from 'react-router-dom';
import { onusInventarioApi } from '../services/api';
import { Card, Btn, Modal, Input, Select, Spinner, Empty } from '../components/ui';
import { validarCodigoOnu, formatoRegla, normalizarCodigoOnu } from '../utils/codigoOnu';

const FORM_INICIAL = { nombre: '', prefijo: '', largoTotal: 12, caracteres: 'HEX', ejemplo: '', convertirHex16: false, activo: true, productoIds: [] };

// Resultado en vivo de validar un código
function ResultadoPrueba({ v }) {
  if (!v) return null;
  const ok = v.valido;
  return (
    <div style={{ fontSize: 12, padding: '8px 10px', borderRadius: 6, lineHeight: 1.45,
      background: ok ? 'var(--green-bg, rgba(63,185,80,.12))' : 'var(--red-bg)', color: ok ? 'var(--green)' : 'var(--red)' }}>
      {ok
        ? <>{v.regla ? '✓ Válido' : 'Sin validación de formato (el modelo no tiene reglas vinculadas o no se eligió modelo)'}{v.regla ? ` · ${v.regla.nombre}` : ''}{v.convertido ? ` · se guardaría como ${v.normalizado}` : v.normalizado ? ` · ${v.normalizado}` : ''}</>
        : <>✕ {v.error}</>}
    </div>
  );
}

// Elegir modelos (productos) vinculados: lista con casillas y filtro
function ElegirModelos({ productos, valor, onChange }) {
  const [filtro, setFiltro] = useState('');
  const lista = productos.filter(p => p.nombre.toLowerCase().includes(filtro.toLowerCase()));
  const toggle = (id) => onChange(valor.includes(id) ? valor.filter(x => x !== id) : [...valor, id]);
  return (
    <div>
      <label style={{ fontSize: 11, color: 'var(--txt-3)', fontFamily: 'var(--font-mono)', letterSpacing: '0.06em', textTransform: 'uppercase' }}>
        Modelos con esta regla ({valor.length})
      </label>
      <input value={filtro} onChange={e => setFiltro(e.target.value)} placeholder="Buscar modelo…"
        style={{ width: '100%', margin: '5px 0', padding: '7px 10px', background: 'var(--bg-3)', border: '1px solid var(--border-2)', borderRadius: 6, color: 'var(--txt)', fontSize: 12 }} />
      <div style={{ maxHeight: 150, overflowY: 'auto', border: '1px solid var(--border-2)', borderRadius: 6, padding: 6, display: 'flex', flexDirection: 'column', gap: 2 }}>
        {lista.length === 0 && <span style={{ fontSize: 12, color: 'var(--txt-3)', padding: 4 }}>Sin modelos</span>}
        {lista.map(p => (
          <label key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, padding: '3px 4px', cursor: 'pointer' }}>
            <input type="checkbox" checked={valor.includes(p.id)} onChange={() => toggle(p.id)} style={{ accentColor: 'var(--accent)' }} />
            {p.nombre}
          </label>
        ))}
      </div>
      {valor.length === 0
        ? <span style={{ fontSize: 11, color: 'var(--red)' }}>Esta regla no tiene modelos vinculados: no se aplica a ninguna ONU.</span>
        : <span style={{ fontSize: 11, color: 'var(--txt-3)' }}>La regla solo se aplica a los modelos elegidos. Los modelos sin reglas no se validan.</span>}
    </div>
  );
}

function ModalRegla({ open, onClose, regla, reglas, productos }) {
  const qc = useQueryClient();
  const [form, setForm] = useState(FORM_INICIAL);
  const [prueba, setPrueba] = useState('');
  const [productoPrueba, setProductoPrueba] = useState('');
  const [impacto, setImpacto] = useState(null);

  React.useEffect(() => {
    if (!open) return;
    setForm(regla ? {
      nombre: regla.nombre, prefijo: regla.prefijo, largoTotal: regla.largoTotal, caracteres: regla.caracteres,
      ejemplo: regla.ejemplo, convertirHex16: regla.convertirHex16, activo: regla.activo, productoIds: regla.productoIds || [],
    } : FORM_INICIAL);
    setPrueba(''); setProductoPrueba(''); setImpacto(null);
  }, [open, regla?.id]);

  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));

  // Prueba en vivo con la regla en borrador puesta en lugar de la guardada
  const borrador = { ...form, prefijo: form.prefijo.toUpperCase(), largoTotal: Number(form.largoTotal), id: regla?.id ?? -999 };
  const resultado = useMemo(() => {
    if (!prueba.trim()) return null;
    const otras = reglas.filter(r => r.id !== borrador.id);
    return validarCodigoOnu(prueba, [...otras, borrador], { productoId: productoPrueba ? Number(productoPrueba) : null });
  }, [prueba, productoPrueba, JSON.stringify(borrador), reglas]);

  const impactoM = useMutation({
    mutationFn: () => onusInventarioApi.probarRegla({ codigo: prueba || form.ejemplo, regla: { ...borrador, id: regla?.id } }).then(r => r.data),
    onSuccess: d => setImpacto(d.impacto),
    onError: e => toast.error(e.response?.data?.error || 'No se pudo calcular'),
  });

  const guardar = useMutation({
    mutationFn: () => {
      const data = { ...borrador, ejemplo: normalizarCodigoOnu(form.ejemplo) };
      delete data.id;
      return regla ? onusInventarioApi.editarRegla(regla.id, data) : onusInventarioApi.crearRegla(data);
    },
    onSuccess: () => {
      toast.success(regla ? 'Regla actualizada' : 'Regla creada');
      qc.invalidateQueries({ queryKey: ['onu-reglas-todas'] });
      qc.invalidateQueries({ queryKey: ['onu-reglas'] });
      onClose();
    },
    onError: e => toast.error(e.response?.data?.error || 'No se pudo guardar'),
  });

  return (
    <Modal open={open} onClose={onClose} title={regla ? 'Editar regla' : 'Nueva regla'} width={560}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <Input label="Nombre" value={form.nombre} onChange={e => set('nombre', e.target.value)} placeholder="OpticTimes" />
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
          <Input label="Prefijo" value={form.prefijo} onChange={e => set('prefijo', e.target.value.toUpperCase())} placeholder="OPTI" maxLength={8} helper="Vacío = sin prefijo" />
          <Input label="Largo total" type="number" value={form.largoTotal} onChange={e => set('largoTotal', e.target.value)} />
          <Select label="Caracteres" value={form.caracteres} onChange={e => set('caracteres', e.target.value)}>
            <option value="HEX">Hex (0-9, A-F)</option>
            <option value="ALFANUM">Letras y números</option>
            <option value="DIGITOS">Solo dígitos</option>
          </Select>
        </div>
        <Input label="Ejemplo" value={form.ejemplo} onChange={e => set('ejemplo', e.target.value.toUpperCase())} placeholder="OPTI577A015F" />
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
          <input type="checkbox" checked={form.convertirHex16} onChange={e => set('convertirHex16', e.target.checked)} style={{ accentColor: 'var(--accent)' }} />
          Aceptar 16 hex y convertir (ej. 48575443058003B7 → HWTC058003B7)
        </label>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
          <input type="checkbox" checked={form.activo} onChange={e => set('activo', e.target.checked)} style={{ accentColor: 'var(--accent)' }} />
          Regla activa
        </label>
        <ElegirModelos productos={productos} valor={form.productoIds} onChange={v => set('productoIds', v)} />

        <div style={{ borderTop: '1px solid var(--border)', paddingTop: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--txt-3)', letterSpacing: '0.06em' }}>PROBAR CÓDIGO</div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <Input value={prueba} onChange={e => setPrueba(e.target.value)} placeholder="Escribe un código" />
            <Select value={productoPrueba} onChange={e => setProductoPrueba(e.target.value)}>
              <option value="">Sin modelo (no se valida)</option>
              {productos.map(p => <option key={p.id} value={p.id}>{p.nombre}</option>)}
            </Select>
          </div>
          <ResultadoPrueba v={resultado} />
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Btn variant="ghost" size="sm" onClick={() => impactoM.mutate()} loading={impactoM.isPending}>Ver impacto en las ONUs</Btn>
            {impacto && (
              <span style={{ fontSize: 12, color: impacto.fueraDespues > impacto.fueraAntes ? 'var(--red)' : 'var(--txt-2)' }}>
                Fuera de formato: {impacto.fueraAntes} → {impacto.fueraDespues} de {impacto.totalOnus}
              </span>
            )}
          </div>
        </div>

        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <Btn variant="ghost" onClick={onClose}>Cancelar</Btn>
          <Btn variant="primary" onClick={() => guardar.mutate()} loading={guardar.isPending}>Guardar</Btn>
        </div>
      </div>
    </Modal>
  );
}

function PorRevisar() {
  const { data, isLoading, isError } = useQuery({
    queryKey: ['onu-codigos-por-revisar'],
    queryFn: () => onusInventarioApi.codigosPorRevisar().then(r => r.data),
  });
  if (isLoading) return <div style={{ padding: 30, textAlign: 'center' }}><Spinner /></div>;
  if (isError || !data) return <Empty title="No se pudo cargar" />;
  const th = { textAlign: 'left', fontSize: 11, color: 'var(--txt-3)', padding: '6px 8px', fontWeight: 600 };
  const td = { fontSize: 12, padding: '6px 8px', borderTop: '1px solid var(--border)', verticalAlign: 'top' };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ fontSize: 12, color: 'var(--txt-2)' }}>
        {data.fueraDeFormato} de {data.totalOnus} ONUs con código fuera de formato. Solo lectura: para corregir, abre
        {' '}<b>Editar código</b> en Inventario del panel de gestión (o entra por "Ver historial").
      </div>
      {data.onus.length === 0
        ? <Empty title="Todo en orden" subtitle="Todas las ONUs con reglas vinculadas las cumplen" />
        : (
          <Card style={{ padding: 0, overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead><tr><th style={th}>Código</th><th style={th}>Modelo</th><th style={th}>Sede</th><th style={th}>Motivo</th><th style={th}>Sugerencia</th><th style={th}>Origen</th></tr></thead>
              <tbody>
                {data.onus.map(o => (
                  <tr key={o.id}>
                    <td style={{ ...td, fontFamily: 'var(--font-mono)' }}>
                      <Link to={`/almacen/equipo?codigo=${encodeURIComponent(o.codigoPon)}`} style={{ color: 'var(--txt)' }}>{o.codigoPon}</Link>
                    </td>
                    <td style={td}>{o.producto || '—'}</td>
                    <td style={td}>{o.sede || '—'}</td>
                    <td style={{ ...td, color: 'var(--red)', maxWidth: 360 }}>{o.motivo}</td>
                    <td style={{ ...td, fontFamily: 'var(--font-mono)' }}>{o.sugerencia || '—'}</td>
                    <td style={td}>{o.registradoPorApp ? 'App' : 'Inventario'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        )}
      {data.registrosApp?.length > 0 && (
        <div>
          <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--txt-3)', marginBottom: 6, letterSpacing: '0.06em' }}>OTROS CÓDIGOS REGISTRADOS POR LA APP</div>
          <Card style={{ padding: 0, overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead><tr><th style={th}>Guardado</th><th style={th}>Escrito</th><th style={th}>Dónde</th><th style={th}>Motivo</th></tr></thead>
              <tbody>
                {data.registrosApp.map((r, i) => (
                  <tr key={i}>
                    <td style={{ ...td, fontFamily: 'var(--font-mono)' }}>{r.codigo}</td>
                    <td style={{ ...td, fontFamily: 'var(--font-mono)' }}>{r.entrada}</td>
                    <td style={td}>{r.origen}</td>
                    <td style={{ ...td, color: 'var(--red)', maxWidth: 360 }}>{r.motivo}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </div>
      )}
    </div>
  );
}

export default function ReglasCodigoOnuPage() {
  const qc = useQueryClient();
  const [tab, setTab] = useState('reglas');
  const [modal, setModal] = useState(false);
  const [editar, setEditar] = useState(null);
  const [codigo, setCodigo] = useState('');
  const [productoId, setProductoId] = useState('');

  const reglasQ = useQuery({ queryKey: ['onu-reglas-todas'], queryFn: () => onusInventarioApi.reglasTodas().then(r => r.data) });
  const productosQ = useQuery({ queryKey: ['onu-productos'], queryFn: () => onusInventarioApi.productosOnu().then(r => r.data), staleTime: 5 * 60 * 1000 });
  const reglas = reglasQ.data || [];
  const productos = productosQ.data || [];
  const nombreProducto = (id) => productos.find(p => p.id === id)?.nombre || `#${id}`;

  const toggleM = useMutation({
    mutationFn: (r) => onusInventarioApi.editarRegla(r.id, { activo: !r.activo }),
    onSuccess: (_, r) => {
      toast.success(r.activo ? 'Regla desactivada' : 'Regla activada');
      qc.invalidateQueries({ queryKey: ['onu-reglas-todas'] });
      qc.invalidateQueries({ queryKey: ['onu-reglas'] });
    },
    onError: e => toast.error(e.response?.data?.error || 'Error'),
  });

  const resultado = codigo.trim() ? validarCodigoOnu(codigo, reglas, { productoId: productoId ? Number(productoId) : null }) : null;
  const tabBtn = (id, label) => (
    <button onClick={() => setTab(id)} style={{ padding: '7px 14px', fontSize: 12, fontWeight: 600, cursor: 'pointer', borderRadius: 6,
      border: '1px solid var(--border-2)', background: tab === id ? 'var(--accent)' : 'transparent', color: tab === id ? '#fff' : 'var(--txt-2)' }}>{label}</button>
  );

  return (
    <div style={{ padding: 24, maxWidth: 1100, margin: '0 auto' }} className="animate-fade">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <Tag size={20} style={{ color: 'var(--accent)' }} />
          <h1 style={{ fontFamily: 'var(--font-display)', fontSize: 22, fontWeight: 800, letterSpacing: '-0.02em' }}>Reglas de códigos ONU</h1>
        </div>
        {tab === 'reglas' && <Btn variant="primary" icon={<Plus size={14} />} onClick={() => { setEditar(null); setModal(true); }}>Nueva regla</Btn>}
      </div>

      <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
        {tabBtn('reglas', 'Reglas')}
        {tabBtn('revisar', 'Códigos por revisar')}
      </div>

      {tab === 'revisar' ? <PorRevisar /> : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Card>
            <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--txt-3)', marginBottom: 8, letterSpacing: '0.06em' }}>PROBAR CÓDIGO</div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10, marginBottom: 8 }}>
              <Input value={codigo} onChange={e => setCodigo(e.target.value)} placeholder="Escribe o pega un código" />
              <Select value={productoId} onChange={e => setProductoId(e.target.value)}>
                <option value="">Sin modelo (no se valida)</option>
                {productos.map(p => <option key={p.id} value={p.id}>{p.nombre}</option>)}
              </Select>
            </div>
            <ResultadoPrueba v={resultado} />
            <div style={{ fontSize: 11, color: 'var(--txt-3)', marginTop: 6 }}>Elige un modelo: una regla solo aplica a los modelos vinculados. Sin modelo vinculado no se valida el formato, solo se normaliza.</div>
          </Card>

          {reglasQ.isLoading ? <div style={{ padding: 30, textAlign: 'center' }}><Spinner /></div>
            : reglas.length === 0 ? <Empty title="Sin reglas" subtitle="Aplica el SQL 20261202_onu_reglas_codigo.sql o crea una regla" />
            : (
              <div style={{ display: 'grid', gap: 10 }}>
                {reglas.map(r => (
                  <Card key={r.id} style={{ opacity: r.activo ? 1 : 0.6 }}>
                    <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start', justifyContent: 'space-between', flexWrap: 'wrap' }}>
                      <div style={{ flex: 1, minWidth: 220 }}>
                        <div style={{ fontWeight: 700, fontSize: 14 }}>{r.nombre} {!r.activo && <span style={{ fontSize: 11, color: 'var(--txt-3)' }}>(inactiva)</span>}</div>
                        <div style={{ fontSize: 12, color: 'var(--txt-2)', marginTop: 2 }}>{formatoRegla(r)} · Ej.: <span style={{ fontFamily: 'var(--font-mono)' }}>{r.ejemplo}</span>{r.convertirHex16 ? ' · convierte 16 hex' : ''}</div>
                        <div style={{ fontSize: 12, color: 'var(--txt-3)', marginTop: 4 }}>
                          {r.productoIds.length ? `Modelos: ${r.productoIds.map(nombreProducto).join(', ')}` : <span style={{ color: 'var(--red)' }}>Esta regla no tiene modelos vinculados: no se aplica a ninguna ONU</span>}
                          {' · '}{r.usoActual ?? 0} ONUs la cumplen
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: 8 }}>
                        <Btn variant="ghost" size="sm" icon={<Pencil size={12} />} onClick={() => { setEditar(r); setModal(true); }}>Editar</Btn>
                        <Btn variant={r.activo ? 'danger' : 'primary'} size="sm" loading={toggleM.isPending && toggleM.variables?.id === r.id}
                          icon={r.activo ? <ToggleRight size={12} /> : <ToggleLeft size={12} />} onClick={() => toggleM.mutate(r)}>
                          {r.activo ? 'Desactivar' : 'Activar'}
                        </Btn>
                      </div>
                    </div>
                  </Card>
                ))}
              </div>
            )}
        </div>
      )}

      <ModalRegla open={modal} onClose={() => setModal(false)} regla={editar} reglas={reglas} productos={productos} />
    </div>
  );
}
