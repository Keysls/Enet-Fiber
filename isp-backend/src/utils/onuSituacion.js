// Situación de una ONU ya registrada (lógica pura, sin BD) para decidir si puede reingresar al almacén.
// Se usa al registrar un PON-SN que ya existe: ONUs recicladas/recogidas que vuelven.

const tieneMarca = (cliente) => typeof cliente === 'string' && cliente.includes('#');
const hayCliente = (cliente) => cliente != null && String(cliente).trim() !== '';

// Texto de la marca en lenguaje simple: 'devolucion_pendiente#12' -> devolución
function tipoMarca(cliente) {
  const m = String(cliente || '');
  if (m.startsWith('envio')) return 'un envío';
  if (m.startsWith('revision')) return 'una revisión';
  if (m.startsWith('devolucion')) return 'una devolución';
  return 'un trámite';
}

/**
 * onu: fila Onu { id, sedeId, tecnicoId, cliente, salidaDirecta }
 * ctx: { sedeRefId, sedeNombre (de la ONU), tecnicoNombre, orden: {id,nServicio,abonado,contrato,sedeId,sedeNombre}|null,
 *        conexion: {oltNombre, puerto, onuId, estado}|null }
 * -> { situacion, detalle, conectadaEnOlt, puedeReingresar, mensaje }
 */
function clasificarOnu(onu, ctx = {}) {
  const { sedeRefId = null, sedeNombre = null, tecnicoNombre = null, orden = null, conexion = null } = ctx;
  let situacion; let detalle = null; let puedeReingresar = false; let mensaje;

  if (tieneMarca(onu.cliente)) {
    situacion = 'EN_TRANSITO';
    const ref = String(onu.cliente).split('#')[1];
    detalle = { marca: onu.cliente, referencia: ref || null };
    mensaje = `Está en ${tipoMarca(onu.cliente)} pendiente${ref ? ` (N° ${ref})` : ''}; primero ciérralo.`;
  } else if (onu.tecnicoId) {
    situacion = 'TECNICO';
    detalle = { tecnicoId: onu.tecnicoId, tecnico: tecnicoNombre };
    mensaje = `La tiene el técnico ${tecnicoNombre || ''}; que la devuelva desde su app.`.replace('técnico ;', 'técnico;');
  } else if (hayCliente(onu.cliente)) {
    situacion = 'INSTALADA';
    detalle = {
      ordenId: onu.cliente,
      nServicio: orden?.nServicio ?? null, abonado: orden?.abonado ?? null,
      contrato: orden?.contrato ?? null, sedeOrden: orden?.sedeNombre ?? null,
    };
    puedeReingresar = true;
    mensaje = orden
      ? `Estaba instalada en la orden ${orden.nServicio} - ${orden.abonado}.`
      : 'Estaba instalada en una orden que ya no se encuentra.';
  } else if (onu.salidaDirecta) {
    situacion = 'SALIDA_DIRECTA';
    puedeReingresar = true;
    mensaje = 'Salió por salida directa (no está en el stock).';
  } else if (sedeRefId && onu.sedeId !== sedeRefId) {
    situacion = 'LIBRE_OTRA_SEDE';
    mensaje = `Está disponible en la sede ${sedeNombre || 'otra'}; pídela por envío entre sedes.`;
  } else {
    situacion = 'LIBRE_MISMA_SEDE';
    mensaje = 'Ya está en tu almacén.';
  }

  const conectadaEnOlt = !!conexion && String(conexion.estado || '').toLowerCase() === 'working';
  if (conectadaEnOlt && puedeReingresar) {
    puedeReingresar = false;
    mensaje = `Esta ONU está conectada ahora en la OLT ${conexion.oltNombre || ''}, puerto ${conexion.puerto} ONU ${conexion.onuId}; no puede estar en tu almacén.`.replace('OLT ,', 'OLT,');
  }
  return { situacion, detalle, conectadaEnOlt, puedeReingresar, mensaje };
}

module.exports = { clasificarOnu, tieneMarca, hayCliente };
