// node --test test/consola.test.js   (sin BD ni red)
const test = require('node:test');
const assert = require('node:assert');
const C = require('../src/controllers/olt/consola.logica');

test('dividirComandos: limpia, descarta vacías y comentarios', () => {
  const r = C.dividirComandos('  configure terminal \r\n\r\n! comentario\n# otro\ninterface gpon-onu_1/2/5:12\n\texit\n');
  assert.deepStrictEqual(r.lineas, ['configure terminal', 'interface gpon-onu_1/2/5:12', 'exit']);
});

test('dividirComandos: errores y límites', () => {
  assert.ok(C.dividirComandos('').error);
  assert.ok(C.dividirComandos('  \n ! x \n').error);
  assert.ok(C.dividirComandos(null).error);
  assert.ok(C.dividirComandos(Array(41).fill('show a').join('\n')).error);
  assert.strictEqual(C.dividirComandos(Array(40).fill('show a').join('\n')).lineas.length, 40);
  assert.ok(C.dividirComandos('x'.repeat(301)).error);
  assert.strictEqual(C.dividirComandos('x'.repeat(300)).lineas[0].length, 300);
  assert.ok(C.dividirComandos('show a\x07b').error);
  assert.ok(C.dividirComandos('show a\x1bb').error);
  assert.ok(!C.dividirComandos('show\ta').error); // tab permitido
  assert.deepStrictEqual(C.dividirComandos('exit').lineas, ['exit']); // exit permitido
});

test('comandosPeligrosos', () => {
  const p = (l) => C.comandosPeligrosos([l]).length === 1;
  assert.ok(p('no onu 5'));
  assert.ok(p('NO interface gpon-onu_1/2/5:1'));
  assert.ok(p('configure terminal'));
  assert.ok(p('conf t'));
  assert.ok(p('write'));
  assert.ok(p('clear'));
  assert.ok(p('reboot'));
  assert.ok(p('reload'));
  assert.ok(p('delete flash:x'));
  assert.ok(p('erase startup'));
  assert.ok(p('write erase'));
  assert.ok(p('onu reset'));
  assert.ok(!p('show onu'));
  assert.ok(!p('show running-config'));
  assert.ok(!p('show gpon onu state gpon-olt_1/2/5'));
  assert.ok(!p('pon-onu-mng gpon-onu_1/2/5:1'));
  assert.ok(!p('exit'));
  assert.ok(!p('show interface nombre-nonsense'));
  assert.deepStrictEqual(C.comandosPeligrosos(['show onu', 'no onu 5', 'exit']), ['no onu 5']);
  assert.deepStrictEqual(C.comandosPeligrosos([]), []);
});

test('limpiarSalida: ANSI, retorno de carro, retrocesos, --More-- y eco', () => {
  assert.strictEqual(C.limpiarSalida('\x1b[1;32mhola\x1b[0m\r\nmundo\r\n'), 'hola\nmundo\n');
  assert.strictEqual(C.limpiarSalida('abcX\bd'), 'abcd');
  assert.strictEqual(C.limpiarSalida('ab\b \bc'), 'ac');
  assert.strictEqual(C.limpiarSalida('linea1\n --More-- \nlinea2\n'), 'linea1\nlinea2\n');
  assert.strictEqual(C.limpiarSalida('ZXAN#terminal length 0\nZXAN#show a\nok'), 'ZXAN#show a\nok');
  assert.strictEqual(C.limpiarSalida(null), '');
  assert.strictEqual(C.limpiarSalida('x\x1b[?25hy'), 'xy');
});

test('normalizarMac: formatos', () => {
  const esperado = '0c3747a1b2c3';
  for (const f of ['0c:37:47:a1:b2:c3', '0C-37-47-A1-B2-C3', '0c37.47a1.b2c3', '0c3747a1b2c3', '  0C3747A1B2C3 ', '0C37.47A1.B2C3'])
    assert.strictEqual(C.normalizarMac(f), esperado, f);
  for (const f of ['', null, 'hola', '0c:37:47:a1:b2', '0c:37:47:a1:b2:c3:d4', '0c3747a1b2cg', '0c37.47a1b2c3', '0c:37-47:a1:b2:c3'.slice(0, 5)])
    assert.strictEqual(C.normalizarMac(f), null, String(f));
});

test('macZte y macLegible', () => {
  assert.strictEqual(C.macZte('0c3747a1b2c3'), '0c37.47a1.b2c3');
  assert.strictEqual(C.macLegible('0c3747a1b2c3'), '0C:37:47:A1:B2:C3');
});

test('extraerMacs: salida de ZTE show mac, vlan y duplicados', () => {
  const salida = [
    'Mac address      Vlan  Type    Port',
    '0c37.47a1.b2c3   100   Dynamic gpon-onu_1/2/5:12  vport 1',
    '0C37.47A1.B2C3   100   Dynamic gpon-onu_1/2/5:12  vport 1',
    'aa:bb:cc:dd:ee:ff 200 Dynamic x',
    'ffff.ffff.ffff   1     Static  cpu',
    '0000.0000.0000',
    '11-22-33-44-55-66',
  ].join('\r\n');
  const r = C.extraerMacs(salida);
  assert.deepStrictEqual(r.map(x => x.mac), ['0c3747a1b2c3', 'aabbccddeeff', '112233445566']);
  assert.deepStrictEqual(r.map(x => x.vlan), [100, 200, null]);
  assert.ok(r[0].linea.startsWith('0c37.47a1.b2c3'));
  assert.deepStrictEqual(C.extraerMacs(''), []);
  assert.deepStrictEqual(C.extraerMacs(null), []);
});

test('extraerPuertosOnu: C300, C600 y vport', () => {
  const salida = [
    '0c37.47a1.b2c3   100   Dynamic gpon-onu_1/2/5:12  vport 1',
    'aabb.ccdd.eeff   100   Dynamic gpon-onu_1/2/5:12  vport 1',
    '1122.3344.5566   100   Dynamic gpon_onu-1/3/16:128',
    'x vport-1/2/5.7:1',
  ].join('\n');
  assert.deepStrictEqual(C.extraerPuertosOnu(salida), [
    { slot: 2, pon: 5, onuId: 12 }, { slot: 3, pon: 16, onuId: 128 }, { slot: 2, pon: 5, onuId: 7 },
  ]);
  assert.deepStrictEqual(C.extraerPuertosOnu('nada'), []);
});

// Salida real de una ZTE C600 (TITAN): 'show mac'
const TABLA_C600 = [
  'Total mac address : 624',
  '',
  'Mac address      Vlan  Type      Port\t                  Vc                      ',
  '-------------------------------------------------------------------------------',
  'dc54.ad76.d454   100    Dynamic   vport-1/1/1.1:1                  ',
  '80f7.a679.6189   100    Dynamic   vport-1/1/2.2:1                  ',
  '64c6.1eb0.cf99   100    Dynamic   vport-1/1/3.7:1                  ',
  '64c6.1eb0.cf9a\t100\tDynamic   vport-1/1/3.7:1                  ',
  '80f7.a679.4a79   100    Dynamic   vport-1/1/2.20:1                  ',
  '488f.5a84.3f48   100    Dynamic   xgei-1/11/1                      ',
  'OLT-C600-BAGUAGRANDE#',
].join('\r\n');

test('C600 real: extraerMacs y extraerPuertosOnu sobre la tabla completa', () => {
  const limpia = C.limpiarSalida(TABLA_C600);
  assert.ok(limpia.includes('vport-1/1/3.7:1'));
  const macs = C.extraerMacs(limpia);
  assert.strictEqual(macs.length, 6);
  assert.ok(macs.every(m => m.vlan === 100));
  const puertos = C.extraerPuertosOnu(limpia);
  assert.deepStrictEqual(C.extraerPuertosOnu('vport-1/3/2.7:1'), [{ slot: 3, pon: 2, onuId: 7 }]);
  assert.ok(puertos.some(p => p.slot === 1 && p.pon === 2 && p.onuId === 20));
  assert.ok(puertos.some(p => p.slot === 1 && p.pon === 3 && p.onuId === 7));
  assert.strictEqual(puertos.length, 4); // xgei se ignora
});

test('filtrarMacsDeOnu: solo la ONU exacta', () => {
  const r = C.filtrarMacsDeOnu(TABLA_C600, { slot: 1, pon: 3, onuId: 7 });
  assert.deepStrictEqual(r.map(x => x.mac), ['64c61eb0cf99', '64c61eb0cf9a']);
  assert.deepStrictEqual(r.map(x => x.vlan), [100, 100]);
  const r2 = C.filtrarMacsDeOnu(TABLA_C600, { slot: 1, pon: 2, onuId: 2 });
  assert.deepStrictEqual(r2.map(x => x.mac), ['80f7a6796189']); // no incluye 1/1/2.20
  assert.deepStrictEqual(C.filtrarMacsDeOnu(TABLA_C600, { slot: 1, pon: 2, onuId: 1 }), []);
  assert.deepStrictEqual(C.filtrarMacsDeOnu(TABLA_C600, { slot: 1, pon: 1, onuId: 3 }), []);
  assert.deepStrictEqual(C.filtrarMacsDeOnu(TABLA_C600, { slot: 2, pon: 3, onuId: 7 }), []);
  // formatos de puerto con gpon-onu / gpon_onu
  const mixta = ['aaaa.bbbb.cccc 10 Dynamic gpon-onu_1/2/5:1', 'aaaa.bbbb.cccd 10 Dynamic gpon_onu-1/2/5:12', 'aaaa.bbbb.ccce 10 Dynamic gpon_onu-1/2/5:1'].join('\n');
  assert.deepStrictEqual(C.filtrarMacsDeOnu(mixta, { slot: 2, pon: 5, onuId: 1 }).map(x => x.mac), ['aaaabbbbcccc', 'aaaabbbbccce']);
  assert.deepStrictEqual(C.filtrarMacsDeOnu('', { slot: 2, pon: 5, onuId: 1 }), []);
});

test('C600 real: salidas sin MAC', () => {
  assert.deepStrictEqual(C.extraerMacs('Total mac address : 0\r\nOLT-C600-BAGUAGRANDE#'), []);
  const ipHost = ['Host ID:            1', 'IP addres:          0.0.0.0', 'MAC address:        0000.0000.0000', '', 'Host ID:            2', 'MAC address:        0000.0000.0000'].join('\n');
  assert.deepStrictEqual(C.extraerMacs(ipHost), []);
  assert.deepStrictEqual(C.extraerMacs('%Error 140303: Invalid input detected at \'^\' marker.'), []);
});

test('constructores de comandos', () => {
  assert.deepStrictEqual(C.buildComandoMacsOnu({ slot: 2, pon: 5, onuId: 12, modeloOlt: 'C300' }), ['show mac gpon onu gpon-onu_1/2/5:12']);
  assert.deepStrictEqual(C.buildComandoMacsOnu({ slot: 2, pon: 5, onuId: 12, modeloOlt: 'C320' }), ['show mac gpon onu gpon-onu_1/2/5:12']);
  assert.deepStrictEqual(C.buildComandoMacsOnu({ slot: '1', pon: '16', onuId: '128', modeloOlt: 'C600' }), ['show mac interface gpon_onu-1/1/16:128']);
  assert.deepStrictEqual(C.buildComandoMacOnuPropia({ slot: 1, pon: 2, onuId: 1, modeloOlt: 'C600' }), ['show gpon remote-onu ip-host gpon_onu-1/1/2:1']);
  assert.deepStrictEqual(C.buildComandoMacOnuPropia({ slot: 2, pon: 5, onuId: 12, modeloOlt: 'C300' }), ['show gpon remote-onu wan-ip gpon-onu_1/2/5:12']);
  assert.deepStrictEqual(C.buildComandoMacOnuPropia({ slot: 2, pon: 5, onuId: 12, modeloOlt: 'c620' }), ['show gpon remote-onu ip-host gpon_onu-1/2/5:12']);
  assert.deepStrictEqual(C.buildComandoBuscarMac({ mac12: '0c3747a1b2c3', modeloOlt: 'C300' }), ['show mac 0c37.47a1.b2c3']);
  assert.deepStrictEqual(C.buildComandoBuscarMac({ mac12: '0c3747a1b2c3', modeloOlt: 'C600' }), ['show mac 0c37.47a1.b2c3']);
  for (const bad of [-1, 256, 1.5, 'a', null])
    assert.throws(() => C.buildComandoMacsOnu({ slot: bad, pon: 1, onuId: 1, modeloOlt: 'C300' }));
});
