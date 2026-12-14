import { useQuery } from '@tanstack/react-query';
import { monitoreoApi } from '../services/api';
import { useAuthStore } from '../store/auth.store';

// Resumen de alertas de OLT (consulta al backend propio, no a la OLT). Solo SUPERADMIN y OPERADOR_NOC.
export function useResumenAlertasOlt() {
  const rol = useAuthStore(s => s.usuario?.rol);
  const permitido = ['SUPERADMIN', 'OPERADOR_NOC'].includes(rol);
  return useQuery({
    queryKey: ['monitoreo-resumen'],
    enabled: permitido,
    refetchInterval: 60000,
    retry: false,
    queryFn: () => monitoreoApi.resumen().then(r => r.data),
  });
}
