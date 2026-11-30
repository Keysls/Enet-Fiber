const prisma = require('./prisma');
const { tablaTraspasos } = require('./traspasos');
const { sedeBaseDe } = require('./sedeApoyo');

// Saldo de un técnico por (producto, sede de origen del material).
//
// Un técnico puede tener material de varias sedes (su base y las sedes extra donde trabaja):
//  - asignaciones_tecnicos: una fila por (técnico, producto, sede que entregó)
//  - consumo_tecnico.sedeId = sede DE LA QUE SALIÓ el material (NULL = sede base, datos viejos)
//  - Onu.sedeId = sede de la ONU
// Un solo cálculo para la app (mi-inventario), el panel, el consumo, las devoluciones y el
// cambio de sede. Para un técnico de una sola sede da exactamente lo mismo que antes.

// Neto de metros sueltos por sede: { [sedeId]: { [productoId]: neto } } ({} si no hay tabla)
async function netoMetrosTraspasoPorSede(db, tecnicoId) {
  if (!tecnicoId || !(await tablaTraspasos())) return {};
  const filas = await db.$queryRaw`
    SELECT t.sede_id AS "sedeId", d.producto_id AS "productoId",
           SUM(CASE WHEN t.tecnico_destino_id = ${tecnicoId} THEN d.metros_sueltos ELSE -d.metros_sueltos END)::int AS neto
    FROM traspaso_tecnico_detalles d
    JOIN traspasos_tecnicos t ON t.id = d.traspaso_id
    WHERE (t.tecnico_origen_id = ${tecnicoId} OR t.tecnico_destino_id = ${tecnicoId})
      AND d.metros_sueltos <> 0
    GROUP BY t.sede_id, d.producto_id`;
  const neto = {};
  for (const f of filas) (neto[f.sedeId] ||= {})[f.productoId] = Number(f.neto);
  return neto;
}

// filas: [{ productoId, sedeId, sedeNombre, esBase, producto, asignado, medible, metrosPorUnidad,
//           neto, asignadoBase, consumido, utilizado, onus, esOnu, saldo, fecha, virtual }]
//  - asignado: rollos/unidades de la asignación; asignadoBase: lo mismo en metros (+ neto de traspasos) si es medible
//  - consumido: suma de consumos de esa sede; utilizado: igual salvo ONUs (0, porque su saldo son las ONUs en mano)
//  - saldo: sin recortar a 0 (negativo = deuda)
// tecnico = { id, sedeId, usuario?: { sedeId } }
async function saldosPorSede(db, tecnico, { productoId, sedeId } = {}) {
  const base = sedeBaseDe(tecnico);
  const tecnicoId = tecnico.id;
  const [asignaciones, consumos, onus, netoPorSede] = await Promise.all([
    db.asignacionTecnico.findMany({
      where: { tecnicoId, ...(productoId && { productoId }) },
      include: {
        producto: { select: { id: true, nombre: true, codigo: true, categoria: true, unidad: true, esMedible: true, metrosPorUnidad: true } },
        sede: { select: { id: true, nombre: true } },
      },
      orderBy: { fecha: 'desc' },
    }),
    db.consumoTecnico.groupBy({ by: ['productoId', 'sedeId'], where: { tecnicoId, ...(productoId && { productoId }) }, _sum: { cantidad: true } }),
    db.onu.findMany({
      where: { tecnicoId, ...(productoId && { productoId }) },
      select: { id: true, codigoPon: true, productoId: true, sedeId: true, producto: { select: { nombre: true, codigo: true } }, sede: { select: { id: true, nombre: true } } },
      orderBy: { createdAt: 'desc' },
    }),
    netoMetrosTraspasoPorSede(db, tecnicoId),
  ]);

  const consumoDe = new Map();   // `${productoId}|${sedeId}` → metros/unidades gastadas
  for (const g of consumos) {
    const k = `${g.productoId}|${g.sedeId || base}`;
    consumoDe.set(k, (consumoDe.get(k) || 0) + Number(g._sum.cantidad || 0));
  }
  const onusPorClave = new Map();  // `${productoId}|${sedeId}` → [onu]
  const productosOnu = new Set();
  for (const o of onus) {
    productosOnu.add(o.productoId);
    const k = `${o.productoId}|${o.sedeId || base}`;
    (onusPorClave.get(k) || onusPorClave.set(k, []).get(k)).push(o);
  }

  const nombresSede = new Map(asignaciones.map(a => [a.sedeId, a.sede?.nombre]));
  for (const o of onus) if (o.sede) nombresSede.set(o.sedeId, o.sede.nombre);

  const armar = (a, sedeIdFila, virtual) => {
    const p = a.producto;
    const medible = !!(p.esMedible && p.metrosPorUnidad);
    const asignado = virtual ? 0 : Number(a.cantidad);
    const neto = medible ? (netoPorSede[sedeIdFila]?.[a.productoId] || 0) : 0;
    const asignadoBase = medible ? asignado * p.metrosPorUnidad + neto : asignado;
    const k = `${a.productoId}|${sedeIdFila}`;
    const consumido = consumoDe.get(k) || 0;
    const onusFila = onusPorClave.get(k) || [];
    const esOnu = productosOnu.has(a.productoId);
    const utilizado = esOnu ? 0 : consumido;
    return {
      productoId: a.productoId,
      sedeId: sedeIdFila,
      sedeNombre: a.sede?.nombre ?? nombresSede.get(sedeIdFila) ?? null,
      esBase: sedeIdFila === base,
      producto: p,
      asignado,
      medible,
      metrosPorUnidad: medible ? p.metrosPorUnidad : null,
      neto,
      asignadoBase,
      consumido,
      utilizado,
      onus: onusFila,
      esOnu,
      saldo: esOnu ? onusFila.length : asignadoBase - utilizado,
      fecha: a.fecha ?? null,
      virtual: !!virtual,
    };
  };

  const filas = asignaciones.map(a => armar(a, a.sedeId, false));

  // Consumos en una sede sin fila de asignación, cuando el producto sí tiene asignación en otra sede:
  // fila virtual (asignado 0) para que la deuda se vea en su sede y el total cuadre.
  const conFila = new Set(filas.map(f => `${f.productoId}|${f.sedeId}`));
  const productoDeFila = new Map(asignaciones.map(a => [a.productoId, a]));
  for (const [k, cant] of consumoDe) {
    if (conFila.has(k) || !cant) continue;
    const [pid, sid] = [Number(k.split('|')[0]), k.slice(k.indexOf('|') + 1)];
    const ref = productoDeFila.get(pid);
    if (!ref || productosOnu.has(pid)) continue;
    filas.push(armar({ productoId: pid, producto: ref.producto, sede: null, fecha: null }, sid, true));
    conFila.add(k);
  }

  return sedeId ? filas.filter(f => f.sedeId === sedeId) : filas;
}

// Totales por producto (lo que ve la app): un ítem por producto sumando sedes.
// Devuelve [{ productoId, producto, filas, asignado, asignadoBase, utilizado, consumido, esOnu, saldo, disponible, fecha }]
// respetando el orden de aparición de las asignaciones.
function totalesPorProducto(filas) {
  const por = new Map();
  for (const f of filas) {
    let t = por.get(f.productoId);
    if (!t) {
      t = { productoId: f.productoId, producto: f.producto, medible: f.medible, metrosPorUnidad: f.metrosPorUnidad, filas: [], asignado: 0, asignadoBase: 0, utilizado: 0, consumido: 0, esOnu: f.esOnu, saldo: 0, fecha: f.fecha };
      por.set(f.productoId, t);
    }
    t.filas.push(f);
    t.asignado += f.asignado;
    t.asignadoBase += f.asignadoBase;
    t.utilizado += f.utilizado;
    t.consumido += f.consumido;
    t.saldo += f.saldo;
    if (t.fecha == null) t.fecha = f.fecha;
  }
  return [...por.values()].map(t => ({ ...t, disponible: Math.max(0, t.saldo) }));
}

// Sede de la que sale el material gastado (consumo_tecnico.sedeId). Una sola fila por ítem, sin partir:
//  ONU por código → la sede de la ONU. Resto: 1) sede de la orden si le alcanza el saldo, 2) sede base si le alcanza,
//  3) otra sede donde tenga material y le alcance, 4) la de mayor saldo (puede quedar deuda ahí).
async function elegirSedeConsumo(db, tecnico, { productoId, cantidad, codigoPon, sedeTrabajoId }) {
  const base = sedeBaseDe(tecnico);
  if (codigoPon) {
    const onu = await db.onu.findUnique({ where: { codigoPon }, select: { sedeId: true } });
    if (onu?.sedeId) return onu.sedeId;
  }
  const filas = await saldosPorSede(db, tecnico, { productoId });
  const saldo = {};
  for (const f of filas) saldo[f.sedeId] = (saldo[f.sedeId] || 0) + f.saldo;
  const orden = [...new Set([sedeTrabajoId, base, ...filas.map(f => f.sedeId)])].filter(s => s && s in saldo);
  const alcanza = orden.find(s => saldo[s] >= cantidad);
  if (alcanza) return alcanza;
  const mayor = [...orden].sort((a, b) => saldo[b] - saldo[a])[0];
  if (mayor && saldo[mayor] > 0) return mayor;
  return (sedeTrabajoId && sedeTrabajoId in saldo) ? sedeTrabajoId : base;
}

// Técnicos de OTRA sede con material de `sedeId` todavía en su poder (saldo > 0, ONUs o equipos recogidos).
// Sirve para que esa sede vea al técnico aunque ya no sea sede extra y pueda recibir su devolución.
async function tecnicosConMaterialDeSede(sedeId) {
  if (!sedeId) return [];
  const [asig, onus, recojos] = await Promise.all([
    prisma.asignacionTecnico.findMany({ where: { sedeId, cantidad: { gt: 0 } }, select: { tecnicoId: true }, distinct: ['tecnicoId'] }),
    prisma.onu.findMany({ where: { sedeId, tecnicoId: { not: null } }, select: { tecnicoId: true }, distinct: ['tecnicoId'] }),
    prisma.recojo.findMany({ where: { sedeId, estado: { in: ['en_mano', 'en_revision'] } }, select: { tecnicoId: true }, distinct: ['tecnicoId'] }),
  ]);
  const candidatos = [...new Set([...asig, ...onus, ...recojos].map(x => x.tecnicoId))];
  if (!candidatos.length) return [];
  const tecnicos = await prisma.tecnico.findMany({
    where: { id: { in: candidatos } },
    select: { id: true, sedeId: true, usuario: { select: { sedeId: true } } },
  });
  const ids = [];
  for (const t of tecnicos) {
    if (sedeBaseDe(t) === sedeId) continue;
    const filas = await saldosPorSede(prisma, t, { sedeId });
    const enRecojo = recojos.some(r => r.tecnicoId === t.id);
    if (enRecojo || filas.some(f => f.saldo > 0 || f.onus.length > 0)) ids.push(t.id);
  }
  return ids;
}

module.exports = { netoMetrosTraspasoPorSede, saldosPorSede, totalesPorProducto, elegirSedeConsumo, tecnicosConMaterialDeSede };
