// node --test test/limpieza.test.js   (sin BD ni red)
const test = require('node:test');
const assert = require('node:assert');
const X = require('../src/controllers/olt/limpieza.logica');
const M = require('../src/controllers/olt/monitoreo.logica');

const AHORA = new Date('2026-12-22T12:00:00Z');
const hace = (h) => new Date(AHORA.getTime() - h * 3600 * 1000);
const fila = (puerto, onuId, estado, h, extra = {}) => ({ puerto, onuId, estado, desde: hace(h), serie: `ZTEG${onuId}`, nombre: `c${onuId}`, ...extra });

test('esCaida: LOS, DyingGasp y OffLine (criterio del NOC)', () => {
  for (const e of ['LOS', 'DyingGasp', 'OffLine']) assert.ok(X.esCaida(e));
  for (const e of ['working', 'logging', 'syncMib', 'authFailed', null, undefined]) assert.ok(!X.esCaida(e));
});

test('candidatas: solo caídas con >= horasMin, con horasCaida', () => {
  const filas = [
    fila('1/1/1', 1, 'LOS', 50), fila('1/1/1', 2, 'OffLine', 42), fila('1/1/1', 3, 'DyingGasp', 41),
    fila('1/1/1', 4, 'working', 500), fila('1/1/1', 5, 'logging', 500), fila('1/1/1', 6, 'LOS', 100),
  ];
  const r = X.candidatas(filas, { ahora: AHORA, horasMin: 42 });
  assert.deepStrictEqual(r.map(x => x.onuId).sort(), [1, 2, 6]);
  assert.strictEqual(r.find(x => x.onuId === 1).horasCaida, 50);
  assert.strictEqual(X.candidatas(filas, { ahora: AHORA, horasMin: 90 }).length, 1);
});

test('evaluarPuertos: protege puertos con más de la mitad caída', () => {
  // puerto A: 4 de 10 caídas (40%) -> limpia. Puerto B: 6 de 10 (60%) -> omitido. Puerto C: exactamente 50% -> limpia
  const filas = [];
  for (let i = 1; i <= 10; i++) filas.push(fila('1/1/1', i, i <= 4 ? 'LOS' : 'working', 100));
  for (let i = 1; i <= 10; i++) filas.push(fila('1/1/2', i, i <= 6 ? 'OffLine' : 'working', 100));
  for (let i = 1; i <= 10; i++) filas.push(fila('1/1/3', i, i <= 5 ? 'LOS' : 'working', 100));
  const c = X.candidatas(filas, { ahora: AHORA, horasMin: 42 });
  const r = X.evaluarPuertos(filas, c);
  assert.strictEqual(r.aLimpiar.length, 9);
  assert.deepStrictEqual(r.puertosOmitidos, [{ puerto: '1/1/2', caidas: 6, total: 10 }]);
  assert.strictEqual(r.sobreUmbral.length, 6);
});

test('evaluarPuertos: las caídas recientes también cuentan para el umbral', () => {
  const filas = [fila('1/1/1', 1, 'LOS', 100), fila('1/1/1', 2, 'LOS', 1), fila('1/1/1', 3, 'LOS', 1), fila('1/1/1', 4, 'working', 1)];
  const c = X.candidatas(filas, { ahora: AHORA, horasMin: 42 });
  assert.strictEqual(c.length, 1);
  const r = X.evaluarPuertos(filas, c);
  assert.strictEqual(r.aLimpiar.length, 0);
  assert.deepStrictEqual(r.puertosOmitidos, [{ puerto: '1/1/1', caidas: 3, total: 4 }]);
});

test('aplicarTope: ordena por horasCaida desc y corta', () => {
  const l = [{ horasCaida: 10 }, { horasCaida: 99 }, { horasCaida: 50 }];
  assert.deepStrictEqual(X.aplicarTope(l, 2).map(x => x.horasCaida), [99, 50]);
  assert.strictEqual(X.aplicarTope(l, 0).length, 0);
  assert.strictEqual(l[0].horasCaida, 10); // no muta
});

test('comandos de respaldo y borrado C300/C320 y C600+', () => {
  assert.deepStrictEqual(X.buildComandosRespaldo({ slot: 2, pon: 5, onuId: 12, modeloOlt: 'C320' }),
    ['show running-config interface gpon-onu_1/2/5:12', 'show onu running config gpon-onu_1/2/5:12']);
  assert.deepStrictEqual(X.buildComandosRespaldo({ slot: 2, pon: 5, onuId: 12, modeloOlt: 'C600' }),
    ['show running-config interface gpon_onu-1/2/5:12', 'show onu running config gpon_onu-1/2/5:12']);
  assert.deepStrictEqual(X.buildComandosBorrar({ slot: 2, pon: 5, onuId: 12, modeloOlt: 'C300' }),
    ['configure terminal', 'interface gpon-olt_1/2/5', 'no onu 12', 'exit', 'exit']);
  assert.deepStrictEqual(X.buildComandosBorrar({ slot: 1, pon: 3, onuId: 7, modeloOlt: 'c620' }),
    ['configure terminal', 'interface gpon_olt-1/1/3', 'no onu 7', 'exit', 'exit']);
  assert.deepStrictEqual(X.buildComandosBorrarPuerto({ slot: 1, pon: 3, onuIds: [7, 9], modeloOlt: 'C320' }),
    ['configure terminal', 'interface gpon-olt_1/1/3', 'no onu 7', 'no onu 9', 'exit', 'exit']);
  assert.deepStrictEqual(X.buildComandoGuardar(), ['write']);
});

test('comandos: validan enteros 0-255', () => {
  for (const mal of [{ slot: -1 }, { pon: 256 }, { onuId: 1.5 }, { onuId: '3' }, { slot: NaN }])
    assert.throws(() => X.buildComandosBorrar({ slot: 1, pon: 1, onuId: 1, modeloOlt: 'C320', ...mal }));
  assert.throws(() => X.buildComandosRespaldo({ slot: 1, pon: 1, onuId: 300, modeloOlt: 'C320' }));
  assert.throws(() => X.buildComandosBorrarPuerto({ slot: 1, pon: 1, onuIds: [], modeloOlt: 'C320' }));
  assert.throws(() => X.buildComandosBorrarPuerto({ slot: 1, pon: 1, onuIds: [1, 999], modeloOlt: 'C320' }));
});

test('respaldoValido, mismaSerie y partirPuerto', () => {
  assert.ok(X.mismaSerie('ZTEG 1234', 'zteg1234'));
  assert.ok(!X.mismaSerie('ZTEG1234', 'ZTEG9999'));
  assert.ok(X.mismaSerie(null, 'ZTEG9999'));
  assert.deepStrictEqual(X.partirPuerto('1/2/5'), { slot: 2, pon: 5 });
  assert.strictEqual(X.partirPuerto('2/2/5'), null);
  assert.strictEqual(X.partirPuerto('x'), null);
});

// ── Generación de propuesta ──
const grupos = () => [
  { oltId: 'o1', oltNombre: 'OLT 1', filas: [fila('1/1/1', 1, 'LOS', 100), fila('1/1/1', 2, 'working', 100), fila('1/1/1', 3, 'working', 100), fila('1/1/1', 4, 'OffLine', 60)] },
  { oltId: 'o2', oltNombre: 'OLT 2', filas: [fila('1/1/1', 1, 'DyingGasp', 45), fila('1/1/1', 2, 'working', 10)] },
];

test('armarPropuesta: reúne items de varias OLT, ordenados por horas, con tope', () => {
  const p = X.armarPropuesta(grupos(), { ahora: AHORA, horasMin: 42, max: 30 });
  assert.strictEqual(p.items.length, 3);
  assert.deepStrictEqual(p.items.map(i => `${i.oltId}:${i.onuId}`), ['o1:1', 'o1:4', 'o2:1']);
  assert.ok(p.items.every(i => i.sobreUmbral === false && typeof i.desde === 'string'));
  assert.strictEqual(X.armarPropuesta(grupos(), { ahora: AHORA, horasMin: 42, max: 2 }).items.length, 2);
  assert.strictEqual(X.armarPropuesta(grupos(), { ahora: AHORA, horasMin: 42, max: 2 }).recortadas, 1);
});

test('armarPropuesta: puertos sobre el umbral van marcados y después de los sanos', () => {
  const g = [{ oltId: 'o1', oltNombre: 'O', filas: [fila('1/1/1', 1, 'LOS', 80), fila('1/1/1', 2, 'LOS', 90), fila('1/1/2', 1, 'LOS', 70), fila('1/1/2', 2, 'working', 1), fila('1/1/2', 3, 'working', 1)] }];
  const p = X.armarPropuesta(g, { ahora: AHORA, horasMin: 42, max: 30 });
  assert.strictEqual(p.items.length, 3);
  assert.strictEqual(p.items.find(i => i.puerto === '1/1/1').sobreUmbral, true);
  assert.strictEqual(p.items.find(i => i.puerto === '1/1/2').sobreUmbral, false);
  assert.strictEqual(p.items[0].puerto, '1/1/2');
  assert.deepStrictEqual(p.puertosOmitidos, [{ puerto: '1/1/1', caidas: 2, total: 2, oltId: 'o1', oltNombre: 'O' }]);
});

test('decidirPropuesta: sin candidatas no crea nada; reemplaza la pendiente', () => {
  assert.deepStrictEqual(X.decidirPropuesta({ items: [], pendientes: [{ id: 'p1' }] }), { crear: false, vencer: [] });
  assert.deepStrictEqual(X.decidirPropuesta({ items: null, pendientes: [] }), { crear: false, vencer: [] });
  assert.deepStrictEqual(X.decidirPropuesta({ items: [{}], pendientes: [] }), { crear: true, vencer: [] });
  assert.deepStrictEqual(X.decidirPropuesta({ items: [{}], pendientes: [{ id: 'p1' }, { id: 'p2' }] }), { crear: true, vencer: ['p1', 'p2'] });
});

test('textoAvisoTelegram', () => {
  assert.strictEqual(X.textoAvisoTelegram({ total: 12, olts: 3, horasMin: 42 }),
    'Limpieza de ONUs pendiente de autorización: 12 ONUs caídas más de 42 h en 3 OLTs. Revisa en Monitoreo OLT.');
  assert.match(X.textoAvisoTelegram({ total: 1, olts: 1, horasMin: 42 }), /en 1 OLT\./);
});

// ── Programación ──
test('horaLima y debeAvisar: ventana 03:00-05:00 Lima y cada N días', () => {
  assert.strictEqual(X.horaLima(new Date('2026-12-22T08:30:00Z')), 3);
  const cfg = { limpiezaActiva: true, limpiezaCadaDias: 7, limpiezaUltima: null };
  const enVentana = new Date('2026-12-22T09:00:00Z'); // 04:00 Lima
  assert.ok(X.debeAvisar(cfg, enVentana));
  assert.ok(!X.debeAvisar(cfg, new Date('2026-12-22T10:00:00Z'))); // 05:00 Lima: fuera
  assert.ok(!X.debeAvisar(cfg, new Date('2026-12-22T07:59:00Z'))); // 02:59 Lima: fuera
  assert.ok(!X.debeAvisar({ ...cfg, limpiezaActiva: false }, enVentana));
  assert.ok(!X.debeAvisar({ ...cfg, limpiezaUltima: new Date('2026-12-18T09:00:00Z').toISOString() }, enVentana)); // 4 días
  assert.ok(X.debeAvisar({ ...cfg, limpiezaUltima: new Date('2026-12-15T09:10:00Z').toISOString() }, enVentana)); // 6d23h50m (tolerancia)
  assert.ok(!X.debeAvisar(null, enVentana));
});

test('config de monitoreo: campos de limpieza con valores por defecto y validación', () => {
  const c = M.normalizarConfig(null);
  assert.deepStrictEqual([c.limpiezaActiva, c.limpiezaCadaDias, c.limpiezaHorasMin, c.limpiezaMax, c.limpiezaUltima], [false, 7, 42, 30, null]);
  const base = { activo: true, intervaloMin: 20, umbralCaja: 4, umbralLuz: 4, trapsActivos: true, retencionEventosDias: 180, retencionResumenDias: 90 };
  // sin campos de limpieza en el cuerpo: se conservan los vigentes; limpiezaUltima solo la fija el servidor
  const previo = { ...base, limpiezaActiva: true, limpiezaCadaDias: 5, limpiezaUltima: '2026-12-20T09:00:00.000Z' };
  const v = M.validarConfig({ ...base, limpiezaUltima: '2000-01-01T00:00:00Z' }, previo);
  assert.ok(v.ok);
  assert.strictEqual(v.valor.limpiezaActiva, true);
  assert.strictEqual(v.valor.limpiezaCadaDias, 5);
  assert.strictEqual(v.valor.limpiezaUltima, '2026-12-20T09:00:00.000Z');
  assert.strictEqual(M.validarConfig({ ...base, limpiezaCadaDias: 10, limpiezaMax: 50 }, previo).valor.limpiezaCadaDias, 10);
  assert.ok(!M.validarConfig({ ...base, limpiezaCadaDias: 0 }, previo).ok);
  assert.ok(!M.validarConfig({ ...base, limpiezaMax: 500 }, previo).ok);
  assert.ok(!M.validarConfig({ ...base, limpiezaActiva: 'si' }, previo).ok);
});

test('respaldoValido: exige la interfaz de ESA ONU y configuración, ignorando eco y prompts', () => {
  const o = { slot: 2, pon: 5, onuId: 12, modeloOlt: 'C320' };
  const eco = 'OLT-NC#show running-config interface gpon-onu_1/2/5:12\r\nOLT-NC#show onu running config gpon-onu_1/2/5:12\nOLT-NC#';
  // (1) solo eco + prompt
  assert.ok(!X.respaldoValido(eco, false, o));
  assert.ok(!X.respaldoValido('', false, o));
  // (2) válido
  const bueno = `${eco}\ninterface gpon-onu_1/2/5:12\n  name JUAN\n  tcont 1 profile 100M\n!\nOLT-NC#`;
  assert.ok(X.respaldoValido(bueno, false, o));
  // solo la interfaz sin configuración -> inválido
  assert.ok(!X.respaldoValido('interface gpon-onu_1/2/5:12\n!\nend', false, o));
  // (3) interface de otra ONU
  assert.ok(!X.respaldoValido('interface gpon-onu_1/2/5:13\n  name JUAN\n!', false, o));
  // (4) C600+
  const c600 = { ...o, modeloOlt: 'C600' };
  assert.ok(X.respaldoValido('show running-config interface gpon_onu-1/2/5:12\ninterface gpon_onu-1/2/5:12\n  name JUAN\n  tcont 1 profile 100M\n!', false, c600));
  assert.ok(!X.respaldoValido('interface gpon-onu_1/2/5:12\n  name JUAN', false, c600)); // formato de otro modelo
  // (5) rechazada / %Error
  assert.ok(!X.respaldoValido(bueno, true, o));
  assert.ok(!X.respaldoValido('%Error 20202: Invalid onu\nOLT-NC#', false, o));
  assert.ok(!X.respaldoValido(bueno, false, null));
});
