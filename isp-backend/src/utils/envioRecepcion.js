// Recepción de envíos entre sedes cuando la mercadería ya se registró con
// "entrada manual" (solución temporal, se activa con un interruptor en config_sistema).

const CLAVE_CONFIG = 'envios_recepcion_ya_registrada';
const COMENTARIO_MIN = 5;

// ¿Puede este usuario marcar productos como ya registrados?
// SUPERADMIN siempre; ADMIN solo con el interruptor activo y siendo de la sede destino.
function puedeMarcarYaRegistrado({ rol, usuarioSedeId, envioSedeId, activo }) {
  if (rol === 'SUPERADMIN') return true;
  if (rol === 'ADMIN') return !!activo && !!usuarioSedeId && usuarioSedeId === envioSedeId;
  return false;
}

// Normaliza el cuerpo: yaRegistrado = [{ detalleId, cantidad? }] o lista de ids.
function validarYaRegistrado(yaRegistrado, detalles, comentario) {
  if (yaRegistrado === undefined || yaRegistrado === null) return { ok: true, marcas: new Map() };
  if (!Array.isArray(yaRegistrado)) return { ok: false, error: 'yaRegistrado debe ser una lista' };
  const marcas = new Map();
  for (const item of yaRegistrado) {
    const detalleId = Number(typeof item === 'object' && item !== null ? item.detalleId : item);
    const detalle = detalles.find(d => d.id === detalleId);
    if (!Number.isInteger(detalleId) || !detalle) return { ok: false, error: 'Producto del envío no válido' };
    if (marcas.has(detalleId)) return { ok: false, error: 'Producto repetido en yaRegistrado' };
    const crudo = typeof item === 'object' && item !== null ? item.cantidad : undefined;
    const cantidad = crudo === undefined || crudo === null || crudo === '' ? detalle.cantidad : Number(crudo);
    if (!Number.isInteger(cantidad) || cantidad < 1 || cantidad > detalle.cantidad) {
      return { ok: false, error: `La cantidad ya registrada debe estar entre 1 y ${detalle.cantidad}` };
    }
    marcas.set(detalleId, cantidad);
  }
  if (marcas.size > 0 && String(comentario || '').trim().length < COMENTARIO_MIN) {
    return { ok: false, error: `Indica un comentario de al menos ${COMENTARIO_MIN} caracteres` };
  }
  return { ok: true, marcas };
}

// Montos por detalle: lo que se suma a la sede y lo que se descuenta del total.
// stockTotalPorProducto: Map productoId → stockTotal actual (para no bajar de 0).
function calcularMontos(detalles, marcas, stockTotalPorProducto = new Map()) {
  const restante = new Map(stockTotalPorProducto);
  return detalles.map(d => {
    const yaRegistrado = marcas.get(d.id) || 0;
    let descuento = yaRegistrado;
    let ajustado = false;
    if (yaRegistrado > 0 && restante.has(d.productoId)) {
      const disp = Math.max(0, Number(restante.get(d.productoId)));
      if (descuento > disp) { descuento = disp; ajustado = true; }
      restante.set(d.productoId, disp - descuento);
    }
    return {
      detalleId: d.id, productoId: d.productoId, enviado: d.cantidad,
      yaRegistrado, sumarSede: d.cantidad - yaRegistrado, descontarTotal: descuento, ajustado,
    };
  });
}

function validarConfig(body) {
  if (!body || typeof body.activo !== 'boolean') return { ok: false, error: 'activo debe ser verdadero o falso' };
  return { ok: true, valor: { activo: body.activo } };
}

module.exports = { CLAVE_CONFIG, COMENTARIO_MIN, puedeMarcarYaRegistrado, validarYaRegistrado, calcularMontos, validarConfig };
