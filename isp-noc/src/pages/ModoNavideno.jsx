import React, { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Snowflake } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../services/api';
import { useNavidad, NAVIDAD_KEY } from '../hooks/useNavidad';
import { useAuthStore } from '../store/auth.store';
import { SaludoNavidad, PapaNoel, AdornoLogoVista } from '../components/Navidad';
import { Card, Btn, Spinner } from '../components/ui';

const MAX = 300;
const MENSAJE_BASE = '¡Felices fiestas! Gracias por tu esfuerzo este año. — Enet Fiber';
const HASTA_BASE = '2027-01-07';

const labelStyle = { fontSize: 11, color: 'var(--txt-3)', fontFamily: 'var(--font-mono)', letterSpacing: '0.06em', textTransform: 'uppercase', display: 'block', marginBottom: 5 };
const campoStyle = { width: '100%', padding: '8px 10px', background: 'var(--bg-3)', border: '1px solid var(--border-2)', borderRadius: 6, color: 'var(--txt)', fontSize: 13, boxSizing: 'border-box', fontFamily: 'inherit' };

export default function ModoNavideno() {
  const qc = useQueryClient();
  const usuario = useAuthStore(s => s.usuario);
  const { activo, mensaje, hasta, papaNoel, papaNoelMinutos, adornoLogo, nieveInterior, arbolMenu, papaEsquina, preguntar, intensidad, cargando } = useNavidad();
  const [form, setForm] = useState({ activo: false, mensaje: MENSAJE_BASE, hasta: HASTA_BASE, papaNoel: true, papaNoelMinutos: 5, adornoLogo: 'gorro', nieveInterior: true, arbolMenu: true, papaEsquina: true, preguntar: true, intensidad: 'maximo' });
  const [listo, setListo] = useState(false);
  const [vistaPrevia, setVistaPrevia] = useState(0);
  const [varPasada, setVarPasada] = useState('');

  // Carga el estado guardado una sola vez
  useEffect(() => {
    if (cargando || listo) return;
    setForm({ activo, mensaje: mensaje || MENSAJE_BASE, hasta: hasta || HASTA_BASE, papaNoel, papaNoelMinutos, adornoLogo, nieveInterior, arbolMenu, papaEsquina, preguntar, intensidad });
    setListo(true);
  }, [cargando, listo, activo, mensaje, hasta, papaNoel, papaNoelMinutos, adornoLogo, nieveInterior, arbolMenu, papaEsquina, preguntar, intensidad]);

  const guardar = useMutation({
    mutationFn: () => api.put('/config/navidad', { ...form, mensaje: form.mensaje.trim() }).then(r => r.data),
    onSuccess: (d) => {
      qc.setQueryData(NAVIDAD_KEY, d);
      qc.invalidateQueries({ queryKey: NAVIDAD_KEY });
      toast.success(form.activo ? 'Modo navideño activado' : 'Modo navideño apagado');
    },
    onError: (e) => toast.error(e.response?.data?.error || 'No se pudo guardar'),
  });

  const nombre = String(usuario?.nombre || '').trim().split(/\s+/)[0];
  const invalido = !form.mensaje.trim() || form.mensaje.length > MAX || !/^\d{4}-\d{2}-\d{2}$/.test(form.hasta);

  if (cargando && !listo) return <div style={{ padding: 40, display: 'flex', justifyContent: 'center' }}><Spinner /></div>;

  return (
    <div style={{ padding: 24, maxWidth: 720, margin: '0 auto' }} className="animate-fade">
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 16 }}>
        <Snowflake size={20} style={{ color: 'var(--accent)' }} />
        <h1 style={{ fontFamily: 'var(--font-display)', fontSize: 22, fontWeight: 800, letterSpacing: '-0.02em' }}>Modo navideño</h1>
      </div>

      <Card style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer', fontSize: 14, fontWeight: 600 }}>
          <input type="checkbox" checked={form.activo} onChange={e => setForm(f => ({ ...f, activo: e.target.checked }))}
            style={{ width: 18, height: 18, accentColor: 'var(--green)' }} />
          {form.activo ? 'Activado en todas las sedes' : 'Apagado'}
        </label>

        <div>
          <label style={labelStyle} htmlFor="nav-msg">Mensaje de saludo</label>
          <textarea id="nav-msg" rows={3} value={form.mensaje} maxLength={MAX}
            onChange={e => setForm(f => ({ ...f, mensaje: e.target.value }))}
            style={{ ...campoStyle, resize: 'vertical' }} />
          <div style={{ fontSize: 11, color: 'var(--txt-3)', textAlign: 'right', marginTop: 3 }}>{form.mensaje.length}/{MAX}</div>
        </div>

        <div>
          <label style={labelStyle} htmlFor="nav-hasta">Apagar automáticamente el</label>
          <input id="nav-hasta" type="date" value={form.hasta}
            onChange={e => setForm(f => ({ ...f, hasta: e.target.value }))}
            style={{ ...campoStyle, maxWidth: 200 }} />
          <span style={{ display: 'block', fontSize: 11, color: 'var(--txt-3)', marginTop: 4 }}>Ese día ya no se muestra (hora de Perú).</span>
        </div>

        <div>
          <span style={labelStyle}>Papá Noel</span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 13, fontWeight: 600 }}>
              <input type="checkbox" checked={form.papaNoel} onChange={e => setForm(f => ({ ...f, papaNoel: e.target.checked }))}
                style={{ width: 18, height: 18, accentColor: 'var(--green)' }} />
              Papá Noel cruzando la pantalla
            </label>
            <select aria-label="Cada cuántos minutos" value={form.papaNoelMinutos} disabled={!form.papaNoel}
              onChange={e => setForm(f => ({ ...f, papaNoelMinutos: Number(e.target.value) }))}
              style={{ ...campoStyle, width: 'auto' }}>
              <option value={3}>Cada 3 minutos</option>
              <option value={5}>Cada 5 minutos</option>
              <option value={10}>Cada 10 minutos</option>
            </select>
            <select aria-label="Tipo de pasada para la vista previa" value={varPasada} onChange={e => setVarPasada(e.target.value)}
              style={{ ...campoStyle, width: 'auto' }}>
              <option value="">Pasada al azar</option>
              <option value="trineo">Trineo volando</option>
              <option value="reno">Reno galopando</option>
              <option value="muneco">Muñeco de nieve</option>
              <option value="esqui">Papá Noel esquiando (diagonal)</option>
              <option value="regalos">Regalos saltarines</option>
              <option value="grinch">Grinch huyendo con el saco</option>
            </select>
            <Btn variant="ghost" onClick={() => setVistaPrevia(n => n + 1)}>Ver ahora</Btn>
          </div>
          <PapaNoel minutos={null} disparo={vistaPrevia} variante={varPasada} />
        </div>

        <div>
          <span style={labelStyle}>Intensidad</span>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }} role="radiogroup" aria-label="Intensidad navideña">
            {[['sutil', 'Sutil'], ['festivo', 'Festivo'], ['maximo', 'Máximo']].map(([v, t]) => (
              <label key={v} style={{ cursor: 'pointer', padding: '7px 16px', borderRadius: 8, fontSize: 13, fontWeight: 700,
                border: `2px solid ${form.intensidad === v ? 'var(--accent)' : 'var(--border-2)'}`, background: 'var(--bg-3)' }}>
                <input type="radio" name="intensidad" value={v} checked={form.intensidad === v}
                  onChange={() => setForm(f => ({ ...f, intensidad: v }))}
                  style={{ position: 'absolute', opacity: 0, pointerEvents: 'none' }} />
                {t}
              </label>
            ))}
          </div>
          <span style={{ display: 'block', fontSize: 11, color: 'var(--txt-3)', marginTop: 4 }}>
            Sutil: lo básico. Festivo: nieve en tarjetas, campanita, gorro en el avatar, cuenta regresiva y más. Máximo: todo, incluida la estela del cursor y Papá Noel que reparte regalos.
          </span>
        </div>

        <div>
          <span style={labelStyle}>Dentro del panel</span>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {[['nieveInterior', 'Nieve dentro del panel'], ['arbolMenu', 'Árbol en el menú'], ['papaEsquina', 'Papá Noel y Grinch en la esquina'], ['preguntar', 'Preguntar "¿Te gusta la Navidad?" a cada usuario']].map(([k, texto]) => (
              <label key={k} style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 13, fontWeight: 600 }}>
                <input type="checkbox" checked={form[k]} onChange={e => setForm(f => ({ ...f, [k]: e.target.checked }))}
                  style={{ width: 18, height: 18, accentColor: 'var(--green)' }} />
                {texto}
              </label>
            ))}
          </div>
        </div>

        <div>
          <span style={labelStyle}>Adorno del logo</span>
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
            {[['gorro', 'Gorro'], ['papanoel', 'Papá Noel asomado'], ['ninguno', 'Ninguno']].map(([valor, texto]) => {
              const elegido = form.adornoLogo === valor;
              return (
                <label key={valor} style={{
                  display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10, cursor: 'pointer',
                  padding: '34px 18px 12px', minWidth: 130, borderRadius: 10, fontSize: 12, fontWeight: 600,
                  border: `2px solid ${elegido ? 'var(--accent)' : 'var(--border-2)'}`, background: 'var(--bg-3)',
                }}>
                  <input type="radio" name="adorno-logo" value={valor} checked={elegido}
                    onChange={() => setForm(f => ({ ...f, adornoLogo: valor }))}
                    style={{ position: 'absolute', opacity: 0, pointerEvents: 'none' }} />
                  <div style={{ position: 'relative', isolation: 'isolate', marginTop: 14 }}>
                    <div style={{ width: 56, height: 56, borderRadius: 16, background: '#fff', border: '1px solid #C8DAEA', display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: '0 4px 12px rgba(30,58,138,0.1)' }}>
                      <img src="/logo-e.png" alt="" style={{ width: 40, height: 40, objectFit: 'contain' }} />
                    </div>
                    <AdornoLogoVista tipo={valor} size={56} />
                  </div>
                  {texto}
                </label>
              );
            })}
          </div>
        </div>

        <div>
          <span style={labelStyle}>Vista previa del saludo</span>
          <div style={{ marginTop: 6 }}>
            <SaludoNavidad nombre={nombre} mensaje={form.mensaje.trim()} />
          </div>
        </div>

        <div>
          <Btn variant="primary" onClick={() => guardar.mutate()} disabled={invalido} loading={guardar.isPending}>Guardar</Btn>
        </div>
      </Card>
    </div>
  );
}
