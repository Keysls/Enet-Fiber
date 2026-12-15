// node --test test/snmp.test.js   (sin BD ni red)
const test = require('node:test');
const assert = require('node:assert');
const P = require('../src/controllers/olt/snmp.perfiles');
const { armarArbol, armarArbolBase, armarPuerto, fusionarPuerto, aMapa } = require('../src/controllers/olt/snmp.service');

test('decodificarPonIdx: slot y puerto desde el índice', () => {
  assert.deepStrictEqual(P.decodificarPonIdx(268567040), { rack: 1, slot: 2, puerto: 2 });
  assert.deepStrictEqual(P.decodificarPonIdx(268501248), { rack: 1, slot: 1, puerto: 1 });
  assert.deepStrictEqual(P.decodificarPonIdx('268567040'), { rack: 1, slot: 2, puerto: 2 });
});

test('decodificarSerie: Buffer de 8 bytes y texto', () => {
  assert.strictEqual(P.decodificarSerie(Buffer.from('4F505449577A0F4F', 'hex')), 'OPTI577A0F4F');
  assert.strictEqual(P.decodificarSerie(Buffer.from('4F5054490000ABCD', 'hex')), 'OPTI0000ABCD');
  assert.strictEqual(P.decodificarSerie(Buffer.from('ZTEG\xDD\x26\xFB\x83', 'latin1')), 'ZTEGDD26FB83');
  assert.strictEqual(P.decodificarSerie('HWTC\x25\x03\x12\xA1'), 'HWTC250312A1');
  assert.strictEqual(P.decodificarSerie(null), null);
});

test('variantesSerie: ASCII+hex <-> 16 hex', () => {
  const v = P.variantesSerie('HWTC250312A1');
  assert.ok(v.includes('HWTC250312A1'));
  assert.ok(v.includes('48575443250312A1'));
  assert.ok(P.variantesSerie('48575443250312A1').includes('HWTC250312A1'));
  assert.deepStrictEqual(P.variantesSerie(''), []);
});

test('potencias', () => {
  assert.strictEqual(P.potenciaOnu(5127), -19.75);
  assert.strictEqual(P.potenciaOnu(65535), null);
  // Señal muy baja: crudo con signo envuelto (100.62 se mostraba antes; NetNumen ≈ -30)
  assert.strictEqual(P.potenciaOnu(65310), -30.45);
  assert.strictEqual(P.potenciaOnu(65000), -31.07);
  assert.strictEqual(P.potenciaOnu(null), null);
  assert.strictEqual(P.potenciaOlt(-25654), -25.65);
  assert.strictEqual(P.potenciaOlt(-80000), null);
  assert.strictEqual(P.potenciaOlt(-70000), null);
});

test('mapearEstado', () => {
  const z = P.PERFILES.ZXAN;
  assert.deepStrictEqual(P.mapearEstado(z, 3), { estado: 'working', grupo: 'working' });
  assert.deepStrictEqual(P.mapearEstado(z, 1), { estado: 'LOS', grupo: 'los' });
  assert.deepStrictEqual(P.mapearEstado(z, 4), { estado: 'DyingGasp', grupo: 'dyingGasp' });
  assert.deepStrictEqual(P.mapearEstado(z, 6), { estado: 'OffLine', grupo: 'offline' });
  assert.strictEqual(P.mapearEstado(z, 2).grupo, 'sincronizando');
  assert.deepStrictEqual(P.mapearEstado(z, 99), { estado: 'desconocido', grupo: 'otros' });
});

test('familiaDeModelo', () => {
  assert.strictEqual(P.familiaDeModelo('C320'), 'ZXAN');
  assert.strictEqual(P.familiaDeModelo('c300'), 'ZXAN');
  assert.strictEqual(P.familiaDeModelo('C600'), 'TITAN');
  assert.strictEqual(P.familiaDeModelo('C620'), 'TITAN');
  assert.strictEqual(P.familiaDeModelo('XYZ'), null);
  assert.strictEqual(P.PERFILES.TITAN.validado, true);
});

test('armarArbol con varbinds simulados', () => {
  const o = P.PERFILES.ZXAN.oids;
  const vb = (base, suf, value) => ({ oid: `${base}.${suf}`, value });
  const sn = Buffer.from('4F505449577A0F4F', 'hex');
  const t = (base, filas) => aMapa(base, filas.map(([s, v]) => vb(base, s, v)));
  const tablas = {
    nombre:      t(o.nombre,      [['268567040.1', Buffer.from('JUAN PEREZ')], ['268567040.8', Buffer.from('8')]]),
    descripcion: t(o.descripcion, []),
    tipo:        t(o.tipo,        [['268567040.1', Buffer.from('F670L')]]),
    serie:       t(o.serie,       [['268567040.1', sn], ['268567040.8', Buffer.from('ZTEG\x00\x00\x00\x01', 'latin1')]]),
    fase:        t(o.fase,        [['268567040.1', 3], ['268567040.8', 6], ['268501248.1', 1]]),
    rxOnu:       t(o.rxOnu,       [['268567040.1.1', 5127], ['268567040.8.1', 65535]]),
    txOnu:       t(o.txOnu,       [['268567040.1.1', 17000]]),
    rxOlt:       t(o.rxOlt,       [['268567040.1', -23260]]),
  };
  const ifNames = new Map([['1', Buffer.from('gpon_1/2/2')], ['2', Buffer.from('gpon_1/2/3')], ['3', Buffer.from('gei_1/3/1')]]);
  const ifOper = new Map([['1', 1], ['2', 2]]);
  const slots = armarArbol(P.PERFILES.ZXAN, tablas, ifNames, ifOper);

  assert.deepStrictEqual(slots.map(s => s.slot), [1, 2]);
  const s2 = slots[1];
  assert.deepStrictEqual(s2.puertos.map(p => [p.puerto, p.estado]), [['1/2/2', 'up'], ['1/2/3', 'down']]);
  const p22 = s2.puertos[0];
  assert.deepStrictEqual(p22.contadores, { working: 1, sincronizando: 0, los: 0, dyingGasp: 0, offline: 1, otros: 0, total: 2 });
  const [a, b] = p22.onus;
  assert.strictEqual(a.nombre, 'JUAN PEREZ');
  assert.strictEqual(a.serie, 'OPTI577A0F4F');
  assert.strictEqual(a.estado, 'working');
  assert.strictEqual(a.rxOnu, -19.75);
  assert.strictEqual(a.rxOlt, -23.26);
  assert.strictEqual(b.nombre, null);   // nombre == onuId → sin nombre
  assert.strictEqual(b.rxOnu, null);
  assert.strictEqual(b.estado, 'OffLine');
  // Puerto sin ifName pero con ONU (1/1/1) se crea igual
  assert.strictEqual(slots[0].puertos[0].puerto, '1/1/1');
  assert.strictEqual(slots[0].puertos[0].contadores.los, 1);
});

test('TITAN: decodificación del ifIndex (slot byte 2, puerto byte 1)', () => {
  assert.deepStrictEqual(P.decodificarIfIndexTitan(285278977), { rack: 1, slot: 3, puerto: 1 });
  assert.deepStrictEqual(P.decodificarIfIndexTitan(285279233), { rack: 1, slot: 4, puerto: 1 });
  assert.deepStrictEqual(P.decodificarIdx(P.PERFILES.TITAN, '285278977'), { rack: 1, slot: 3, puerto: 1 });
  assert.deepStrictEqual(P.decodificarIdx(P.PERFILES.ZXAN, 268567040), { rack: 1, slot: 2, puerto: 2 });
  assert.strictEqual(P.ponIdxDe(P.PERFILES.TITAN, 3, 1), 285278977);
  assert.strictEqual(P.ponIdxDe(P.PERFILES.ZXAN, 2, 2), 268567040);
  assert.strictEqual(P.nombrePuerto(P.PERFILES.TITAN, 3, 1), 'gpon_olt-1/3/1');
});

test('TITAN: mapa de estados (4 working, 5 DyingGasp)', () => {
  const t = P.PERFILES.TITAN;
  assert.deepStrictEqual(P.mapearEstado(t, 4), { estado: 'working', grupo: 'working' });
  assert.deepStrictEqual(P.mapearEstado(t, 5), { estado: 'DyingGasp', grupo: 'dyingGasp' });
  assert.strictEqual(P.mapearEstado(t, 2).grupo, 'los');
  assert.strictEqual(P.mapearEstado(t, 7).grupo, 'offline');
  assert.deepStrictEqual(P.mapearEstado(t, 99), { estado: 'desconocido', grupo: 'otros' });
});

test('TITAN: conversiones con valores reales de la CLI (puerto 1/3/1)', () => {
  assert.strictEqual(P.potenciaOnu(4621), -20.76);   // ONU 1 Rx ONU -20.758
  assert.strictEqual(P.potenciaOnu(2456), -25.09);   // ONU 4 Rx ONU -25.088
  assert.strictEqual(P.potenciaOnu(16149), 2.3);     // ONU 4 Tx ONU 2.298
  assert.strictEqual(P.potenciaOlt(-25554), -25.55); // ONU 1 Rx OLT
  assert.strictEqual(P.potenciaOlt(-27239), -27.24); // ONU 4 Rx OLT
  assert.strictEqual(P.potenciaOlt(-80000), null);   // sin dato
});

test('armarArbol TITAN con varbinds simulados', () => {
  const o = P.PERFILES.TITAN.oids;
  const vb = (base, suf, value) => ({ oid: `${base}.${suf}`, value });
  const t = (base, filas) => aMapa(base, filas.map(([s, v]) => vb(base, s, v)));
  const tablas = {
    nombre:      t(o.nombre,      [['285278977.1', Buffer.from('MELENDEZ CARO')], ['285278977.5', Buffer.from('PEREZ')]]),
    descripcion: t(o.descripcion, []),
    tipo:        t(o.tipo,        [['285278977.1', Buffer.from('ZTE-F625')]]),
    serie:       t(o.serie,       [['285278977.1', Buffer.from('4446 24A6D03F84'.replace(' ', ''), 'hex')]]),
    fase:        t(o.fase,        [['285278977.1', 4], ['285278977.5', 5]]),
    rxOnu:       t(o.rxOnu,       [['285278977.1.1', 4621], ['285278977.5.1', 65535]]),
    txOnu:       t(o.txOnu,       [['285278977.1.1', 16149], ['285278977.5.1', 65535]]),
    rxOlt:       t(o.rxOlt,       [['285278977.1', -25554], ['285278977.5', -80000]]),
  };
  const ifNames = new Map([['285278977', Buffer.from('gpon_olt-1/3/1')], ['285279233', Buffer.from('gpon_olt-1/4/1')]]);
  const ifOper = new Map([['285278977', 1], ['285279233', 2]]);
  const slots = armarArbol(P.PERFILES.TITAN, tablas, ifNames, ifOper);
  assert.deepStrictEqual(slots.map(s => s.slot), [3, 4]);
  const p = slots[0].puertos[0];
  assert.strictEqual(p.puerto, '1/3/1');
  assert.strictEqual(p.nombre, 'gpon_olt-1/3/1');
  assert.strictEqual(p.ponIdx, 285278977);
  assert.deepStrictEqual(p.contadores, { working: 1, sincronizando: 0, los: 0, dyingGasp: 1, offline: 0, otros: 0, total: 2 });
  const [a, b] = p.onus;
  assert.strictEqual(a.estado, 'working');
  assert.strictEqual(a.rxOnu, -20.76);
  assert.strictEqual(a.txOnu, 2.3);
  assert.strictEqual(a.rxOlt, -25.55);
  assert.strictEqual(b.estado, 'DyingGasp');
  assert.strictEqual(b.rxOnu, null);
  assert.strictEqual(b.rxOlt, null);
});

test('oidDePuerto: prefijo acotado al puerto (ZXAN y TITAN)', () => {
  const z = P.PERFILES.ZXAN, t = P.PERFILES.TITAN;
  assert.strictEqual(P.oidDePuerto(z, 'rxOnu', 2, 2), `${z.oids.rxOnu}.268567040`);
  assert.strictEqual(P.oidDePuerto(t, 'nombre', 3, 1), `${t.oids.nombre}.285278977`);
  assert.strictEqual(P.oidDePuerto(z, 'fase', 1, 1), `${z.oids.fase}.268501248`);
});

test('maxRepeticiones por perfil y grupoDeEstado', () => {
  assert.ok(P.PERFILES.TITAN.maxRepeticiones >= 25);
  assert.ok(P.PERFILES.ZXAN.maxRepeticiones >= 25);
  assert.strictEqual(P.grupoDeEstado(P.PERFILES.TITAN, 'working'), 'working');
  assert.strictEqual(P.grupoDeEstado(P.PERFILES.TITAN, 'DyingGasp'), 'dyingGasp');
  assert.strictEqual(P.grupoDeEstado(P.PERFILES.ZXAN, 'LOS'), 'los');
  assert.strictEqual(P.grupoDeEstado(P.PERFILES.ZXAN, 'rarisimo'), 'otros');
});

test('armarArbolBase: árbol desde onu_estado_actual, sin potencias', () => {
  const filas = [
    { puerto: '1/3/2', onuId: 2, serie: 'ZTEG00000002', nombre: null, estado: 'OffLine', actualizadoEn: new Date() },
    { puerto: '1/3/1', onuId: 1, serie: 'ZTEG00000001', nombre: 'JUAN', estado: 'working', actualizadoEn: new Date() },
    { puerto: '1/4/1', onuId: 1, serie: null, nombre: null, estado: 'DyingGasp', actualizadoEn: new Date() },
    { puerto: 'raro', onuId: 9, serie: null, nombre: null, estado: 'working', actualizadoEn: new Date() },
  ];
  const slots = armarArbolBase(P.PERFILES.TITAN, filas);
  assert.deepStrictEqual(slots.map(s => s.slot), [3, 4]);
  assert.deepStrictEqual(slots[0].puertos.map(p => p.puerto), ['1/3/1', '1/3/2']);
  const p31 = slots[0].puertos[0];
  assert.strictEqual(p31.nombre, 'gpon_olt-1/3/1');
  assert.strictEqual(p31.onus[0].nombre, 'JUAN');
  assert.strictEqual(p31.onus[0].grupo, 'working');
  assert.strictEqual(p31.onus[0].rxOnu, null);
  assert.strictEqual(p31.contadores.working, 1);
  assert.strictEqual(slots[0].puertos[1].contadores.offline, 1);
  assert.strictEqual(slots[1].puertos[0].contadores.dyingGasp, 1);
  assert.strictEqual(P.PERFILES.TITAN.familia, 'TITAN');
  assert.strictEqual(slots[0].puertos[0].ponIdx, 285278977);
});

test('armarPuerto + fusionarPuerto: reemplaza solo ese puerto del árbol', () => {
  const perfil = P.PERFILES.TITAN, o = perfil.oids;
  const t = (base, filas) => aMapa(base, filas.map(([suf, value]) => ({ oid: `${base}.${suf}`, value })));
  const tablas = {
    nombre: t(o.nombre, [['285278977.1', Buffer.from('JUAN')]]),
    descripcion: t(o.descripcion, []), tipo: t(o.tipo, []),
    serie: t(o.serie, [['285278977.1', Buffer.from('ZTEG00000001')]]),
    fase: t(o.fase, [['285278977.1', 4]]),
    rxOnu: t(o.rxOnu, [['285278977.1.1', 4621]]), txOnu: t(o.txOnu, []), rxOlt: t(o.rxOlt, [['285278977.1', -25554]]),
  };
  const nuevo = armarPuerto(perfil, 3, 1, tablas, { nombre: 'gpon_olt-1/3/1', estado: 'down' });
  assert.strictEqual(nuevo.puerto, '1/3/1');
  assert.strictEqual(nuevo.estado, 'down');           // conserva el estado conocido del puerto
  assert.strictEqual(nuevo.onus[0].rxOnu, -20.76);
  assert.strictEqual(nuevo.ponIdx, 285278977);

  const viejo = armarArbolBase(perfil, [
    { puerto: '1/3/1', onuId: 1, serie: 'X', nombre: null, estado: 'OffLine' },
    { puerto: '1/3/2', onuId: 5, serie: 'Y', nombre: null, estado: 'working' },
  ]);
  const p32 = viejo[0].puertos[1];
  fusionarPuerto(viejo, nuevo);
  assert.strictEqual(viejo[0].puertos[0].onus[0].rxOnu, -20.76);   // 1/3/1 reemplazado
  assert.strictEqual(viejo[0].puertos[1], p32);                    // 1/3/2 intacto
  // Puerto nuevo en tarjeta nueva: se agrega y queda ordenado
  const otro = armarPuerto(perfil, 2, 7, { nombre: new Map(), descripcion: new Map(), tipo: new Map(), serie: new Map(), fase: new Map() });
  assert.strictEqual(otro.contadores.total, 0);
  assert.strictEqual(otro.puerto, '1/2/7');
  fusionarPuerto(viejo, otro);
  assert.deepStrictEqual(viejo.map(s => s.slot), [2, 3]);
});
