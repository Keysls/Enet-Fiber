// Comprobación de IP WAN repetida. Lógica pura + consulta de solo lectura.
// Las IPs de clientes viven en: ordenes_servicio.ipWan, contratos.ipWan y config_onu.ipWan.

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

// Devuelve la IP sin espacios, o null si no es un IPv4 válido
const normalizarIp = (valor) => {
  if (valor === null || valor === undefined) return null;
  const ip = String(valor).trim();
  const m = IPV4.exec(ip);
  if (!m) return null;
  for (let i = 1; i <= 4; i++) if (Number(m[i]) > 255) return null;
  // Quita ceros a la izquierda ("010.1.1.1" → "10.1.1.1")
  return [m[1], m[2], m[3], m[4]].map(Number).join('.');
};

// Busca quién más usa la IP. excluir = { ordenId, contrato, sedeId, tipoServicio }
// (la orden que se edita y su propio contrato no cuentan como repetidos).
const buscarUsosIp = async (prisma, ip, excluir = {}) => {
  const { ordenId, contrato, sedeId } = excluir;
  const mismoContrato = (c, s) => !!contrato && c === contrato && (!sedeId || s === sedeId);

  const [ordenes, contratos, configs] = await Promise.all([
    prisma.ordenServicio.findMany({
      where: { ipWan: ip, ...(ordenId && { id: { not: ordenId } }), deletedAt: null },
      select: { id: true, nServicio: true, abonado: true, dni: true, contrato: true, estado: true, sedeId: true, sede: { select: { nombre: true } } },
      take: 20,
    }),
    prisma.contrato.findMany({
      where: { ipWan: ip },
      select: { id: true, numero: true, abonado: true, dni: true, sedeId: true, sede: { select: { nombre: true } } },
      take: 20,
    }),
    prisma.configOnu.findMany({
      where: { ipWan: ip },
      select: {
        id: true,
        instalacion: { select: { orden: { select: { id: true, nServicio: true, abonado: true, dni: true, contrato: true, estado: true, sedeId: true, sede: { select: { nombre: true } } } } } },
      },
      take: 20,
    }),
  ]);

  const usos = [];
  const vistos = new Set();
  const agregar = (u) => {
    const k = `${u.donde}:${u.ordenId || u.contratoId}`;
    if (!vistos.has(k)) { vistos.add(k); usos.push(u); }
  };

  for (const o of ordenes) {
    if (mismoContrato(o.contrato, o.sedeId)) continue;
    agregar({ cliente: o.abonado, dni: o.dni || null, contrato: o.contrato || null, ordenId: o.id, orden: o.nServicio, sede: o.sede?.nombre || null, estado: o.estado, donde: 'orden' });
  }
  for (const c of contratos) {
    if (mismoContrato(c.numero, c.sedeId)) continue;
    agregar({ cliente: c.abonado, dni: c.dni || null, contrato: c.numero, contratoId: c.id, sede: c.sede?.nombre || null, estado: null, donde: 'contrato' });
  }
  for (const cfg of configs) {
    const o = cfg.instalacion?.orden;
    if (!o || o.id === ordenId || mismoContrato(o.contrato, o.sedeId)) continue;
    agregar({ cliente: o.abonado, dni: o.dni || null, contrato: o.contrato || null, ordenId: o.id, orden: o.nServicio, sede: o.sede?.nombre || null, estado: o.estado, donde: 'configuración ONU' });
  }
  return usos;
};

module.exports = { normalizarIp, buscarUsosIp };
