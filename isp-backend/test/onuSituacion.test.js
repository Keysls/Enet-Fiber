// node --test test/onuSituacion.test.js   (sin BD)
const test = require('node:test');
const assert = require('node:assert');
const { clasificarOnu } = require('../src/utils/onuSituacion');

const base = { id: 1, sedeId: 'A', tecnicoId: null, cliente: null, salidaDirecta: false };
const orden = { id: 'o1', nServicio: '2637', abonado: 'ALVITES IDROGO YONY', contrato: 'C1', sedeNombre: 'Bagua' };

test('instalada: orden y puede reingresar (aunque sea de otra sede)', () => {
  const r = clasificarOnu({ ...base, cliente: 'o1' }, { sedeRefId: 'B', orden });
  assert.strictEqual(r.situacion, 'INSTALADA');
  assert.ok(r.puedeReingresar);
  assert.strictEqual(r.detalle.nServicio, '2637');
  assert.match(r.mensaje, /2637/);
});

test('instalada con orden inexistente igual reingresa', () => {
  const r = clasificarOnu({ ...base, cliente: 'o9' }, { sedeRefId: 'A' });
  assert.strictEqual(r.situacion, 'INSTALADA'); assert.ok(r.puedeReingresar);
});

test('salida directa', () => {
  const r = clasificarOnu({ ...base, salidaDirecta: true }, { sedeRefId: 'A' });
  assert.strictEqual(r.situacion, 'SALIDA_DIRECTA'); assert.ok(r.puedeReingresar);
});

test('libre en otra sede y en la misma', () => {
  const o = clasificarOnu(base, { sedeRefId: 'B', sedeNombre: 'Jaén' });
  assert.strictEqual(o.situacion, 'LIBRE_OTRA_SEDE'); assert.ok(!o.puedeReingresar); assert.match(o.mensaje, /Jaén/);
  const m = clasificarOnu(base, { sedeRefId: 'A' });
  assert.strictEqual(m.situacion, 'LIBRE_MISMA_SEDE'); assert.ok(!m.puedeReingresar);
});

test('técnico la tiene', () => {
  const r = clasificarOnu({ ...base, tecnicoId: 't1' }, { sedeRefId: 'A', tecnicoNombre: 'Juan Pérez' });
  assert.strictEqual(r.situacion, 'TECNICO'); assert.ok(!r.puedeReingresar); assert.match(r.mensaje, /Juan Pérez/);
});

test('marca # es EN_TRANSITO aunque tenga cliente o técnico', () => {
  for (const cliente of ['devolucion_pendiente#12', 'revision_pendiente#3', 'envio_pendiente#7']) {
    const r = clasificarOnu({ ...base, cliente, tecnicoId: 't1' }, { sedeRefId: 'A' });
    assert.strictEqual(r.situacion, 'EN_TRANSITO'); assert.ok(!r.puedeReingresar);
  }
  assert.match(clasificarOnu({ ...base, cliente: 'envio_pendiente#7' }).mensaje, /envío.*7/);
});

test('conectada en la OLT bloquea el reingreso', () => {
  const conexion = { oltNombre: 'OLT-1', puerto: '1/2/3', onuId: 5, estado: 'working' };
  const r = clasificarOnu({ ...base, cliente: 'o1' }, { sedeRefId: 'A', orden, conexion });
  assert.ok(r.conectadaEnOlt); assert.ok(!r.puedeReingresar); assert.match(r.mensaje, /OLT-1.*1\/2\/3.*5/);
});

test('caída en la OLT no bloquea', () => {
  const conexion = { oltNombre: 'OLT-1', puerto: '1/2/3', onuId: 5, estado: 'los' };
  const r = clasificarOnu({ ...base, salidaDirecta: true }, { sedeRefId: 'A', conexion });
  assert.ok(!r.conectadaEnOlt); assert.ok(r.puedeReingresar);
});
