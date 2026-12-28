import React from 'react';
import { agruparPorSector } from '../utils/sectores';

// <option>s de sedes agrupadas por sector (<optgroup>). Si ninguna sede trae sector, lista plana.
export default function OpcionesSedes({ sedes = [], etiqueta = (s) => s.nombre }) {
  if (!sedes.some(s => s.sector)) {
    return sedes.map(s => <option key={s.id} value={s.id}>{etiqueta(s)}</option>);
  }
  return agruparPorSector(sedes, s => s.sector).map(g => (
    <optgroup key={g.sector.id ?? 'none'} label={g.sector.nombre}>
      {g.items.map(s => <option key={s.id} value={s.id}>{etiqueta(s)}</option>)}
    </optgroup>
  ));
}
