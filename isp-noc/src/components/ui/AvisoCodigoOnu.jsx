import React from 'react';
import { useReglasOnu, useValidadorOnu } from '../../hooks/useReglasOnu';
import { reglasDeAlcance, mensajeRegla } from '../../utils/codigoOnu';

// Validación del código PON de una ONU (reglas por modelo). null = no hay reglas cargadas; si el modelo no tiene reglas vinculadas, valida siempre (solo normaliza).
export function useValidarCodigoOnu(valor, productoId) {
  const validar = useValidadorOnu(productoId);
  return validar(valor);
}

// Debajo de un input de código:
//  - sin valor: muestra el formato esperado del modelo elegido (si hay modelo)
//  - con valor: verde si cumple, rojo con el mensaje si no; botón para usar la sugerencia
//  - soloFormato: solo la línea del formato esperado
export function AvisoCodigoOnu({ valor = '', productoId, compacto = false, soloFormato = false, onUsar }) {
  const reglas = useReglasOnu();
  const v = useValidarCodigoOnu(valor, productoId);
  if (!reglas) return null;

  const caja = { fontSize: 11, lineHeight: 1.4, ...(compacto ? { flexBasis: '100%', paddingLeft: 28 } : { paddingLeft: 2, marginTop: 2 }) };

  if (soloFormato || !String(valor).trim()) {
    if (!productoId) return null;
    const { alcance, vinculadas } = reglasDeAlcance(reglas, Number(productoId));
    if (!vinculadas || !alcance.length) return null;
    return <div style={{ ...caja, color: 'var(--txt-3)' }}>Formato esperado: {alcance.map(mensajeRegla).join(' · ')}</div>;
  }
  if (!v) return null;
  if (v.valido) {
    // Modelo sin reglas vinculadas: no hay formato que avisar, solo se normaliza
    if (!v.regla) return null;
    return (
      <div style={{ ...caja, color: '#0F6E56' }}>
        ✓ {v.convertido ? `Convertido a ${v.normalizado}` : (v.regla?.nombre || 'Válido')}
      </div>
    );
  }
  return (
    <div style={{ ...caja, color: 'var(--red)' }}>
      ✕ {v.error}
      {v.sugerencia && onUsar && (
        <button type="button" onClick={() => onUsar(v.sugerencia)}
          style={{ marginLeft: 8, fontSize: 11, padding: '1px 8px', borderRadius: 6, border: '0.5px solid var(--red)', background: 'none', color: 'var(--red)', cursor: 'pointer' }}>
          Usar {v.sugerencia}
        </button>
      )}
    </div>
  );
}
