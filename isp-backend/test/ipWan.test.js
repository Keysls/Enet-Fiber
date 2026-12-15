// node --test test/ipWan.test.js   (sin BD ni red)
const test = require('node:test');
const assert = require('node:assert');
const { normalizarIp, buscarUsosIp } = require('../src/utils/ipWan');

test('normalizarIp: recorta, valida y quita ceros', () => {
  assert.strictEqual(normalizarIp(' 10.0.0.5 '), '10.0.0.5');
  assert.strictEqual(normalizarIp('010.000.1.9'), '10.0.1.9');
  for (const mala of ['', null, undefined, '10.0.0', '10.0.0.256', 'a.b.c.d', '10.0.0.1.1', '10,0,0,1'])
    assert.strictEqual(normalizarIp(mala), null, String(mala));
});

const sede = { nombre: 'Naranjillo' };
const prismaFalso = ({ ordenes = [], contratos = [], configs = [] } = {}) => ({
  ordenServicio: { findMany: async () => ordenes },
  contrato: { findMany: async () => contratos },
  configOnu: { findMany: async () => configs },
});
const orden = (id, contrato, extra = {}) => ({ id, nServicio: 'S' + id, abonado: 'JUAN', dni: '1', contrato, estado: 'COMPLETADA', sedeId: 'se1', sede, ...extra });

test('buscarUsosIp: sin coincidencias → vacío', async () => {
  assert.deepStrictEqual(await buscarUsosIp(prismaFalso(), '10.0.0.1'), []);
});

test('buscarUsosIp: excluye el mismo contrato y deduplica, devuelve otros', async () => {
  const p = prismaFalso({
    ordenes: [orden('a', 'C1'), orden('b', 'C2')],
    contratos: [{ id: 'k1', numero: 'C1', abonado: 'X', dni: null, sedeId: 'se1', sede }, { id: 'k2', numero: 'C3', abonado: 'Z', dni: null, sedeId: 'se1', sede }],
    configs: [{ id: 'f', instalacion: { orden: orden('b', 'C2') } }],
  });
  const usos = await buscarUsosIp(p, '10.0.0.1', { ordenId: 'zz', contrato: 'C1', sedeId: 'se1' });
  assert.deepStrictEqual(usos.map(u => `${u.donde}:${u.contrato}`).sort(), ['configuración ONU:C2', 'contrato:C3', 'orden:C2'].sort());
});

test('buscarUsosIp: mismo número de contrato en otra sede sí cuenta', async () => {
  const p = prismaFalso({ ordenes: [orden('a', 'C1', { sedeId: 'se2' })] });
  const usos = await buscarUsosIp(p, '10.0.0.1', { contrato: 'C1', sedeId: 'se1' });
  assert.strictEqual(usos.length, 1);
});
