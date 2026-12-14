import React, { useState, useEffect } from 'react';
import Sidebar from './Sidebar';
import Topbar from './Topbar';
import AvisoAlertasOlt from './AvisoAlertasOlt';
import { useNavidadClase, useNavidad } from '../../hooks/useNavidad';
import { PapaNoel, PapaEsquina, Nieve, Segura, PreguntaNavidad } from '../Navidad';

const BREAKPOINT_MOVIL  = 1024;
const SIDEBAR_EXPANDIDO = 224;
const SIDEBAR_COLAPSADO = 64;

export default function Layout({ children }) {
  useNavidadClase();
  const { activo: navidad, papaNoel, papaNoelMinutos, nieveInterior } = useNavidad();
  const [esMovil, setEsMovil] = useState(
    typeof window !== 'undefined' && window.innerWidth < BREAKPOINT_MOVIL
  );
  const [sidebarAbierto, setSidebarAbierto] = useState(false);
  const [colapsado, setColapsado]           = useState(false);

  useEffect(() => {
    const onResize = () => {
      const movil = window.innerWidth < BREAKPOINT_MOVIL;
      setEsMovil(movil);
      if (!movil) setSidebarAbierto(false);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const anchoSidebar = esMovil ? 0
    : colapsado ? SIDEBAR_COLAPSADO
    : SIDEBAR_EXPANDIDO;

  return (
    <div style={{ display: 'flex', minHeight: '100vh' }}>
      <Sidebar
        esMovil={esMovil}
        abierto={sidebarAbierto}
        colapsado={colapsado && !esMovil}
        onCerrar={() => setSidebarAbierto(false)}
      />
      <Topbar
        esMovil={esMovil}
        colapsado={colapsado}
        anchoSidebar={anchoSidebar}
        onMenuToggle={() => setSidebarAbierto(v => !v)}
        onColapsarToggle={() => setColapsado(v => !v)}
      />
      <main style={{
        marginLeft: anchoSidebar,
        flex:       1,
        minHeight:  '100vh',
        paddingTop: 56,
        background: 'var(--bg)',
        overflow:   'auto',
        transition: 'margin-left .2s ease',
      }}>
        {children}
      </main>
      <AvisoAlertasOlt />
      <Segura>{navidad && nieveInterior && <Nieve ligera />}</Segura>
      <Segura><PapaEsquina /></Segura>
      <Segura><PreguntaNavidad /></Segura>
      <Segura>{navidad && papaNoel && <PapaNoel minutos={papaNoelMinutos} />}</Segura>
    </div>
  );
}