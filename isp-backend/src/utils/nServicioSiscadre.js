// Número de orden (nServicio) que se guarda para una orden importada de Siscadre.
//
// El código completo de Siscadre es largo (ej. 'S0010040022427': agencia + correlativo)
// y la BD solo exige que (nServicio, sedeId) sea único. Históricamente nServicio eran
// los últimos 4 dígitos (igual que el Excel), pero dos órdenes con distinta agencia
// (001004 / 001013) o cuando la numeración da la vuelta pueden compartir esos 4 dígitos.
// Para no perderlas se prueba con 4, luego 5, 6… dígitos hasta hallar uno libre.
//
// Funciones puras (sin BD) salvo elegirNServicio, que recibe prisma por parámetro.

// Parte numérica sobre la que se trabaja: los dígitos FINALES del código
// (se ignora cualquier prefijo de letras, ej. 'S' o 'ORD-').
// Si el código no termina en dígitos se usan todos los dígitos que tenga;
// si no tiene ninguno, el código entero (caso degenerado, un único candidato).
function digitosFinales(codigoCompleto) {
  const codigo = String(codigoCompleto ?? '').trim();
  const m = codigo.match(/\d+$/);
  if (m) return m[0];
  const todos = codigo.replace(/\D/g, '');
  return todos || codigo;
}

// Candidatos de nServicio, del preferido al menos preferido, sin duplicados:
//   1. los últimos 4 dígitos (el comportamiento histórico, siempre primero);
//   2. los últimos 5, 6, 7… dígitos, SALTANDO los que empiezan por '0'
//      (añadir solo ceros a la izquierda daría un número "raro" como '022427'
//      que se confunde con el anterior al leerlo);
//   3. al final, la parte numérica completa (aunque empiece por 0): es el
//      último recurso y, siendo el código completo, es único por naturaleza.
// Si la parte numérica tiene 4 dígitos o menos, el único candidato es ella misma.
// Ej.: 'S0010040022427' → ['2427','22427','40022427','10040022427','0010040022427']
function candidatosNServicio(codigoCompleto) {
  const d = digitosFinales(codigoCompleto);
  if (d.length <= 4) return [d];
  const lista = [d.slice(-4)];
  for (let n = 5; n < d.length; n++) {
    const c = d.slice(-n);
    if (c[0] !== '0') lista.push(c);
  }
  lista.push(d);
  return [...new Set(lista)];
}

// Elige el primer candidato libre para (nServicio, sedeId).
// La unicidad cuenta TODAS las órdenes de la sede, no solo las de Siscadre.
// Devuelve:
//   { existe: true, id }   → ya hay una orden con ese codigoSiscadre (es la misma; no crear),
//                            o una orden vieja cargada por Excel (sin codigoSiscadre) con el
//                            mismo contrato (y mismo tipoOrden si ambos lo tienen)
//   { nServicio }          → número libre para crear
//   { agotado: true }      → todos los candidatos ocupados por otras órdenes
// `omitir`: candidatos ya intentados (p. ej. tras un P2002 por carrera entre procesos).
// `contrato` / `tipoOrden` (opcionales): datos de la orden entrante para reconocer como "la misma"
// a una orden vieja de Excel (codigoSiscadre NULL) y no duplicarla saltando a un candidato más largo.
async function elegirNServicio(prisma, codigoCompleto, sedeId, { omitir = [], contrato, tipoOrden } = {}) {
  const contratoEntrante = String(contrato ?? '').trim();
  for (const nServicio of candidatosNServicio(codigoCompleto)) {
    if (omitir.includes(nServicio)) continue;
    const ocupada = await prisma.ordenServicio.findUnique({
      where: { nServicio_sedeId: { nServicio, sedeId } },
      select: { id: true, codigoSiscadre: true, contrato: true, tipoOrden: true },
    });
    if (!ocupada) return { nServicio };
    if (ocupada.codigoSiscadre === codigoCompleto) return { existe: true, id: ocupada.id };
    // Orden vieja de Excel sin código Siscadre: misma orden si coincide el contrato
    // (y el tipo de orden cuando ambos lados lo traen).
    if (
      ocupada.codigoSiscadre == null &&
      contratoEntrante &&
      String(ocupada.contrato ?? '').trim() === contratoEntrante &&
      (!tipoOrden || !ocupada.tipoOrden || ocupada.tipoOrden === tipoOrden)
    ) return { existe: true, id: ocupada.id };
  }
  return { agotado: true };
}

module.exports = { candidatosNServicio, elegirNServicio, digitosFinales };
