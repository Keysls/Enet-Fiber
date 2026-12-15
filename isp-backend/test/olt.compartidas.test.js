// node --test test/olt.compartidas.test.js   (sin BD ni red)
// Una OLT física (IP + puerto SNMP) registrada en varias sedes se monitorea una sola vez.
const test = require('node:test');
const assert = require('node:assert');
const OC = require('../src/controllers/olt/olt.compartidas');
const prisma = require('../src/utils/prisma');
const { asociarOlts, canonicasDeAsociadas } = require('../src/jobs/snmpTraps');

const olt = (id, over = {}) => ({
  id, nombre: 'OLT NUEVA CAJAMARCA', direccionIp: '191.97.56.178', puertoSnmp: 3161, snmpCommunity: 'public', activo: true,
  createdAt: new Date('2026-12-14T20:00:00Z'), sedeId: `s-${id}`, sede: { id: `s-${id}`, nombre: `Sede ${id}` }, modelo: { nombre: 'C620' }, ...over,
});

test('claveFisica: IP normalizada + puerto SNMP (161 por defecto)', () => {
  assert.strictEqual(OC.claveFisica(olt('a')), '191.97.56.178:3161');
  assert.strictEqual(OC.claveFisica(olt('a', { direccionIp: ' 191.97.56.178 ' })), '191.97.56.178:3161');
  assert.strictEqual(OC.claveFisica(olt('a', { puertoSnmp: undefined })), '191.97.56.178:161');
  assert.notStrictEqual(OC.claveFisica(olt('a', { puertoSnmp: 3561 })), OC.claveFisica(olt('a')));
});

test('oltCanonica: la activa más antigua; desempate por id; ignora inactivas', () => {
  const vieja = olt('b', { createdAt: new Date('2026-12-01T00:00:00Z') });
  const nueva = olt('a');
  assert.strictEqual(OC.oltCanonica([nueva, vieja]).id, 'b');
  assert.strictEqual(OC.oltCanonica([olt('z'), olt('m')]).id, 'm'); // misma fecha → id menor
  assert.strictEqual(OC.oltCanonica([{ ...vieja, activo: false }, nueva]).id, 'a');
  assert.strictEqual(OC.oltCanonica([]), null);
});

test('agrupar: una entrada por OLT física y sin inactivas', () => {
  const g = OC.agrupar([
    olt('a'), olt('b', { createdAt: new Date('2026-12-02T00:00:00Z') }),
    olt('c', { direccionIp: '191.97.56.182', puertoSnmp: 3561 }), olt('d', { activo: false }),
    olt('e', { puertoSnmp: 3162 }), // misma IP, otro puerto SNMP: es otra OLT (NAT)
  ]);
  assert.strictEqual(g.size, 3);
  assert.deepStrictEqual(g.get('191.97.56.178:3161').map(o => o.id), ['b', 'a']);
  assert.deepStrictEqual(OC.sedesDelGrupo(g.get('191.97.56.178:3161')).map(s => s.nombre), ['Sede b', 'Sede a']);
});

test('nombreConSedes: "OLT X (Sede A, Sede B)"', () => {
  assert.strictEqual(OC.nombreConSedes('OLT X', [{ nombre: 'Sede A' }, { nombre: 'Sede B' }]), 'OLT X (Sede A, Sede B)');
  assert.strictEqual(OC.nombreConSedes('OLT X', []), 'OLT X');
});

test('traps: hermanas de una IP disparan una sola lectura (la canónica del grupo)', () => {
  const todas = [olt('a'), olt('b', { createdAt: new Date('2026-12-01T00:00:00Z') }), olt('c', { puertoSnmp: 3562, nombre: 'OTRA' })];
  const asoc = asociarOlts(todas, '191.97.56.178', [], 'public');
  assert.deepStrictEqual(canonicasDeAsociadas(todas, asoc).map(o => o.id).sort(), ['b', 'c']);
  // si el nombre del trap solo coincide con la hermana nueva, igual se lee la canónica
  const asoc2 = asociarOlts([olt('a', { nombre: 'X1' }), olt('b', { nombre: 'X2', createdAt: new Date('2026-12-01T00:00:00Z') })], '191.97.56.178', [{ texto: 'x1' }], 'public');
  assert.deepStrictEqual(canonicasDeAsociadas([olt('a', { nombre: 'X1' }), olt('b', { nombre: 'X2', createdAt: new Date('2026-12-01T00:00:00Z') })], asoc2).map(o => o.id), ['b']);
});

test('oltsMonitoreables y detección: el job lee y alerta una vez por OLT física', async () => {
  const svc = require('../src/controllers/olt/monitoreo.service');
  const original = prisma.olt.findMany;
  prisma.olt.findMany = async () => [olt('a'), olt('b', { createdAt: new Date('2026-12-01T00:00:00Z') }), olt('c', { direccionIp: '1.1.1.1', nombre: 'OTRA' })];
  try {
    const lista = await svc.oltsMonitoreables();
    assert.deepStrictEqual(lista.map(o => o.id).sort(), ['b', 'c']);
  } finally { prisma.olt.findMany = original; }
});

test('ADMIN: una OLT compartida es visible si alguna del grupo es de su sede (mapa en memoria)', async () => {
  const original = prisma.olt.findMany;
  prisma.olt.findMany = async () => [olt('a'), olt('b', { createdAt: new Date('2026-12-01T00:00:00Z') })];
  OC.invalidar();
  try {
    const r = await OC.resolver('a');
    assert.strictEqual(r.canonicaId, 'b');
    assert.deepStrictEqual(r.ids.sort(), ['a', 'b']);
    assert.strictEqual(r.compartida, true);
    assert.strictEqual((await OC.resolver('desconocida')).canonicaId, 'desconocida');
  } finally { prisma.olt.findMany = original; OC.invalidar(); }
});
