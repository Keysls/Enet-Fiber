import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useNavidad, useModoNavidad } from '../hooks/useNavidad';
import { useAuthStore } from '../store/auth.store';

// Imágenes de prueba (ver src/assets/navidad/CREDITOS.md). Archivos locales, no se carga nada de internet.
import imgPapa from '../assets/navidad/papanoel.png';
import imgArbol from '../assets/navidad/arbol.svg';
import imgGalleta from '../assets/navidad/galleta.png';
import imgEstrella from '../assets/navidad/estrella.png';
import imgRegalo from '../assets/navidad/regalo.png';
import imgGuirnalda from '../assets/navidad/guirnalda.svg';
import imgMuneco from '../assets/navidad/muneco.png';
import imgAcebo from '../assets/navidad/acebo.png';
import imgBolaRoja from '../assets/navidad/bola-roja.svg';
import imgBolaDorada from '../assets/navidad/bola-dorada.svg';
import imgPatron from '../assets/navidad/patron-burdeos.svg';
import gifTrineo from '../assets/navidad/gifs/trineo.gif';
import gifReno from '../assets/navidad/gifs/reno.gif';
import gifEsqui from '../assets/navidad/gifs/santa-esqui.gif';
import gifGrinch from '../assets/navidad/gifs/grinch.gif';
import gifGrinchSaco from '../assets/navidad/gifs/grinch-saco.gif';
import gifGrinchSanta from '../assets/navidad/gifs/grinch-santa.gif';
import { SANTAS, GRINCHES } from './personajesEsquina';
import fuenteLetrero from '../assets/navidad/Lobster.ttf';
import fuenteCita from '../assets/navidad/Nunito600.ttf';
import fuenteFirma from '../assets/navidad/DancingScript700.ttf';
import fuenteScript from '../assets/navidad/GreatVibes.ttf';

// Si cualquier adorno navideño falla al dibujarse, simplemente no se dibuja: el panel sigue funcionando.
export class Segura extends React.Component {
  constructor(props) { super(props); this.state = { fallo: false }; }
  static getDerivedStateFromError() { return { fallo: true }; }
  componentDidCatch(err) { console.warn('[navidad] decoración desactivada por un error:', err); }
  render() { return this.state.fallo ? null : this.props.children; }
}

const prefiereReducir = () => !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

// ── Gorro de Papá Noel dibujado a mano (SVG propio) ──
const FLECOS = [20, 34, 48, 62, 76, 90, 104];

function GorroSvg({ ancho }) {
  return (
    <svg width={ancho} height={ancho * 0.84} viewBox="0 0 120 100" aria-hidden="true" style={{ display: 'block', overflow: 'visible' }}>
      <defs>
        <linearGradient id="gn-rojo" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#F05252" />
          <stop offset="0.55" stopColor="#DC2626" />
          <stop offset="1" stopColor="#A91B1B" />
        </linearGradient>
        <radialGradient id="gn-piel" cx="0.4" cy="0.35" r="0.8">
          <stop offset="0" stopColor="#FFFFFF" />
          <stop offset="1" stopColor="#E3EAF3" />
        </radialGradient>
      </defs>
      {/* cuerpo con la punta caída hacia la derecha */}
      <path d="M12 76 C6 40 26 8 58 9 C86 10 98 34 114 52 C100 52 92 60 98 76 Z" fill="url(#gn-rojo)" />
      {/* sombra del pliegue y brillo */}
      <path d="M30 74 C28 50 42 30 64 26 C58 40 60 58 70 74 Z" fill="#7F1D1D" opacity="0.22" />
      <path d="M24 40 C34 22 52 16 66 17" stroke="#FCA5A5" strokeWidth="3" strokeLinecap="round" fill="none" opacity="0.55" />
      {/* banda de piel esponjosa: contorno y relleno */}
      <g fill="#C5D2E2">
        {FLECOS.map((x, i) => <circle key={x} cx={x} cy={82 + (i % 2) * 2} r="11.4" />)}
        <rect x="8" y="67" width="108" height="21" rx="10.5" />
      </g>
      <g fill="url(#gn-piel)">
        {FLECOS.map((x, i) => <circle key={x} cx={x} cy={82 + (i % 2) * 2} r="10.4" />)}
        <rect x="9.2" y="68.2" width="105.6" height="18.6" rx="9.3" />
      </g>
      {/* pompón esponjoso */}
      <g fill="#C5D2E2">
        {[[108, 49, 9], [118, 55, 8], [112, 65, 9], [101, 59, 8]].map(([x, y, r], i) => <circle key={i} cx={x} cy={y} r={r + 1.1} />)}
      </g>
      <g fill="url(#gn-piel)">
        {[[108, 49, 9], [118, 55, 8], [112, 65, 9], [101, 59, 8]].map(([x, y, r], i) => <circle key={i} cx={x} cy={y} r={r} />)}
        <circle cx="109" cy="57" r="10" />
      </g>
    </svg>
  );
}

// ── Papá Noel asomado: imagen detrás del logo (solo se ve la parte de arriba) ──
function CabezaPapaNoel({ ancho }) {
  return <img src={imgPapa} alt="" style={{ display: 'block', width: ancho, height: 'auto' }} />;
}

// Manita con guante blanco agarrando el borde
function Manita({ d }) {
  return (
    <svg width={d} height={d} viewBox="0 0 20 20" aria-hidden="true" style={{ display: 'block', overflow: 'visible' }}>
      <ellipse cx="10" cy="11" rx="8" ry="7" fill="#fff" stroke="#C5D2E2" strokeWidth="1.1" />
      <path d="M5.5 5.5 C5.5 2.5 8 2 8.5 5 M8.8 4.6 C9 1.6 12 1.6 12 4.8 M12 5 C12.6 2.8 15 3.2 14.6 6" fill="#fff" stroke="#C5D2E2" strokeWidth="1.1" strokeLinecap="round" />
      <path d="M5 13 Q10 16 15 13" stroke="#E3EAF3" strokeWidth="1.2" fill="none" strokeLinecap="round" />
    </svg>
  );
}

// Adorno del logo, sin comprobar si el modo está activo (también sirve de vista previa).
// "size" = ancho del cuadro del logo; el contenedor padre debe ser position: relative con isolation: isolate.
export function AdornoLogoVista({ tipo = 'gorro', size = 56, lado = 'der' }) {
  if (tipo === 'papanoel' && size < 40) tipo = 'gorro'; // en la barra lateral no hay espacio arriba para asomarse
  if (tipo === 'gorro') {
    const chico = size < 40;
    const izq = lado === 'izq';
    const w = size * (chico ? 0.8 : 0.78);
    return (
      <div aria-hidden="true" className="nv-gorro" style={{ position: 'absolute', top: chico ? -w * 0.4 : -w * 0.5, ...(izq ? { left: -w * 0.14 } : { right: chico ? -w * 0.1 : -w * 0.1 }), transform: `${izq ? 'scaleX(-1) ' : ''}rotate(${chico ? 16 : 15}deg)`, transformOrigin: '30% 90%', pointerEvents: 'none', zIndex: 2 }}>
        <GorroSvg ancho={w} />
      </div>
    );
  }
  if (tipo === 'papanoel') {
    const cab = size * 1.1;
    const mano = size * 0.3;
    return (
      <>
        <div aria-hidden="true" style={{ position: 'absolute', top: -cab * 0.62, left: '50%', marginLeft: -cab * 0.5, pointerEvents: 'none', zIndex: -1 }}>
          <CabezaPapaNoel ancho={cab} />
        </div>
        <div aria-hidden="true" style={{ position: 'absolute', top: -mano * 0.42, left: -size * 0.02, transform: 'rotate(-12deg)', pointerEvents: 'none', zIndex: 2 }}>
          <Manita d={mano} />
        </div>
        <div aria-hidden="true" style={{ position: 'absolute', top: -mano * 0.42, right: -size * 0.02, transform: 'rotate(12deg) scaleX(-1)', pointerEvents: 'none', zIndex: 2 }}>
          <Manita d={mano} />
        </div>
      </>
    );
  }
  return null;
}

// Adorno elegido en el NOC (solo si el modo navideño está activo)
export function AdornoLogo({ size = 56 }) {
  const { activo, adornoLogo } = useNavidad();
  if (!activo) return null;
  return <AdornoLogoVista tipo={adornoLogo} size={size} />;
}

// ── Guirnalda de pino con lazos rojos (imagen que se repite a lo ancho; escala 1 = 84 px de alto) ──
export function Guirnalda({ escala = 1, style }) {
  return (
    <div aria-hidden="true" style={{
      width: '100%', height: Math.round(84 * escala), pointerEvents: 'none',
      backgroundImage: `url(${JSON.stringify(imgGuirnalda)})`, backgroundRepeat: 'repeat-x', backgroundSize: 'auto 100%', backgroundPosition: 'left top',
      ...style }} />
  );
}

// ── Nieve: copos con forma + algunos Twemoji (🎄 🍪 ⭐ 🎁), canvas ligero, solo para la pantalla de Login ──
// Un copo (asterisco de 6 brazos con ramitas): trazo azul-grisáceo suave debajo y blanco encima, para que se vea sobre fondo claro.
function dibujarCopo(ctx, s, paleta) {
  const c = s / 2, R = s * 0.42;
  const brazos = () => {
    for (let i = 0; i < 6; i++) {
      ctx.save(); ctx.translate(c, c); ctx.rotate((i * Math.PI) / 3);
      ctx.beginPath();
      ctx.moveTo(0, 0); ctx.lineTo(R, 0);
      ctx.moveTo(R * 0.55, 0); ctx.lineTo(R * 0.8, R * 0.22);
      ctx.moveTo(R * 0.55, 0); ctx.lineTo(R * 0.8, -R * 0.22);
      ctx.stroke(); ctx.restore();
    }
  };
  ctx.lineCap = 'round';
  ctx.strokeStyle = paleta.trazo; ctx.lineWidth = s * 0.17; brazos();
  ctx.strokeStyle = paleta.relleno; ctx.lineWidth = s * 0.08; brazos();
}

export function Nieve({ max = 110, ligera = false, fondoOscuro = false }) {
  const ref = useRef(null);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas && canvas.getContext('2d');
    if (!ctx) return undefined;
    const reducir = prefiereReducir();
    const sprite = document.createElement('canvas');
    sprite.width = sprite.height = 64;
    const grinch = document.documentElement.classList.contains('nv-grinch');
    dibujarCopo(sprite.getContext('2d'), 64, grinch ? { trazo: 'rgba(77,110,50,0.6)', relleno: '#E4EFD2' } : fondoOscuro ? { trazo: 'rgba(255,255,255,0.28)', relleno: '#fff' } : { trazo: 'rgba(96,130,175,0.55)', relleno: '#fff' });
    const items = [imgArbol, imgGalleta, imgEstrella, imgRegalo].map(src => { const im = new Image(); im.src = src; return im; });
    let w = 0, h = 0, raf = 0, copos = [];

    const medir = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = window.innerWidth; h = window.innerHeight;
      canvas.width = w * dpr; canvas.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const n = ligera ? (w < 640 ? 24 : 36) : w < 640 ? Math.min(max, 50) : Math.min(max, Math.round(w / 13));
      copos = Array.from({ length: n }, () => {
        const t = Math.random();
        const item = !ligera && Math.random() < 0.18;       // ~18 % son íconos navideños
        return {
          x: Math.random() * w, y: Math.random() * h,
          img: item ? items[Math.floor(Math.random() * items.length)] : null,
          s: item ? 14 + t * 10 : 6 + t * 12,    // íconos 14–24 px, copos 6–18 px
          a: item ? 0.95 : (0.5 + Math.random() * 0.4) * (ligera ? 0.7 : 1),
          vy: 0.6 + t * 0.9,
          fase: Math.random() * Math.PI * 2, vx: 0.15 + Math.random() * 0.3,
          rot: Math.random() * Math.PI * 2, vr: (Math.random() - 0.5) * (item ? 0.014 : 0.02),
        };
      });
    };
    const pintar = () => {
      ctx.clearRect(0, 0, w, h);
      for (const c of copos) {
        const fuente = c.img || sprite;
        if (c.img && !c.img.complete) continue;
        ctx.save();
        ctx.globalAlpha = c.a;
        ctx.translate(c.x, c.y); ctx.rotate(c.rot);
        const r = c.img ? c.img.naturalHeight / c.img.naturalWidth : 1;
        ctx.drawImage(fuente, -c.s / 2, -(c.s * r) / 2, c.s, c.s * r);
        ctx.restore();
      }
    };
    const paso = () => {
      for (const c of copos) {
        c.fase += 0.012;
        c.y += c.vy;
        c.x += Math.sin(c.fase) * c.vx;
        c.rot += c.vr;
        if (c.y > h + 14) { c.y = -14; c.x = Math.random() * w; }
        if (c.x > w + 14) c.x = -14; else if (c.x < -14) c.x = w + 14;
      }
      pintar();
      raf = requestAnimationFrame(paso);
    };
    const arrancar = () => { if (!reducir && !raf && !document.hidden) raf = requestAnimationFrame(paso); };
    const parar = () => { if (raf) cancelAnimationFrame(raf); raf = 0; };
    const visibilidad = () => (document.hidden ? parar() : arrancar());
    const redimensionar = () => { medir(); if (reducir) pintar(); };

    medir();
    if (reducir) { items.forEach(im => { im.onload = pintar; }); pintar(); } else arrancar();
    window.addEventListener('resize', redimensionar);
    document.addEventListener('visibilitychange', visibilidad);
    return () => {
      parar();
      window.removeEventListener('resize', redimensionar);
      document.removeEventListener('visibilitychange', visibilidad);
    };
  }, [max, ligera, fondoOscuro]);

  return (
    <canvas ref={ref} aria-hidden="true"
      style={{ position: 'fixed', inset: 0, width: '100%', height: '100%', pointerEvents: 'none', zIndex: ligera ? 70 : 0 }} />
  );
}

// ── Decoración fija del Login ──
// Sutil: guirnalda arriba y dos árboles abajo sobre el fondo claro. Festivo/Máximo: fondo burdeos limpio con letrero dorado,
// un árbol decorado abajo a la izquierda, renos abajo a la derecha, dos bolas discretas, pocos destellos y nieve.
const CSS_LOGIN = `
@font-face{font-family:'Great Vibes';src:url(${JSON.stringify(fuenteScript)}) format('truetype');font-display:swap}
@font-face{font-family:'Lobster';src:url(${JSON.stringify(fuenteLetrero)}) format('truetype');font-display:swap}
.nv-gl{position:fixed;top:0;left:0;width:100%;height:48px;z-index:0;pointer-events:none;background:url(${JSON.stringify(imgGuirnalda)}) repeat-x left top/auto 100%}
.nv-arbol{position:fixed;bottom:-4px;width:clamp(120px,12vw,180px);height:auto;pointer-events:none;z-index:0;filter:drop-shadow(0 8px 10px rgba(30,58,138,.16))}
.nv-arbol-i{left:2vw}.nv-arbol-d{right:2vw}
.nv-letrero{margin:44px 0 46px;text-align:center;pointer-events:none;font-family:'Great Vibes',cursive;font-size:clamp(34px,4.2vw,52px);line-height:1.1;color:#C81E33;text-shadow:0 1px 0 #fff,0 2px 0 rgba(233,181,47,.9),0 6px 14px rgba(200,30,51,.25)}
@media (max-width:640px){.nv-gl{height:32px}.nv-arbol{width:78px;bottom:-3px}.nv-arbol-i{left:4px}.nv-arbol-d{right:4px}.nv-letrero{margin:36px 0 42px;font-size:32px;white-space:nowrap}}

/* ── Festivo / Máximo: burdeos ── */
.nv-login{background-color:#5A0F1E !important;background-image:radial-gradient(ellipse at 50% 18%,rgba(190,40,70,.55) 0%,rgba(90,15,30,0) 62%),radial-gradient(ellipse at 50% 120%,rgba(20,0,6,.55) 0%,rgba(20,0,6,0) 60%),url(${JSON.stringify(imgPatron)}) !important;background-size:auto,auto,220px !important}
.nv-login .nv-login-marca h1{color:#fff !important;text-shadow:0 2px 10px rgba(0,0,0,.35)}
.nv-login .nv-login-marca p{color:#F5C84C !important}
.nv-login-pie{color:rgba(255,255,255,.65) !important}
html.nv-festivo .nv-letrero{width:max-content;position:relative;left:50%;transform:translateX(-50%);white-space:nowrap;font-family:'Lobster','Great Vibes',cursive;font-size:clamp(40px,min(5.8vw,10vh),76px);letter-spacing:.5px;margin:30px 0 50px;color:transparent;background:linear-gradient(180deg,#FFF3B0 0%,#F8D257 40%,#E1A21F 72%,#B9770E 100%);-webkit-background-clip:text;background-clip:text;text-shadow:none;filter:drop-shadow(0 2px 0 #4A0A17) drop-shadow(0 3px 0 #4A0A17) drop-shadow(0 6px 12px rgba(0,0,0,.45))}
@media (max-width:640px){html.nv-festivo .nv-letrero{font-size:44px;margin:26px 0 38px}}
.nv-colgante{position:fixed;top:-4px;width:40px;height:auto;pointer-events:none;z-index:0;transform-origin:50% 0;animation:nv-columpio 4.6s ease-in-out infinite}
@keyframes nv-columpio{0%,100%{transform:rotate(-4deg)}50%{transform:rotate(4deg)}}
.nv-chispita{position:fixed;pointer-events:none;z-index:0;color:#FACC15;text-shadow:0 0 6px rgba(250,204,21,.9);animation:nv-titila 2.8s ease-in-out infinite}
.nv-arbol-login{position:fixed;left:3vw;bottom:0;width:clamp(170px,17vw,270px);pointer-events:none;z-index:0;filter:drop-shadow(0 10px 14px rgba(0,0,0,.4))}
.nv-arbol-login img,.nv-muneco-login img{display:block;width:100%;height:auto}
.nv-muneco-login{position:fixed;right:3vw;bottom:0;width:clamp(140px,13vw,210px);pointer-events:none;z-index:0;filter:drop-shadow(0 10px 14px rgba(0,0,0,.4))}
@media (max-width:900px){.nv-colgante{display:none}}
@media (max-width:640px){.nv-arbol-login{width:96px;left:4px}.nv-muneco-login{width:84px;right:4px}}
@media (prefers-reduced-motion: reduce){.nv-colgante,.nv-chispita{animation:none}}
`;
const CHISPITAS = [[10, 18], [24, 8], [47, 12], [78, 9], [91, 24], [60, 5]];

export function DecoracionLogin() {
  const { intensidad } = useNavidad();
  const festivo = intensidad !== 'sutil';
  return (
    <>
      <style>{CSS_LOGIN}</style>
      {festivo ? (
        <>
          <img className="nv-colgante" style={{ left: 'calc(50% - 340px)' }} src={imgBolaRoja} alt="" aria-hidden="true" />
          <img className="nv-colgante" style={{ left: 'calc(50% + 300px)', animationDelay: '-2.3s' }} src={imgBolaDorada} alt="" aria-hidden="true" />
          {CHISPITAS.map(([x, y], i) => <span key={i} className="nv-chispita" aria-hidden="true" style={{ left: `${x}%`, top: `${y}%`, fontSize: 10 + (i % 3) * 4, animationDelay: `${(i * 0.5) % 2.8}s` }}>{'✦'}</span>)}
        </>
      ) : (
        <>
          <div className="nv-gl" aria-hidden="true" />
          <img className="nv-arbol nv-arbol-i" src={imgArbol} alt="" aria-hidden="true" />
          <img className="nv-arbol nv-arbol-d" src={imgArbol} alt="" aria-hidden="true" style={{ transform: 'scaleX(-1)' }} />
        </>
      )}
    </>
  );
}

// Letrero en su propia fila (el Login lo pone entre la parte de arriba y el logo)
export function LetreroNavidad() {
  return <div className="nv-letrero" aria-hidden="true">¡Feliz Navidad!</div>;
}

// ── Pregunta divertida, una vez por temporada y por usuario ──
// Cabecera burdeos con el mensaje de la empresa (el que se configura en el NOC), luego la pregunta y los dos botones.
// No se cierra con Escape ni al hacer clic fuera: hay que elegir (así queda una respuesta guardada).
const CSS_PREGUNTA = `
@font-face{font-family:'Great Vibes';src:url(${JSON.stringify(fuenteScript)}) format('truetype');font-display:swap}
@font-face{font-family:'Lobster';src:url(${JSON.stringify(fuenteLetrero)}) format('truetype');font-display:swap}
@font-face{font-family:'Nunito';font-weight:600;src:url(${JSON.stringify(fuenteCita)}) format('truetype');font-display:swap}
@font-face{font-family:'Dancing Script';font-weight:700;src:url(${JSON.stringify(fuenteFirma)}) format('truetype');font-display:swap}
.nv-preg-fondo{position:fixed;inset:0;z-index:3000;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(40,6,14,.66);animation:nv-pop .25s ease-out}
.nv-preg{position:relative;width:100%;max-width:460px;max-height:calc(100dvh - 24px);overflow:auto;border-radius:22px;background:#fff;box-shadow:0 28px 80px rgba(0,0,0,.5);text-align:center}
.nv-preg-cab{position:relative;overflow:hidden;padding:18px 20px 22px;color:#fff;background:radial-gradient(ellipse at 50% 0%,rgba(200,50,80,.6),rgba(90,15,30,0) 70%),#5A0F1E url(${JSON.stringify(imgPatron)});background-size:auto,220px}
.nv-preg-cab h2{margin:0;font-family:'Lobster','Great Vibes',cursive;font-size:clamp(30px,8vw,40px);font-weight:400;line-height:1.1;color:transparent;background:linear-gradient(180deg,#FFF3B0 0%,#F8D257 45%,#D99A1E 100%);-webkit-background-clip:text;background-clip:text;filter:drop-shadow(0 2px 0 #4A0A17) drop-shadow(0 4px 8px rgba(0,0,0,.4))}
.nv-preg-chisp{position:absolute;color:#FACC15;text-shadow:0 0 6px rgba(250,204,21,.9);animation:nv-titila 2.8s ease-in-out infinite;pointer-events:none}
.nv-preg-papel{position:relative;margin:16px 20px 0;padding:18px 34px 20px;border-radius:14px;background:linear-gradient(180deg,#FFFBF1,#FFF3DC);border:1px solid #E6C77A;box-shadow:0 4px 14px rgba(150,100,20,.14), inset 0 0 0 3px rgba(255,255,255,.7)}
.nv-preg-papel::before,.nv-preg-papel::after{position:absolute;font-family:Georgia,'Times New Roman',serif;font-size:58px;line-height:1;color:#D9A62E;opacity:.85;pointer-events:none}
.nv-preg-papel::before{content:'“';left:8px;top:2px}
.nv-preg-papel::after{content:'”';right:8px;bottom:-26px}
.nv-preg-texto{margin:0;font-family:'Nunito',system-ui,sans-serif;font-style:normal;font-weight:600;font-size:18px;line-height:1.5;color:#5A1424;text-align:center;text-wrap:balance;overflow-wrap:anywhere}
.nv-preg-firma{display:block;margin:8px 0 0;font-size:18px;font-weight:700;font-style:normal;font-family:'Dancing Script','Great Vibes',cursive;line-height:1.1;color:#A8680C;text-align:right;padding-right:30px}
.nv-preg-sep{display:flex;align-items:center;gap:8px;margin:16px 28px 0;color:#D9A62E;font-size:13px}
.nv-preg-sep::before,.nv-preg-sep::after{content:'';flex:1;height:1px;background:linear-gradient(90deg,transparent,#E6C77A,transparent)}
.nv-preg-q{margin:8px 22px 0;font-size:17px;font-weight:800;color:#5A0F1E}
.nv-preg-sub{margin:2px 22px 0;font-size:12px;color:#6B7B8C}
.nv-preg-btns{display:flex;gap:10px;padding:14px 20px 20px}
.nv-preg-btns button{flex:1;display:flex;align-items:center;justify-content:center;gap:8px;min-height:56px;padding:6px 10px;border-radius:14px;font-size:15px;font-weight:800;cursor:pointer;border:2px solid transparent;transition:transform .15s,box-shadow .15s}
.nv-preg-btns button:hover{transform:translateY(-2px)}
.nv-preg-btns button:focus-visible{outline:3px solid #FACC15;outline-offset:2px}
.nv-preg-mini{width:40px;height:40px;flex-shrink:0;overflow:hidden;position:relative}
.nv-preg-mini img{position:absolute;display:block;max-width:none}
.nv-preg-si{background:linear-gradient(180deg,#E8393F,#B91C1C);color:#fff;border-color:#F8D257 !important;box-shadow:0 6px 16px rgba(185,28,28,.35)}
.nv-preg-no{background:#ECFCCB;color:#365314;border-color:#84CC16 !important}
@media (max-width:420px){.nv-preg-btns{flex-direction:column}.nv-preg-btns button{min-height:50px}.nv-preg-cab{padding:14px 16px 18px}.nv-preg-papel{margin:12px 14px 0;padding:16px 28px 12px}.nv-preg-texto{font-size:16px}.nv-preg-q{margin:6px 16px 0;font-size:16px}}
@media (max-height:700px){.nv-preg-cab{padding:10px 16px 12px}.nv-preg-papel{margin-top:10px;padding:12px 30px 10px}.nv-preg-texto{line-height:1.4}.nv-preg-sep{margin-top:10px}.nv-preg-btns{padding:10px 16px 14px}.nv-preg-btns button{min-height:48px}}
@media (prefers-reduced-motion: reduce){.nv-preg-chisp,.nv-preg-fondo{animation:none}}
`;
export function PreguntaNavidad() {
  const { activo, preguntar, mensaje } = useNavidad();
  const { modo, elegir } = useModoNavidad();
  const siRef = useRef(null);
  const visible = activo && preguntar && !modo;
  useEffect(() => { if (visible && siRef.current) siRef.current.focus(); }, [visible]);
  if (!visible) return null;
  return (
    <div className="nv-preg-fondo" role="dialog" aria-modal="true" aria-labelledby="nv-preg-titulo">
      <style>{CSS_PREGUNTA}</style>
      <div className="nv-preg">
        <div className="nv-preg-cab">
          {[[8, 20, 14], [90, 30, 12], [22, 70, 10], [78, 74, 16], [50, 12, 10]].map(([x, y, s], i) => (
            <span key={i} className="nv-preg-chisp" aria-hidden="true" style={{ left: `${x}%`, top: `${y}%`, fontSize: s, animationDelay: `${i * 0.5}s` }}>{'\u2726'}</span>
          ))}
          <h2 id="nv-preg-titulo">¡Felices fiestas!</h2>
        </div>
        {mensaje && (() => {
          const m = String(mensaje).trim().match(/^(.*\S)\s+[—–-]\s+([^—–-]{2,60})$/s);
          const texto = m ? m[1] : String(mensaje).trim();
          const firma = m ? m[2].trim() : '';
          return (
            <figure className="nv-preg-papel" style={{ marginBottom: 0 }}>
              <blockquote className="nv-preg-texto" style={{ margin: 0 }}>{texto}</blockquote>
              {firma && <figcaption className="nv-preg-firma">— {firma}</figcaption>}
            </figure>
          );
        })()}
        <div className="nv-preg-sep" aria-hidden="true">{'\u2726'}</div>
        <p className="nv-preg-q">¿Te gusta la Navidad? 🎄</p>
        <p className="nv-preg-sub">Elige tu modo de la temporada. Puedes cambiarlo desde el menú de tu usuario.</p>
        <div className="nv-preg-btns">
          <button ref={siRef} type="button" className="nv-preg-si" onClick={() => elegir('navidad')}>
            <span className="nv-preg-mini"><img src={SANTAS[0].src} alt="" style={{ width: 60, left: -10, top: -2 }} /></span>¡Sí! 🎅
          </button>
          <button type="button" className="nv-preg-no" onClick={() => elegir('grinch')}>
            <span className="nv-preg-mini"><img src={GRINCHES[0].src} alt="" style={{ width: 58, left: -9, top: -2 }} /></span>No… 😒
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Campanita dorada con lazo rojo (reemplaza a la campana de notificaciones en modo festivo) ──
const CSS_CAMPANA = `
.nv-campana{display:block;transform-origin:50% 8%}
.nv-campana.nv-suena,button:hover .nv-campana{animation:nv-balanceo 1.1s ease-in-out infinite}
@keyframes nv-balanceo{0%,100%{transform:rotate(-12deg)}50%{transform:rotate(12deg)}}
@media (prefers-reduced-motion: reduce){.nv-campana.nv-suena,button:hover .nv-campana{animation:none}}
`;
export function CampanaNavidad({ size = 20, activa = false }) {
  return (
    <>
      <style>{CSS_CAMPANA}</style>
      <svg className={`nv-campana${activa ? ' nv-suena' : ''}`} width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
        <defs>
          <linearGradient id="nv-oro" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#FFE58A" /><stop offset=".55" stopColor="#F2B01E" /><stop offset="1" stopColor="#B9770E" /></linearGradient>
        </defs>
        <path d="M16 3.5c-1.2 0-2 .8-2 1.8-4 1-6 4.4-6 8.6 0 5-1.6 6.6-3 8.4h22c-1.4-1.8-3-3.4-3-8.4 0-4.2-2-7.6-6-8.6 0-1-.8-1.8-2-1.8z" fill="url(#nv-oro)" stroke="#A8680C" strokeWidth=".8" />
        <path d="M10.5 12c.4-2.4 1.8-4 3.6-4.6" stroke="#FFF3C2" strokeWidth="1.4" strokeLinecap="round" fill="none" opacity=".85" />
        <path d="M12.6 24.4a3.4 3.4 0 0 0 6.8 0z" fill="#B9770E" />
        <path d="M16 6.2c-3.4-3.6-6.6-1.2-5.2.6 1 1.2 3.6.8 5.2-.6zm0 0c3.4-3.6 6.6-1.2 5.2.6-1 1.2-3.6.8-5.2-.6z" fill="#DC2626" stroke="#8E1426" strokeWidth=".6" />
        <circle cx="16" cy="6.2" r="1.5" fill="#EF4444" stroke="#8E1426" strokeWidth=".5" />
      </svg>
    </>
  );
}

// ── Cuenta regresiva en la barra superior (hora de Perú) ──
const MS_DIA = 86_400_000;
function textoCuenta(ahora = new Date()) {
  const [a, m, d] = ahora.toLocaleDateString('en-CA', { timeZone: 'America/Lima' }).split('-').map(Number);
  const hoy = Date.UTC(a, m - 1, d);
  if (m === 12 && d === 25) return '¡Feliz Navidad!';
  if (m === 1 && d === 1) return '¡Feliz Año Nuevo!';
  if (m === 12 && d < 25) { const n = Math.round((Date.UTC(a, 11, 25) - hoy) / MS_DIA); return `Faltan ${n} ${n === 1 ? 'día' : 'días'} para Navidad`; }
  if (m === 12) { const n = Math.round((Date.UTC(a + 1, 0, 1) - hoy) / MS_DIA); return `Faltan ${n} ${n === 1 ? 'día' : 'días'} para Año Nuevo`; }
  return 'Felices fiestas';
}
export function CuentaRegresiva() {
  const { activo, intensidad } = useNavidad();
  const { modo } = useModoNavidad();
  if (!activo || intensidad === 'sutil') return null;
  const texto = textoCuenta();
  return (
    <div className="nv-cuenta" aria-hidden="true">
      <style>{`.nv-cuenta{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);display:flex;align-items:center;gap:6px;padding:4px 12px 4px 8px;border-radius:999px;font-size:12px;font-weight:700;color:#7F1D1D;background:linear-gradient(90deg,rgba(220,38,38,.09),rgba(22,163,74,.09));border:1px solid rgba(220,38,38,.2);white-space:nowrap;pointer-events:none}@media (max-width:1180px){.nv-cuenta{display:none}}`}</style>
      <img src={imgArbol} alt="" width="14" />
      {modo === 'grinch' ? texto.replace(/^Faltan (\d+) (días?) para Navidad$/, 'Faltan $1 $2 para que esto termine…').replace('¡Feliz Navidad!', 'Por fin… ¡Navidad! (bah)') : texto}
    </div>
  );
}

// ── Papá Noel de la esquina: al hacer clic dice "Jo, jo, jo" y suelta una lluvia de regalos ──
const CSS_LLUVIA = `
.nv-lluvia{position:fixed;top:-40px;z-index:1500;pointer-events:none;animation:nv-cae 2s linear forwards}
.nv-lluvia.nv-carbon{border-radius:42%;background:#1F2937;box-shadow:inset -3px -3px 0 #0B1220,0 2px 4px rgba(0,0,0,.4)}
@keyframes nv-cae{to{transform:translate3d(var(--dx),calc(100vh + 80px),0) rotate(var(--rot))}}
.nv-globo{position:absolute;right:0;bottom:78px;padding:6px 12px;border-radius:14px;background:#fff;border:1.5px solid #DC2626;color:#B91C1C;font-size:13px;font-weight:800;white-space:nowrap;box-shadow:0 4px 12px rgba(0,0,0,.15);pointer-events:none;animation:nv-pop .25s ease-out}
.nv-globo::after{content:'';position:absolute;right:26px;bottom:-7px;width:10px;height:10px;background:#fff;border-right:1.5px solid #DC2626;border-bottom:1.5px solid #DC2626;transform:rotate(45deg)}
@keyframes nv-pop{from{opacity:0;transform:scale(.6)}to{opacity:1;transform:scale(1)}}
`;
function lluviaDeCarbon() {
  if (prefiereReducir()) return;
  for (let i = 0; i < 16; i++) {
    const el = document.createElement('span');
    el.className = 'nv-lluvia nv-carbon';
    el.style.left = Math.random() * 100 + 'vw';
    const t = 12 + Math.random() * 14;
    el.style.width = t + 'px'; el.style.height = t * 0.85 + 'px';
    el.style.animationDelay = Math.random() * 0.5 + 's';
    el.style.setProperty('--dx', (Math.random() - 0.5) * 120 + 'px');
    el.style.setProperty('--rot', (Math.random() - 0.5) * 540 + 'deg');
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 2800);
  }
}
function lluviaDeRegalos() {
  if (prefiereReducir()) return;
  const imgs = [imgRegalo, imgGalleta, imgEstrella, imgRegalo];
  for (let i = 0; i < 16; i++) {
    const el = document.createElement('img');
    el.src = imgs[i % imgs.length];
    el.className = 'nv-lluvia';
    el.style.left = Math.random() * 100 + 'vw';
    el.style.width = 22 + Math.random() * 18 + 'px';
    el.style.animationDelay = Math.random() * 0.5 + 's';
    el.style.setProperty('--dx', (Math.random() - 0.5) * 120 + 'px');
    el.style.setProperty('--rot', (Math.random() - 0.5) * 540 + 'deg');
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 2800);
  }
}

// ── Árbol al pie del menú lateral, con lucecitas que titilan (solo si hay altura de sobra) ──
const LUCES_ARBOL = [[50, 14], [40, 30], [60, 34], [32, 50], [52, 52], [68, 56], [24, 72], [44, 74], [64, 78], [80, 80], [16, 90], [50, 92]];
const CSS_ARBOL_MENU = `
.nv-arbol-menu{display:block;position:relative;flex-shrink:0;height:78px;margin:2px auto 4px;pointer-events:none}
@media (min-height:880px){.nv-arbol-menu{height:100px}}
.nv-arbol-menu img{height:100%;width:auto;display:block}
.nv-luz{position:absolute;width:9px;height:9px;margin:-4.5px 0 0 -4.5px;border-radius:50%;background:radial-gradient(circle,#fff6c9 0%,#ffd45c 45%,rgba(255,200,80,0) 72%);animation:nv-titila 2.4s ease-in-out infinite}
@keyframes nv-titila{0%,100%{opacity:.25;transform:scale(.7)}50%{opacity:1;transform:scale(1.15)}}
@media (prefers-reduced-motion: reduce){.nv-luz{animation:none;opacity:.7}}
`;
export function ArbolMenu({ colapsado }) {
  const { activo, arbolMenu } = useNavidad();
  if (!activo || !arbolMenu || colapsado) return null;
  return (
    <div className="nv-arbol-menu" aria-hidden="true" style={{ aspectRatio: '300 / 430' }}>
      <style>{CSS_ARBOL_MENU}</style>
      <img src={imgArbol} alt="" />
      {LUCES_ARBOL.map(([x, y], i) => <span key={i} className="nv-luz" style={{ left: `${x}%`, top: `${y}%`, animationDelay: `${(i * 0.37) % 2.4}s` }} />)}
    </div>
  );
}

// ── Esquina inferior derecha ──
// Modo Navidad: un Papá Noel asoma pegado al borde (rota entre varios cada 2 minutos). Modo Grinch: lo mismo con el Grinch.
// Al cambiar de modo hay una escenita corta. Si abajo a la derecha hay botones/enlaces (acciones de una tabla), el personaje se esconde.
const CSS_ESQUINA = `
${CSS_LLUVIA}
.nv-esq-wrap{position:fixed;right:0;bottom:0;width:110px;height:100px;z-index:20;pointer-events:none;zoom:1.82}
.nv-esq{position:absolute;left:0;bottom:0;width:110px;height:100px;overflow:hidden;pointer-events:none;transform:translateY(112%);transition:transform .6s cubic-bezier(.3,1.2,.5,1)}
.nv-esq.nv-visible{transform:translateY(0)}
.nv-esq.nv-clic.nv-visible{cursor:pointer;pointer-events:auto}
.nv-esq img{position:absolute;display:block;max-width:none}
.nv-esq-grinch{transform:translateX(150%)}
.nv-esq-grinch.nv-visible{transform:none;transition-duration:.4s}
.nv-esq-grinch img{width:200px;left:-48px;top:-33px}
/* escena: susto de Papá Noel, el Grinch lo jala fuera de cuadro */
.nv-esq.nv-susto{animation:nv-susto .5s ease-in-out 2}
@keyframes nv-susto{0%,100%{transform:translate(0,0)}25%{transform:translate(-4px,-12px)}50%{transform:translate(4px,0)}75%{transform:translate(-3px,-7px)}}
.nv-esq.nv-jalado{transform:translateX(140%);transition:transform .9s ease-in}
.nv-esq.nv-fuera-der{transform:translateX(150%) !important;transition:transform .8s ease-in}
.nv-esq.nv-baja{transform:translateY(112%) !important}
.nv-globo{position:absolute;right:14px;bottom:104px;padding:2.3px 6.2px;border-radius:8px;background:#fff;border:1.5px solid #DC2626;color:#B91C1C;font-size:6.2px;font-weight:800;white-space:nowrap;box-shadow:0 4px 12px rgba(0,0,0,.15);pointer-events:none;animation:nv-pop .25s ease-out}
.nv-globo::after{content:'';position:absolute;right:26px;bottom:-7px;width:10px;height:10px;background:#fff;border-right:1.5px solid #DC2626;border-bottom:1.5px solid #DC2626;transform:rotate(45deg)}
html.nv-grinch .nv-globo{border-color:#4D7C0F;color:#365314}
html.nv-grinch .nv-globo::after{border-color:#4D7C0F}
@media (max-width:767px){.nv-esq-wrap{zoom:1.035}.nv-globo{font-size:9.1px;padding:3.5px 7px}}
@media (prefers-reduced-motion: reduce){.nv-esq{transition:none}}
`;
const ROTAR_ESQUINA_MS = 60_000;
// Estado de la rotación a nivel de módulo: no se reinicia al navegar ni al remontar el componente
const rot = { inicio: Date.now(), n: 0 };

// ¿Hay algo accionable (botón, enlace, campo) justo debajo de la esquina? Entonces el personaje se esconde para no taparlo.
function esquinaOcupada() {
  const W = window.innerWidth, H = window.innerHeight;
  for (const fx of [14, 55, 96]) {
    for (const fy of [12, 50, 88]) {
      const els = document.elementsFromPoint(W - fx, H - fy);
      for (const el of els) {
        if (el.closest && el.closest('.nv-esq-wrap')) continue;
        if (el.closest && el.closest('button, a, input, select, textarea, label, [role="button"], [role="tab"], [role="switch"]')) return true;
      }
    }
  }
  return false;
}

export function PapaEsquina() {
  const { activo, papaEsquina, intensidad } = useNavidad();
  const { modo } = useModoNavidad();
  const esGrinch = modo === 'grinch';
  // fase: qué se ve ahora → 'santa' | 'susto' | 'jala1' | 'jala2' | 'grinchSanta' | 'sale'
  const [fase, setFase] = useState(esGrinch ? 'grinchSanta' : 'santa');
  const [dicho, setDicho] = useState(null);
  const [vuelta, setVuelta] = useState(rot.n);   // cuántas rotaciones van (compartido por módulo)
  const iS = vuelta % SANTAS.length, iG = vuelta % GRINCHES.length;
  const [bajado, setBajado] = useState(false);   // transición entre personajes
  const [ocupada, setOcupada] = useState(false); // hay botones debajo
  const previo = useRef(esGrinch);
  useEffect(() => {
    if (previo.current === esGrinch) return undefined;
    previo.current = esGrinch;
    if (prefiereReducir()) { setFase(esGrinch ? 'grinchSanta' : 'santa'); return undefined; }
    const t = [];
    const paso = (ms, fn) => t.push(setTimeout(fn, ms));
    if (esGrinch) {
      // 1) Papá Noel se asusta  2) entra el Grinch y lo jala  3) el Grinch reaparece
      setFase('susto'); setDicho({ n: Date.now(), texto: '¡¿Eh?!' });
      paso(1100, () => { setDicho(null); setFase('jala1'); });
      paso(1650, () => setFase('jala2'));
      paso(2900, () => setFase('grinchSanta'));
    } else {
      setFase('sale');
      paso(900, () => setFase('santa'));
    }
    return () => t.forEach(clearTimeout);
  }, [esGrinch]);
  // cada 2 minutos baja el personaje, se cambia por otro y vuelve a subir (vale para Papá Noel y para el Grinch)
  useEffect(() => {
    if (!activo || !papaEsquina) return undefined;
    setVuelta(rot.n);
    let t2 = 0;
    const t = setInterval(() => {
      if (document.hidden) return;
      const toca = Math.floor((Date.now() - rot.inicio) / ROTAR_ESQUINA_MS);
      if (toca <= rot.n) return;
      rot.n = toca;
      setBajado(true);
      t2 = setTimeout(() => { setVuelta(rot.n); setBajado(false); }, 750);
    }, 4000);
    return () => { clearInterval(t); clearTimeout(t2); };
  }, [activo, papaEsquina]);
  // vigila si abajo a la derecha hay botones o enlaces
  useEffect(() => {
    if (!activo || !papaEsquina) return undefined;
    const revisar = () => setOcupada(esquinaOcupada());
    revisar();
    const t = setInterval(revisar, 1200);
    window.addEventListener('scroll', revisar, true);
    window.addEventListener('resize', revisar);
    return () => { clearInterval(t); window.removeEventListener('scroll', revisar, true); window.removeEventListener('resize', revisar); };
  }, [activo, papaEsquina]);
  useEffect(() => {
    if (!dicho) return undefined;
    const t = setTimeout(() => setDicho(null), 2400);
    return () => clearTimeout(t);
  }, [dicho]);
  if (!activo || !papaEsquina) return null;
  const clic = intensidad !== 'sutil';
  const hablar = (texto, lluvia) => { setDicho({ n: Date.now(), texto }); lluvia(); };
  const santaVisible = fase === 'santa' || fase === 'susto' || fase === 'jala1';
  const oculto = bajado || ocupada ? ' nv-baja' : '';
  const s = SANTAS[iS], g = GRINCHES[iG];
  return (
    <div className="nv-esq-wrap" aria-hidden="true">
      <style>{CSS_ESQUINA}</style>
      {dicho && !ocupada && <div className="nv-globo" key={dicho.n}>{dicho.texto}</div>}
      <div className={`nv-esq nv-esq-santa${santaVisible ? ' nv-visible' : ''}${fase === 'susto' ? ' nv-susto' : ''}${fase === 'jala2' ? ' nv-jalado' : ''}${clic ? ' nv-clic' : ''}${oculto}`}
        onClick={clic ? () => hablar('¡Jo, jo, jo!', lluviaDeRegalos) : undefined}>
        <img src={s.src} alt="" style={{ width: s.w, left: s.left, top: s.top }} />
      </div>
      <div className={`nv-esq nv-esq-grinch${fase === 'jala1' ? ' nv-visible' : ''}`}>
        <img src={gifGrinch} alt="" />
      </div>
      <div className={`nv-esq nv-esq-gsanta${fase === 'grinchSanta' ? ' nv-visible' : ''}${fase === 'sale' ? ' nv-fuera-der' : ''}${clic ? ' nv-clic' : ''}${oculto}`}
        onClick={clic ? () => hablar('¡Ahora la Navidad es mía! 😈', lluviaDeCarbon) : undefined}>
        <img src={g.src} alt="" style={{ width: g.w, left: g.left, top: g.top }} />
      </div>
    </div>
  );
}

// ── Tarjeta de saludo (presentacional; también sirve de vista previa) ──
export function SaludoNavidad({ nombre, mensaje, onCerrar }) {
  const { modo } = useModoNavidad();
  return (
    <div className="nv-saludo" style={{
      position: 'relative', overflow: 'hidden',
      display: 'flex', alignItems: 'flex-start', gap: 10,
      padding: '10px 12px 10px 14px', marginBottom: 14, borderRadius: 12,
      background: 'linear-gradient(90deg, rgba(220,38,38,0.08), rgba(22,163,74,0.08))',
      border: '1px solid rgba(220,38,38,0.22)',
    }}>
      <img src={imgArbol} alt="" aria-hidden="true" width="24" style={{ flexShrink: 0, marginTop: 1 }} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--txt)' }}>
          {modo === 'grinch' ? 'Bah, fiestas' : 'Felices fiestas'}{nombre ? `, ${nombre}` : ''}
        </div>
        {mensaje && (
          <div style={{ fontSize: 12, color: 'var(--txt-3)', marginTop: 2, lineHeight: 1.4, overflowWrap: 'anywhere' }}>{mensaje}</div>
        )}
      </div>
      {onCerrar && (
        <button type="button" onClick={onCerrar} aria-label="Cerrar saludo"
          style={{ flexShrink: 0, width: 26, height: 26, display: 'flex', alignItems: 'center', justifyContent: 'center',
            background: 'transparent', border: 'none', borderRadius: 6, cursor: 'pointer', color: 'var(--txt-3)' }}>
          <X size={15} />
        </button>
      )}
    </div>
  );
}

const hoyLocal = () => new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD
const claveCierre = (id) => `navidad_saludo_${id}`;

// Saludo del Dashboard: el usuario lo cierra y vuelve al día siguiente
export function TarjetaNavidad() {
  const { activo, mensaje } = useNavidad();
  const usuario = useAuthStore(s => s.usuario);
  const [cerrada, setCerrada] = useState(() => {
    try { return localStorage.getItem(claveCierre(usuario?.id)) === hoyLocal(); } catch { return false; }
  });
  if (!activo || cerrada) return null;
  const nombre = String(usuario?.nombre || '').trim().split(/\s+/)[0];
  const cerrar = () => {
    try { localStorage.setItem(claveCierre(usuario?.id), hoyLocal()); } catch { /* sin almacenamiento */ }
    setCerrada(true);
  };
  return <SaludoNavidad nombre={nombre} mensaje={mensaje} onCerrar={cerrar} />;
}

// ── Pasadas animadas con GIFs: trineo, reno al galope, Papá Noel esquiando en diagonal, regalos y muñeco (en modo Grinch: el Grinch huyendo con el saco) ──
// Regla: el sprite SIEMPRE mira hacia donde avanza. MIRA_DER = hacia dónde mira el dibujo original.
const PRIMERA_PASADA_MS = 15_000;
const VARIANTES = ['trineo', 'reno', 'esqui', 'regalos', 'muneco'];
const VARIANTES_GRINCH = ['grinch'];
const MIRA_DER = { trineo: true, reno: false, esqui: true, grinch: false, muneco: false, regalos: false };
// 'esqui' baja en diagonal: sin invertir va de arriba-izquierda a abajo-derecha; las demás van de derecha a izquierda (y al invertir, al revés)
const haciaDerecha = (tipo, inv) => (tipo === 'esqui' ? !inv : inv);

const CSS_PAPA_NOEL = `
.pn-vuelo{position:fixed;left:0;z-index:80;pointer-events:none;will-change:transform;font-size:56px}
.pn-trineo{top:74px;width:3.5em;height:1.75em;animation:pn-cruce 9000ms linear forwards}
.pn-reno{bottom:6px;font-size:100px;width:1.7em;height:1.6em;animation:pn-cruce 9000ms linear forwards}
.pn-esqui{top:0;font-size:100px;width:1.7em;height:1.3em;animation:pn-diag 7500ms linear forwards}
.pn-grinch{bottom:4px;font-size:100px;width:1.7em;height:1.7em;animation:pn-cruce 8000ms linear forwards}
.pn-muneco{bottom:4px;width:1em;height:1.1em;font-size:56px;animation:pn-cruce 14000ms linear forwards}
.pn-regalos{bottom:8px;width:3.2em;height:.9em;font-size:48px;animation:pn-cruce 11000ms linear forwards}
.pn-vuelo.pn-inv{animation-name:pn-cruce-inv}
.pn-vuelo.pn-esqui.pn-inv{animation-name:pn-diag-inv}
.pn-onda{position:relative;width:100%;height:100%}
.pn-trineo .pn-onda{animation:pn-onda 2.6s ease-in-out infinite}
.pn-muneco .pn-onda{animation:pn-mece 1.1s ease-in-out infinite alternate;transform-origin:50% 100%}
.pn-flip .pn-giro{transform:scaleX(-1)}
.pn-giro{position:absolute;inset:0}
.pn-giro img{position:absolute;display:block;max-width:none}
.pn-regalos .pn-giro img{animation:pn-salto .6s ease-in-out infinite alternate}
.pn-rastro{position:fixed;z-index:79;pointer-events:none;line-height:1;margin:-6px 0 0 -6px;animation:pn-rastro .9s ease-out forwards}
.pn-rastro.oro{color:#FACC15;text-shadow:0 0 5px rgba(245,158,11,.9)}
.pn-rastro.copo{color:#fff;text-shadow:0 0 3px #3B82F6,0 0 7px #93C5FD}
.pn-rastro.verde{color:#84CC16;text-shadow:0 0 5px rgba(77,124,15,.9)}
@keyframes pn-rastro{from{opacity:1;transform:translate(0,0) scale(1) rotate(0)}to{opacity:0;transform:translate(var(--dx),var(--dy)) scale(.3) rotate(160deg)}}
@keyframes pn-cruce{from{transform:translate3d(100vw,0,0)}to{transform:translate3d(-4em,0,0)}}
@keyframes pn-cruce-inv{from{transform:translate3d(-4em,0,0)}to{transform:translate3d(100vw,0,0)}}
@keyframes pn-diag{from{transform:translate3d(-1.8em,-1.4em,0)}to{transform:translate3d(100vw,calc(100vh + .2em),0)}}
@keyframes pn-diag-inv{from{transform:translate3d(100vw,-1.4em,0)}to{transform:translate3d(-1.8em,calc(100vh + .2em),0)}}
@keyframes pn-onda{0%,100%{transform:translateY(0)}50%{transform:translateY(-14px)}}
@keyframes pn-salto{from{transform:translateY(0) rotate(-4deg)}to{transform:translateY(-12px) rotate(4deg)}}
@keyframes pn-mece{from{transform:rotate(-6deg)}to{transform:rotate(6deg)}}
@media (max-width:640px){.pn-trineo{font-size:42px;top:66px}.pn-reno{font-size:70px}.pn-esqui{font-size:70px}.pn-grinch{font-size:70px}.pn-muneco{font-size:44px}.pn-regalos{font-size:38px}}
`;

// Destellos, estrellitas y copos detrás de lo que cruza (compartido por pasadas del panel)
// haciaDer: true si lo que cruza avanza hacia la derecha (la estela queda a su izquierda)
export function emitirRastro(el, haciaDer, verde = false) {
  if (!el || document.hidden) return;
  const r = el.getBoundingClientRect();
  if (r.right < 0 || r.left > window.innerWidth || r.bottom < 0 || r.top > window.innerHeight) return;
  for (let k = 0; k < 2; k++) {
    const p = document.createElement('span');
    const copo = !verde && Math.random() > 0.55;
    p.className = `pn-rastro ${verde ? 'verde' : copo ? 'copo' : 'oro'}`;
    p.textContent = copo ? '❄' : (Math.random() > 0.5 ? '✦' : '★');
    p.style.left = (haciaDer ? r.left + 10 : r.right - 10) + 'px';
    p.style.top = (r.top + r.height * (0.25 + Math.random() * 0.6)) + 'px';
    p.style.fontSize = 9 + Math.random() * 10 + 'px';
    p.style.setProperty('--dx', (haciaDer ? -1 : 1) * (20 + Math.random() * 50) + 'px');
    p.style.setProperty('--dy', (Math.random() * 40 - 10) + 'px');
    document.body.appendChild(p);
    setTimeout(() => p.remove(), 1000);
  }
}

function DibujoPasada({ tipo }) {
  if (tipo === 'trineo') return <div className="pn-giro"><img src={gifTrineo} alt="" style={{ left: 0, top: '-.9em', width: '3.5em', height: '3.5em' }} /></div>;
  if (tipo === 'reno') return <div className="pn-giro"><img src={gifReno} alt="" style={{ left: 0, top: 0, width: '1.7em', height: 'auto' }} /></div>;
  if (tipo === 'esqui') return <div className="pn-giro"><img src={gifEsqui} alt="" style={{ left: 0, top: 0, width: '1.7em', height: 'auto' }} /></div>;
  if (tipo === 'grinch') return <div className="pn-giro"><img src={gifGrinchSaco} alt="" style={{ left: 0, top: 0, width: '1.7em', height: '1.7em' }} /></div>;
  if (tipo === 'muneco') return <div className="pn-giro"><img src={imgMuneco} alt="" style={{ left: 0, top: 0, height: '1.1em', width: 'auto' }} /></div>;
  return (
    <div className="pn-giro">
      {[0, 1, 2, 3].map(i => (
        <img key={i} src={i % 2 ? imgGalleta : imgRegalo} alt="" style={{ left: `${i * 0.78}em`, top: `${(i % 2) * 0.1}em`, height: i % 2 ? '.8em' : '.7em', width: 'auto', animationDelay: `${i * 0.15}s` }} />
      ))}
    </div>
  );
}

// minutos: cada cuánto pasa (null = sin programación). disparo: sube de número para forzar una pasada (vista previa).
// variante: 'trineo' | 'reno' | 'esqui' | 'regalos' | 'muneco' | 'grinch' fuerza el tipo; si no, se elige al azar en cada pasada.
// forzarInv: true/false fuerza la dirección (para pruebas); si no, alterna.
export function PapaNoel({ minutos = 5, disparo = 0, variante = '', forzarInv }) {
  const { modo } = useModoNavidad();
  const [pasada, setPasada] = useState(null); // { id, inv, tipo } mientras cruza
  const cuenta = useRef(0);
  const caja = useRef(null);
  const fuerza = useRef({ variante, forzarInv });
  fuerza.current = { variante, forzarInv };
  const lista = modo === 'grinch' ? VARIANTES_GRINCH : VARIANTES;

  const lanzar = () => {
    cuenta.current += 1;
    const { variante: v, forzarInv: fi } = fuerza.current;
    const tipo = [...VARIANTES, ...VARIANTES_GRINCH].includes(v) ? v : lista[Math.floor(Math.random() * lista.length)];
    setPasada({ id: cuenta.current, inv: typeof fi === 'boolean' ? fi : cuenta.current % 2 === 0, tipo });
  };
  const lanzarRef = useRef(lanzar);
  lanzarRef.current = lanzar;

  useEffect(() => {
    if (!minutos) return undefined;
    if (prefiereReducir()) return undefined;
    let timer = 0, pendiente = false;
    const programar = (ms) => { timer = setTimeout(intentar, ms); };
    const intentar = () => {
      if (document.hidden) { pendiente = true; return; }
      pendiente = false;
      lanzarRef.current();
      programar(minutos * 60_000);
    };
    const visible = () => { if (!document.hidden && pendiente) intentar(); };
    programar(PRIMERA_PASADA_MS);
    document.addEventListener('visibilitychange', visible);
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', visible); };
  }, [minutos]);

  useEffect(() => { if (disparo > 0) lanzarRef.current(); }, [disparo]);

  // Estela mientras dura la pasada (un solo intervalo; se detiene si la pestaña no se ve)
  const idPasada = pasada && pasada.id;
  useEffect(() => {
    if (!idPasada || prefiereReducir() || !pasada || ['muneco', 'regalos'].includes(pasada.tipo)) return undefined;
    const { inv, tipo } = pasada;
    const t = setInterval(() => emitirRastro(caja.current, haciaDerecha(tipo, inv), tipo === 'grinch'), 70);
    return () => clearInterval(t);
  }, [idPasada]);

  if (!pasada) return null;
  const flip = MIRA_DER[pasada.tipo] !== haciaDerecha(pasada.tipo, pasada.inv);
  return createPortal(
    <>
      <style>{CSS_PAPA_NOEL}</style>
      <div key={pasada.id} ref={caja} className={`pn-vuelo pn-${pasada.tipo}${pasada.inv ? ' pn-inv' : ''}${flip ? ' pn-flip' : ''}`} data-flip={flip ? '1' : '0'} aria-hidden="true"
        onAnimationEnd={(e) => { if (e.target === e.currentTarget) setPasada(null); }}>
        <div className="pn-onda"><DibujoPasada tipo={pasada.tipo} /></div>
      </div>
    </>,
    document.body
  );
}
