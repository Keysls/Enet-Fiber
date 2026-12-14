// node --test test/caidas.test.js   (sin BD ni red)
const test = require('node:test');
const assert = require('node:assert');
const C = require('../src/controllers/olt/monitoreo.caidas');

const T = (s) => new Date(`2026-12-14T${s}:00Z`);

test('esCaida: working a no-working', () => {
  assert.ok(C.esCaida({ estadoAnterior: 'working', estadoNuevo: 'LOS' }));
  assert.ok(C.esCaida({ estadoAnterior: 'logging', estadoNuevo: 'OffLine' }));
  assert.ok(!C.esCaida({ estadoAnterior: 'LOS', estadoNuevo: 'working' }));
  assert.ok(!C.esCaida({ estadoAnterior: 'working', estadoNuevo: 'syncMib' }));
  assert.ok(!C.esCaida({ estadoAnterior: null, estadoNuevo: 'LOS' }));
});

test('emparejar caída con la primera recuperación posterior de la misma ONU', () => {
  const caidas = [
    { id: 1, puerto: '1/3/11', onuId: 4, ocurridoEn: T('16:00') },
    { id: 2, puerto: '1/3/11', onuId: 5, ocurridoEn: T('16:00') },
    { id: 3, puerto: '1/3/11', onuId: 4, ocurridoEn: T('18:00') },
  ];
  const rec = [
    { puerto: '1/3/11', onuId: 4, ocurridoEn: T('16:40') },
    { puerto: '1/3/11', onuId: 4, ocurridoEn: T('18:30') },
    { puerto: '1/3/12', onuId: 5, ocurridoEn: T('16:10') }, // otro puerto: no cuenta
  ];
  const m = C.emparejarRecuperaciones(caidas, rec);
  assert.deepStrictEqual(m.get(1), T('16:40'));
  assert.strictEqual(m.get(2), null);
  assert.deepStrictEqual(m.get(3), T('18:30'));
});

test('duracionMin', () => {
  assert.strictEqual(C.duracionMin(T('16:00'), T('16:38'), false), 38);
  assert.strictEqual(C.duracionMin(T('16:00'), null, true, T('18:10')), 130);
  assert.strictEqual(C.duracionMin(T('16:00'), null, false, T('18:10')), null);
});

test('agruparPorPuerto: ventana de 10 min y mínimo 2 ONUs', () => {
  const it = (puerto, onuId, h, alertaId = null) => ({ puerto, onuId, ocurridoEn: T(h), alertaId });
  const g = C.agruparPorPuerto([
    it('1/3/11', 1, '16:00'), it('1/3/11', 2, '16:03', 'A1'), it('1/3/11', 3, '16:10'),
    it('1/3/11', 4, '17:00'), // aislada
    it('1/3/12', 1, '16:00'), // sola en su puerto
    it('1/3/12', 1, '16:05'), // misma ONU: no suma
  ]);
  assert.strictEqual(g.length, 1);
  assert.strictEqual(g[0].puerto, '1/3/11');
  assert.strictEqual(g[0].cantidad, 3);
  assert.deepStrictEqual(g[0].onuIds, [1, 2, 3]);
  assert.strictEqual(g[0].alertaId, 'A1');
  assert.deepStrictEqual(g[0].desde, T('16:00'));
  assert.deepStrictEqual(g[0].hasta, T('16:10'));
});

test('porHora incluye todas las horas con ceros', () => {
  const items = [
    { ocurridoEn: T('16:02'), estadoNuevo: 'LOS' }, { ocurridoEn: T('16:30'), estadoNuevo: 'DyingGasp' },
    { ocurridoEn: T('18:59'), estadoNuevo: 'authFailed' },
  ];
  const r = C.porHora(items, T('15:20'), T('18:40'));
  assert.deepStrictEqual(r.map(x => x.t), ['2026-12-14T15:00:00.000Z', '2026-12-14T16:00:00.000Z', '2026-12-14T17:00:00.000Z', '2026-12-14T18:00:00.000Z']);
  assert.deepStrictEqual([r[0].LOS, r[1].LOS, r[1].DyingGasp, r[2].LOS], [0, 1, 1, 0]);
  assert.strictEqual(r[3].otros, 1); // 18:59 cae en la hora 18
});

test('buscarAlerta: mismo puerto, ±15 min y ONU en el detalle', () => {
  const alertas = [{ id: 'X', puerto: '1/3/11', creadaEn: T('16:05'), detalle: { onus: [{ puerto: '1/3/11', onuId: 4 }] } }];
  assert.strictEqual(C.buscarAlerta({ puerto: '1/3/11', onuId: 4, ocurridoEn: T('16:00') }, alertas), 'X');
  assert.strictEqual(C.buscarAlerta({ puerto: '1/3/11', onuId: 5, ocurridoEn: T('16:00') }, alertas), null);
  assert.strictEqual(C.buscarAlerta({ puerto: '1/3/11', onuId: 4, ocurridoEn: T('17:00') }, alertas), null);
});
