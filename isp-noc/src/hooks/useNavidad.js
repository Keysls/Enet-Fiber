import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import api from '../services/api';
import { useAuthStore } from '../store/auth.store';

// Modo navideño (GET /api/config/navidad es público). Si falla → inactivo.
export const NAVIDAD_KEY = ['navidad'];

export function useNavidad() {
  const q = useQuery({
    queryKey: NAVIDAD_KEY,
    queryFn: () => api.get('/config/navidad').then(r => r.data),
    staleTime: 5 * 60 * 1000,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const d = q.data;
  return {
    activo: d?.activo === true,
    mensaje: d?.mensaje || '',
    hasta: d?.hasta || null,
    papaNoel: d?.papaNoel !== false,
    papaNoelMinutos: [3, 5, 10].includes(d?.papaNoelMinutos) ? d.papaNoelMinutos : 5,
    adornoLogo: ['gorro', 'papanoel', 'ninguno'].includes(d?.adornoLogo) ? d.adornoLogo : 'gorro',
    nieveInterior: d?.nieveInterior !== false,
    arbolMenu: d?.arbolMenu !== false,
    papaEsquina: d?.papaEsquina !== false,
    preguntar: d?.preguntar !== false,
    intensidad: ['sutil', 'festivo', 'maximo'].includes(d?.intensidad) ? d.intensidad : 'maximo',
    cargando: q.isLoading,
  };
}

// Pone la clase "navidad" en <html> mientras el modo esté activo (el CSS la usa para los toques rojo/verde).
// Se llama una sola vez por pantalla (Layout y Login).
// ── Modo elegido por cada usuario en la temporada: 'navidad' | 'grinch' | null (aún no eligió) ──
const claveModo = (id) => `nv_modo_${id || 'anon'}_${new Date().getFullYear()}`;
const leerModo = (id) => { try { const v = localStorage.getItem(claveModo(id)); return v === 'navidad' || v === 'grinch' ? v : null; } catch { return null; } };
const avisarModo = () => window.dispatchEvent(new Event('nv-modo'));
export function useModoNavidad() {
  const id = useAuthStore(s => s.usuario?.id);
  const [modo, setModo] = useState(() => leerModo(id));
  useEffect(() => {
    setModo(leerModo(id));
    const al = () => setModo(leerModo(id));
    window.addEventListener('nv-modo', al);
    return () => window.removeEventListener('nv-modo', al);
  }, [id]);
  const elegir = (m) => { try { localStorage.setItem(claveModo(id), m); } catch { /* sin almacenamiento */ } setModo(m); avisarModo(); };
  return { modo, elegir };
}

export const navidadFestivo = () => typeof document !== 'undefined' && document.documentElement.classList.contains('nv-festivo');

export function useNavidadClase() {
  const { activo, intensidad } = useNavidad();
  const { modo } = useModoNavidad();
  useEffect(() => {
    const c = document.documentElement.classList;
    c.toggle('nv-grinch', activo && modo === 'grinch');
    c.toggle('navidad', activo);
    c.toggle('nv-festivo', activo && intensidad !== 'sutil');
    c.toggle('nv-maximo', activo && intensidad === 'maximo');
    return () => c.remove('navidad', 'nv-festivo', 'nv-maximo', 'nv-grinch');
  }, [activo, intensidad, modo]);

  // Estela de destellos que sigue al cursor (solo Máximo, solo con mouse, se borra sola)
  useEffect(() => {
    if (!activo || intensidad !== 'maximo') return undefined;
    if (!window.matchMedia || !window.matchMedia('(pointer: fine)').matches || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined;
    let ultimo = 0;
    const mover = (e) => {
      const t = performance.now();
      if (t - ultimo < 70 || document.hidden) return;
      ultimo = t;
      const el = document.createElement('span');
      el.className = 'nv-estela';
      el.textContent = Math.random() > 0.5 ? '\u2726' : '\u2022';
      el.style.left = e.clientX + (Math.random() * 8 - 4) + 'px';
      el.style.top = e.clientY + (Math.random() * 8 - 4) + 'px';
      el.style.fontSize = 7 + Math.random() * 6 + 'px';
      document.body.appendChild(el);
      setTimeout(() => el.remove(), 650);
    };
    window.addEventListener('pointermove', mover, { passive: true });
    return () => window.removeEventListener('pointermove', mover);
  }, [activo, intensidad]);

  // Mini estallido de copos y destellos al pulsar un botón (un solo listener; los elementos se borran solos)
  useEffect(() => {
    if (!activo) return undefined;
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined;
    const alPulsar = (e) => {
      const b = e.target.closest && e.target.closest('button, [role="button"], [role="tab"]');
      if (!b || b.disabled || b.getAttribute('aria-disabled') === 'true') return;
      const n = 6 + Math.floor(Math.random() * 3);
      for (let i = 0; i < n; i++) {
        const el = document.createElement('span');
        const ang = (Math.PI * 2 * i) / n + Math.random() * 0.6;
        const dist = 18 + Math.random() * 22;
        el.className = 'nv-chispa' + (i % 2 ? ' nv-copo' : '');
        el.textContent = i % 2 ? '❄' : '✦';
        el.style.left = e.clientX + 'px';
        el.style.top = e.clientY + 'px';
        el.style.setProperty('--dx', Math.cos(ang) * dist + 'px');
        el.style.setProperty('--dy', Math.sin(ang) * dist + 'px');
        document.body.appendChild(el);
        setTimeout(() => el.remove(), 650);
      }
    };
    document.addEventListener('pointerdown', alPulsar, true);
    return () => document.removeEventListener('pointerdown', alPulsar, true);
  }, [activo]);
  return activo;
}
