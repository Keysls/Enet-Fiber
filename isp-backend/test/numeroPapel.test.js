const test = require('node:test');
const assert = require('node:assert/strict');
const { codigosPorNumeroPapel } = require('../src/utils/numeroPapel');

test('58110 incluye el código de Oficina Bagua', () => {
  assert.ok(codigosPorNumeroPapel('58110').includes('S0010040022504'));
});

test('4763 incluye el código de La Peca', () => {
  assert.ok(codigosPorNumeroPapel('4763').includes('S0010130002637'));
});

test('texto no numérico o vacío devuelve []', () => {
  assert.deepEqual(codigosPorNumeroPapel('abc'), []);
  assert.deepEqual(codigosPorNumeroPapel(''), []);
  assert.deepEqual(codigosPorNumeroPapel(undefined), []);
});

test('número menor que el desfase no genera código para esa agencia', () => {
  const r = codigosPorNumeroPapel('4763');
  assert.ok(!r.some(c => c.startsWith('S001004')));
  assert.deepEqual(codigosPorNumeroPapel('100'), []);
});
