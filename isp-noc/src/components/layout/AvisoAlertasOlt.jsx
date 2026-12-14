import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { monitoreoApi } from '../../services/api';
import { useResumenAlertasOlt } from '../../hooks/useResumenAlertasOlt';

// Avisa con un toast cuando aumentan las alertas de OLT sin ver. No dibuja nada.
export default function AvisoAlertasOlt() {
  const { data } = useResumenAlertasOlt();
  const navigate = useNavigate();
  const previo = useRef(null);

  useEffect(() => {
    if (!data) return;
    const antes = previo.current;
    previo.current = data.sinVer;
    if (antes == null || data.sinVer <= antes) return;
    monitoreoApi.alertas({ estado: 'activas', pageSize: 1 })
      .then(r => r.data.items?.[0]?.mensaje)
      .catch(() => null)
      .then(msg => {
        toast((t) => (
          <span style={{ cursor: 'pointer' }} onClick={() => { toast.dismiss(t.id); navigate('/alertas-olt'); }}>
            <strong>Nueva alerta OLT:</strong> {msg || 'hay alertas sin ver'}
            <span style={{ display: 'block', fontSize: 11, textDecoration: 'underline', marginTop: 2 }}>Ver alertas</span>
          </span>
        ), { duration: 10000, icon: '🚨' });
      });
  }, [data, navigate]);

  return null;
}
