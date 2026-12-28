// node --test test/sectores.test.js   (sin BD ni red)
const test = require('node:test');
const assert = require('node:assert');
const S = require('../src/utils/sectores');

const sedes = [
  { id: 'trujillo', sectorId: 'lib' }, { id: 'porvenir', sectorId: 'lib' },
  { id: 'jaen', sectorId: 'noro' }, { id: 'rioja', sectorId: 'alto' },
  { id: 'prueba', sectorId: null },
];

test('calcularSedesVisibles: SUPERADMIN, GERENTE y otros roles sin restricción', () => {
  for (const rol of ['SUPERADMIN', 'GERENTE', 'ADMIN', 'SECRETARIA', 'SUPERVISOR', 'TECNICO'])
    assert.strictEqual(S.calcularSedesVisibles(rol, ['lib'], sedes), null);
});

test('calcularSedesVisibles: NOC sin sectores ve todo', () => {
  assert.strictEqual(S.calcularSedesVisibles('OPERADOR_NOC', [], sedes), null);
  assert.strictEqual(S.calcularSedesVisibles('OPERADOR_NOC', undefined, sedes), null);
});

test('calcularSedesVisibles: NOC con uno o varios sectores', () => {
  assert.deepStrictEqual(S.calcularSedesVisibles('OPERADOR_NOC', ['lib'], sedes), ['trujillo', 'porvenir']);
  assert.deepStrictEqual(S.calcularSedesVisibles('OPERADOR_NOC', ['noro', 'alto'], sedes), ['jaen', 'rioja']);
});

test('calcularSedesVisibles: sector sin sedes → arreglo vacío (no ve nada)', () => {
  assert.deepStrictEqual(S.calcularSedesVisibles('OPERADOR_NOC', ['hua'], sedes), []);
});

test('puedeVer y filtroSede', () => {
  assert.strictEqual(S.puedeVer(null, 'x'), true);
  assert.strictEqual(S.puedeVer(null, null), true);
  assert.strictEqual(S.puedeVer(['a'], 'a'), true);
  assert.strictEqual(S.puedeVer(['a'], 'b'), false);
  assert.strictEqual(S.puedeVer(['a'], null), false);
  assert.deepStrictEqual(S.filtroSede(null), {});
  assert.deepStrictEqual(S.filtroSede(['a']), { sedeId: { in: ['a'] } });
  assert.deepStrictEqual(S.filtroSede(['a'], 'oltSedeId'), { oltSedeId: { in: ['a'] } });
});

test('sedesEfectivas: combina ?sedeId= con las visibles', () => {
  assert.strictEqual(S.sedesEfectivas(null, undefined), undefined);
  assert.deepStrictEqual(S.sedesEfectivas(null, 'x'), ['x']);
  assert.deepStrictEqual(S.sedesEfectivas(['a', 'b'], undefined), ['a', 'b']);
  assert.deepStrictEqual(S.sedesEfectivas(['a', 'b'], 'a'), ['a']);
  assert.deepStrictEqual(S.sedesEfectivas(['a', 'b'], 'z'), []);
});

test('sedesVisibles cachea en req y no consulta si no es NOC', async () => {
  const req = { usuario: { id: 'u', rol: 'SUPERADMIN' } };
  assert.strictEqual(await S.sedesVisibles(req), null);
  assert.strictEqual(req._sedesVisibles, null);
  const req2 = { usuario: { rol: 'OPERADOR_NOC' }, _sedesVisibles: ['a'] };
  assert.deepStrictEqual(await S.sedesVisibles(req2), ['a']);
  assert.strictEqual(await S.esRestringido(req2), true);
  assert.strictEqual(await S.puedeVerSede(req2, 'b'), false);
});
