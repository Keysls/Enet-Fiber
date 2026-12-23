// node --test test/logs.test.js   (sin BD ni red)
const test = require('node:test');
const assert = require('node:assert');
const L = require('../src/utils/logsBusqueda');

test('normalizarQ: recorta, junta espacios y limita a 100', () => {
  assert.strictEqual(L.normalizarQ('  10.31.6.73  '), '10.31.6.73');
  assert.strictEqual(L.normalizarQ('juan   perez'), 'juan perez');
  assert.strictEqual(L.normalizarQ(undefined), '');
  assert.strictEqual(L.normalizarQ(null), '');
  assert.strictEqual(L.normalizarQ('x'.repeat(300)).length, 100);
  assert.strictEqual(L.normalizarQ(['a', 'b']), 'a');
});

test('escaparLike: escapa %, _ y \\', () => {
  assert.strictEqual(L.escaparLike('50%_a\\b'), '50\\%\\_a\\\\b');
  assert.strictEqual(L.escaparLike('10.31.6.73'), '10.31.6.73');
  assert.strictEqual(L.patronContiene('a_b'), '%a\\_b%');
});

test('parsearAcciones: lista exacta con coma, contiene sin coma', () => {
  assert.deepStrictEqual(L.parsearAcciones('LOGIN'), { lista: [], contiene: 'LOGIN' });
  assert.deepStrictEqual(L.parsearAcciones('LOGIN, CREAR_ORDEN ,,LOGIN'), { lista: ['LOGIN', 'CREAR_ORDEN'], contiene: '' });
  assert.deepStrictEqual(L.parsearAcciones(''), { lista: [], contiene: '' });
  assert.deepStrictEqual(L.parsearAcciones(undefined), { lista: [], contiene: '' });
  assert.deepStrictEqual(L.parsearAcciones(['A', 'B']), { lista: ['A', 'B'], contiene: '' });
});

test('celdaCsv: comillas, saltos y fórmulas', () => {
  assert.strictEqual(L.celdaCsv('hola'), 'hola');
  assert.strictEqual(L.celdaCsv('a,b'), '"a,b"');
  assert.strictEqual(L.celdaCsv('di "hola"'), '"di ""hola"""');
  assert.strictEqual(L.celdaCsv('=1+1'), "'=1+1");
  assert.strictEqual(L.celdaCsv(null), '');
  assert.strictEqual(L.celdaCsv({ a: 1 }), '"{""a"":1}"');
});

test('fechaPeruTexto: UTC-5', () => {
  assert.strictEqual(L.fechaPeruTexto('2026-12-22T03:30:00.000Z'), '2026-12-21 22:30:00');
  assert.strictEqual(L.fechaPeruTexto(null), '');
});
