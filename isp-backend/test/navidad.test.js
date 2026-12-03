// node --test test/navidad.test.js   (sin BD)
const test = require('node:test');
const assert = require('node:assert');
const { navidadActiva, validarNavidad } = require('../src/utils/navidad');

const cfg = { activo: true, mensaje: 'hola', hasta: '2027-01-07' };

test('activo antes de "hasta" y apagado desde ese día (hora Lima)', () => {
  assert.equal(navidadActiva(cfg, new Date('2026-12-25T12:00:00Z')).activo, true);
  assert.equal(navidadActiva(cfg, new Date('2027-01-07T04:59:00Z')).activo, true);  // 06/01 23:59 en Lima
  assert.equal(navidadActiva(cfg, new Date('2027-01-07T05:00:00Z')).activo, false); // 07/01 00:00 en Lima
});
test('interruptor apagado o fecha inválida → inactivo', () => {
  assert.equal(navidadActiva({ ...cfg, activo: false }, new Date('2026-12-25T12:00:00Z')).activo, false);
  assert.equal(navidadActiva({ ...cfg, hasta: 'x' }, new Date('2026-12-25T12:00:00Z')).activo, false);
});
test('validarNavidad', () => {
  assert.equal(validarNavidad({ activo: true, mensaje: '  hi ', hasta: '2027-01-07' }).valor.mensaje, 'hi');
  assert.equal(validarNavidad({ activo: 'si', mensaje: 'a', hasta: '2027-01-07' }).ok, false);
  assert.equal(validarNavidad({ activo: true, mensaje: 'a'.repeat(301), hasta: '2027-01-07' }).ok, false);
  assert.equal(validarNavidad({ activo: true, mensaje: 'a', hasta: '2027-02-30' }).ok, false);
});
test('papá noel: defaults y validación', () => {
  const v = navidadActiva(cfg, new Date('2026-12-25T12:00:00Z'));
  assert.equal(v.papaNoel, true);
  assert.equal(v.papaNoelMinutos, 5);
  assert.equal(navidadActiva({ ...cfg, papaNoel: false, papaNoelMinutos: 10 }, new Date('2026-12-25T12:00:00Z')).papaNoelMinutos, 10);
  assert.equal(navidadActiva({ ...cfg, papaNoelMinutos: 7 }, new Date('2026-12-25T12:00:00Z')).papaNoelMinutos, 5);
  const base = { activo: true, mensaje: 'a', hasta: '2027-01-07' };
  assert.deepEqual(validarNavidad(base).valor.papaNoel, true);
  assert.equal(validarNavidad({ ...base, papaNoel: false, papaNoelMinutos: 3 }).valor.papaNoelMinutos, 3);
  assert.equal(validarNavidad({ ...base, papaNoel: 'si' }).ok, false);
  assert.equal(validarNavidad({ ...base, papaNoelMinutos: 4 }).ok, false);
});
test('adorno del logo: default, válidos e inválidos', () => {
  const ahora = new Date('2026-12-25T12:00:00Z');
  const base = { activo: true, mensaje: 'a', hasta: '2027-01-07' };
  assert.equal(navidadActiva(cfg, ahora).adornoLogo, 'gorro');
  assert.equal(navidadActiva({ ...cfg, adornoLogo: 'papanoel' }, ahora).adornoLogo, 'papanoel');
  assert.equal(navidadActiva({ ...cfg, adornoLogo: 'raro' }, ahora).adornoLogo, 'gorro');
  assert.equal(validarNavidad(base).valor.adornoLogo, 'gorro');
  assert.equal(validarNavidad({ ...base, adornoLogo: 'ninguno' }).valor.adornoLogo, 'ninguno');
  assert.equal(validarNavidad({ ...base, adornoLogo: 'otro' }).ok, false);
});
test('banderas del panel: default true, se guardan y se validan', () => {
  const ahora = new Date('2026-12-25T12:00:00Z');
  const base = { activo: true, mensaje: 'a', hasta: '2027-01-07' };
  const v = navidadActiva(cfg, ahora);
  assert.equal(v.nieveInterior, true);
  assert.equal(v.arbolMenu, true);
  assert.equal(v.papaEsquina, true);
  assert.equal(navidadActiva({ ...cfg, arbolMenu: false }, ahora).arbolMenu, false);
  assert.equal(validarNavidad(base).valor.papaEsquina, true);
  assert.equal(validarNavidad({ ...base, nieveInterior: false }).valor.nieveInterior, false);
  assert.equal(validarNavidad({ ...base, arbolMenu: 'no' }).ok, false);
});
test('intensidad: default maximo, valores válidos e inválidos', () => {
  const ahora = new Date('2026-12-25T12:00:00Z');
  const base = { activo: true, mensaje: 'a', hasta: '2027-01-07' };
  assert.equal(navidadActiva(cfg, ahora).intensidad, 'maximo');
  assert.equal(navidadActiva({ ...cfg, intensidad: 'sutil' }, ahora).intensidad, 'sutil');
  assert.equal(navidadActiva({ ...cfg, intensidad: 'raro' }, ahora).intensidad, 'maximo');
  assert.equal(validarNavidad(base).valor.intensidad, 'maximo');
  assert.equal(validarNavidad({ ...base, intensidad: 'festivo' }).valor.intensidad, 'festivo');
  assert.equal(validarNavidad({ ...base, intensidad: 'extremo' }).ok, false);
});
test('preguntar "¿Te gusta la Navidad?": default true y validación', () => {
  const ahora = new Date('2026-12-25T12:00:00Z');
  const base = { activo: true, mensaje: 'a', hasta: '2027-01-07' };
  assert.equal(navidadActiva(cfg, ahora).preguntar, true);
  assert.equal(navidadActiva({ ...cfg, preguntar: false }, ahora).preguntar, false);
  assert.equal(validarNavidad(base).valor.preguntar, true);
  assert.equal(validarNavidad({ ...base, preguntar: false }).valor.preguntar, false);
  assert.equal(validarNavidad({ ...base, preguntar: 'si' }).ok, false);
});
