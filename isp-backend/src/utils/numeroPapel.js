// Siscadre imprime en el papel un número = correlativo + desfase de la agencia.
// codigo_siscadre = 'S' + agencia (6 dígitos) + correlativo (7 dígitos con ceros).
// Aquí se agregan otras agencias cuando se confirme su desfase.
const DESFASE_PAPEL = { '001004': 35606, '001013': 2126 };

// Dado lo que escribió el usuario (número del papel), devuelve los códigos
// Siscadre posibles (uno por agencia). Si no es solo dígitos, devuelve [].
function codigosPorNumeroPapel(texto) {
  const t = String(texto ?? '').trim();
  if (!/^\d{1,9}$/.test(t)) return [];
  const n = Number(t);
  const codigos = [];
  for (const [agencia, desfase] of Object.entries(DESFASE_PAPEL)) {
    const correlativo = n - desfase;
    if (correlativo > 0) codigos.push('S' + agencia + String(correlativo).padStart(7, '0'));
  }
  return codigos;
}

module.exports = { DESFASE_PAPEL, codigosPorNumeroPapel };
