// Lógica pura de la búsqueda de logs (sin BD): se prueba en test/logs.test.js.

const Q_MAX = 100;

// Texto libre del buscador: recorta espacios, junta espacios repetidos y limita el largo.
function normalizarQ(q) {
  if (q == null) return '';
  const s = String(Array.isArray(q) ? q[0] : q).replace(/\s+/g, ' ').trim();
  return s.slice(0, Q_MAX).trim();
}

// Escapa \, % y _ para usarlo dentro de un LIKE/ILIKE (escape por defecto de Postgres: \).
function escaparLike(texto) {
  return String(texto).replace(/[\\%_]/g, (c) => '\\' + c);
}

// Patrón "contiene" listo para ILIKE ('%texto%' con el texto escapado).
function patronContiene(texto) {
  return `%${escaparLike(texto)}%`;
}

// ?accion=A,B,C → lista exacta ['A','B','C'] (sin vacíos ni repetidos, máx 50).
// Un solo texto sin coma NO es lista: sigue siendo "contiene" (compatibilidad).
function parsearAcciones(valor) {
  if (valor == null) return { lista: [], contiene: '' };
  const s = String(Array.isArray(valor) ? valor.join(',') : valor).trim();
  if (!s) return { lista: [], contiene: '' };
  if (!s.includes(',')) return { lista: [], contiene: s.slice(0, 100) };
  const lista = [...new Set(s.split(',').map((x) => x.trim()).filter(Boolean))].slice(0, 50);
  return { lista, contiene: '' };
}

// Celda de CSV: comillas dobles escapadas y protección contra fórmulas de Excel.
function celdaCsv(valor) {
  if (valor == null) return '';
  let s = typeof valor === 'object' ? JSON.stringify(valor) : String(valor);
  if (/^[=@\t\r]/.test(s)) s = "'" + s;
  return /[",\r\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

// Fecha en hora de Perú (UTC-5): "YYYY-MM-DD HH:mm:ss"
function fechaPeruTexto(fecha) {
  if (!fecha) return '';
  const d = new Date(new Date(fecha).getTime() - 5 * 3600_000);
  return d.toISOString().slice(0, 19).replace('T', ' ');
}

module.exports = { Q_MAX, normalizarQ, escaparLike, patronContiene, parsearAcciones, celdaCsv, fechaPeruTexto };
