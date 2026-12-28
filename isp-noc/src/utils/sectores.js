// Agrupa una lista por sector (ordenado por orden y luego nombre).
// getSector(item) debe devolver {id, nombre, orden} o null.
export const SIN_SECTOR = { id: null, nombre: 'Sin sector', orden: 999 };

export function agruparPorSector(items = [], getSector = (i) => i.sector) {
  const mapa = new Map();
  for (const it of items) {
    const sec = getSector(it) || SIN_SECTOR;
    const key = sec.id ?? 'none';
    if (!mapa.has(key)) mapa.set(key, { sector: sec, items: [] });
    mapa.get(key).items.push(it);
  }
  return [...mapa.values()].sort((a, b) =>
    (a.sector.orden ?? 999) - (b.sector.orden ?? 999) ||
    String(a.sector.nombre).localeCompare(String(b.sector.nombre), 'es'));
}
