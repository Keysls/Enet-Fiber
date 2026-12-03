import { useCallback } from 'react';
import { useQuery } from '@tanstack/react-query';
import { onusInventarioApi as onusApi } from '../services/api';
import { validarCodigoOnu } from '../utils/codigoOnu';

// Reglas activas del código PON. Si el backend no las tiene (404, sin red) devuelve null:
// la pantalla no valida en vivo y deja que el backend decida.
export function useReglasOnu() {
  const q = useQuery({
    queryKey: ['onu-reglas'],
    queryFn: () => onusApi.reglas().then(r => r.data),
    staleTime: 5 * 60 * 1000,
    retry: false,
  });
  return Array.isArray(q.data) && q.data.length > 0 ? q.data : null;
}

// Devuelve una función (valor) => resultado de validar, o null si no hay reglas.
export function useValidadorOnu(productoId) {
  const reglas = useReglasOnu();
  return useCallback(
    (valor) => (reglas ? validarCodigoOnu(valor, reglas, { productoId: productoId ? Number(productoId) : null }) : null),
    [reglas, productoId],
  );
}
