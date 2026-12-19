// node --test test/monitoreo.test.js   (sin BD ni red)
const test = require('node:test');
const assert = require('node:assert');
const L = require('../src/controllers/olt/monitoreo.logica');
const { asociarOlts, serializarVarbinds } = require('../src/jobs/snmpTraps');

const CFG = L.CONFIG_PREDETERMINADA;
const AHORA = new Date('2026-12-14T15:00:00Z');

// Arma una lectura: espec = { '1/2/2': ['working','LOS',...], ... } (ONU ids desde 1)
const lectura = (espec, down = []) => {
  const onus = [], puertos = [];
  for (const [puerto, estados] of Object.entries(espec)) {
    puertos.push({ puerto, slot: Number(puerto.split('/')[1]), estado: down.includes(puerto) ? 'down' : 'up' });
    estados.forEach((estado, i) => onus.push({ puerto, slot: Number(puerto.split('/')[1]), onuId: i + 1, serie: `SN${puerto}${i}`, nombre: `cli-${i + 1}`, estado }));
  }
  return { onus, puertos };
};
const comoPrevio = (lec) => new Map(lec.onus.map(o => [L.claveOnu(o.puerto, o.onuId), { ...o }]));

// Corre una "lectura" completa contra un estado previo y devuelve resultado de detectarAlertas
const correr = (previa, nueva, { abiertas = [], recientes = [], primeraVez = false } = {}) => {
  const previo = primeraVez ? new Map() : comoPrevio(previa);
  const cmp = L.compararEstados(previo, nueva.onus, { primeraVez });
  const r = L.detectarAlertas({ oltNombre: 'OLT-T', lectura: nueva, eventos: cmp.eventos, recientes, abiertas, cfg: CFG, primeraVez, ahora: AHORA });
  return { cmp, ...r };
};
const W = (n) => Array(n).fill('working');
const con = (base, cambios) => base.map((e, i) => (cambios[i] ?? e));

test('línea base: sin eventos ni alertas aunque haya ONUs caídas', () => {
  const nueva = lectura({ '1/2/2': ['LOS', 'LOS', 'LOS', 'LOS', 'LOS', 'working'] });
  const r = correr(null, nueva, { primeraVez: true });
  assert.strictEqual(r.cmp.eventos.length, 0);
  assert.strictEqual(r.cmp.upserts.length, 6);
  assert.deepStrictEqual([r.crear, r.actualizar, r.resolver], [[], [], []]);
});

test('segunda lectura igual: no hay eventos falsos', () => {
  const l = lectura({ '1/2/2': ['working', 'LOS', 'OffLine', 'working'] });
  const r = correr(l, lectura({ '1/2/2': ['working', 'LOS', 'OffLine', 'working'] }));
  assert.strictEqual(r.cmp.eventos.length, 0);
  assert.strictEqual(r.cmp.upserts.length, 0);
  assert.strictEqual(r.crear.length, 0);
});

test('4 ONUs working → LOS en un puerto: alerta CAJA', () => {
  const previa = lectura({ '1/2/2': W(10) });
  const nueva = lectura({ '1/2/2': con(W(10), { 0: 'LOS', 1: 'LOS', 2: 'LOS', 3: 'LOS' }) });
  const r = correr(previa, nueva);
  assert.strictEqual(r.cmp.eventos.length, 4);
  assert.strictEqual(r.crear.length, 1);
  assert.strictEqual(r.crear[0].tipo, 'CAJA');
  assert.strictEqual(r.crear[0].puerto, '1/2/2');
  assert.strictEqual(r.crear[0].cantidad, 4);
  assert.match(r.crear[0].mensaje, /caja\/splitter caído en OLT-T puerto 1\/2\/2: 4 clientes en LOS/);
});

test('3 ONUs en LOS: no hay alerta', () => {
  const r = correr(lectura({ '1/2/2': W(10) }), lectura({ '1/2/2': con(W(10), { 0: 'LOS', 1: 'LOS', 2: 'LOS' }) }));
  assert.strictEqual(r.crear.length, 0);
});

test('caída partida en dos lecturas: suma las de los últimos 10 min', () => {
  const previa = lectura({ '1/2/2': con(W(10), { 0: 'LOS', 1: 'LOS' }) });
  const nueva = lectura({ '1/2/2': con(W(10), { 0: 'LOS', 1: 'LOS', 2: 'LOS', 3: 'LOS' }) });
  const hace5 = new Date(AHORA.getTime() - 5 * 60000);
  const recientes = [0, 1].map(i => ({ puerto: '1/2/2', onuId: i + 1, estadoAnterior: 'working', estadoNuevo: 'LOS', ocurridoEn: hace5 }));
  const r = correr(previa, nueva, { recientes });
  assert.strictEqual(r.crear.length, 1);
  assert.strictEqual(r.crear[0].cantidad, 4);
  // fuera de la ventana no cuenta
  const viejos = recientes.map(e => ({ ...e, ocurridoEn: new Date(AHORA.getTime() - 30 * 60000) }));
  assert.strictEqual(correr(previa, nueva, { recientes: viejos }).crear.length, 0);
});

test('todo un puerto caído: PUERTO (y no CAJA)', () => {
  const r = correr(lectura({ '1/2/3': W(6) }), lectura({ '1/2/3': Array(6).fill('LOS') }));
  assert.deepStrictEqual(r.crear.map(a => a.tipo), ['PUERTO']);
  assert.strictEqual(r.crear[0].cantidad, 6);
});

test('puerto con ifOperStatus down: PUERTO', () => {
  const r = correr(lectura({ '1/2/3': W(3) }), lectura({ '1/2/3': ['OffLine', 'OffLine', 'LOS'] }, ['1/2/3']));
  assert.deepStrictEqual(r.crear.map(a => a.tipo), ['PUERTO']);
  assert.strictEqual(r.crear[0].detalle.causa, 'puerto_down');
});

test('un puerto con todas las ONUs offline desde antes no alerta', () => {
  const l = lectura({ '1/2/3': ['OffLine', 'OffLine', 'LOS'] });
  assert.strictEqual(correr(l, lectura({ '1/2/3': ['OffLine', 'OffLine', 'LOS'] })).crear.length, 0);
});

test('todo un slot caído: una TARJETA y ningún PUERTO duplicado', () => {
  const previa = lectura({ '1/2/1': W(4), '1/2/2': W(5), '1/2/3': W(3), '1/3/1': W(4) });
  const nueva = lectura({ '1/2/1': Array(4).fill('LOS'), '1/2/2': Array(5).fill('LOS'), '1/2/3': Array(3).fill('LOS'), '1/3/1': W(4) });
  const r = correr(previa, nueva);
  assert.deepStrictEqual(r.crear.map(a => a.tipo), ['TARJETA']);
  assert.strictEqual(r.crear[0].slot, 2);
  assert.strictEqual(r.crear[0].cantidad, 12);
  assert.deepStrictEqual(r.crear[0].detalle.puertos, ['1/2/1', '1/2/2', '1/2/3']);
});

test('con TARJETA abierta no se crean PUERTO del mismo slot', () => {
  const previa = lectura({ '1/2/1': W(3), '1/2/2': W(3) });
  const nueva = lectura({ '1/2/1': Array(3).fill('LOS'), '1/2/2': W(3) });
  const abiertas = [{ id: 't1', tipo: 'TARJETA', slot: 2, puerto: null, detalle: { onus: [] } }];
  const r = correr(previa, nueva, { abiertas });
  assert.strictEqual(r.crear.length, 0);
});

test('4 ONUs en DyingGasp: CORTE_LUZ', () => {
  const r = correr(lectura({ '1/1/4': W(8) }), lectura({ '1/1/4': con(W(8), { 0: 'DyingGasp', 1: 'DyingGasp', 2: 'DyingGasp', 3: 'DyingGasp' }) }));
  assert.deepStrictEqual(r.crear.map(a => a.tipo), ['CORTE_LUZ']);
  assert.match(r.crear[0].mensaje, /corte de luz/);
});

test('alerta abierta del mismo tipo/puerto: se actualiza, no se duplica', () => {
  const previa = lectura({ '1/2/2': con(W(10), { 0: 'LOS', 1: 'LOS', 2: 'LOS', 3: 'LOS' }) });
  const nueva = lectura({ '1/2/2': con(W(10), { 0: 'LOS', 1: 'LOS', 2: 'LOS', 3: 'LOS', 4: 'LOS' }) });
  const abiertas = [{ id: 'a1', tipo: 'CAJA', slot: 2, puerto: '1/2/2', detalle: { onus: [0, 1, 2, 3].map(i => ({ puerto: '1/2/2', onuId: i + 1, estado: 'LOS' })) } }];
  const recientes = [0, 1, 2, 3].map(i => ({ puerto: '1/2/2', onuId: i + 1, estadoAnterior: 'working', estadoNuevo: 'LOS', ocurridoEn: new Date(AHORA.getTime() - 60000) }));
  const r = correr(previa, nueva, { abiertas, recientes });
  assert.strictEqual(r.crear.length, 0);
  assert.strictEqual(r.actualizar.length, 1);
  assert.strictEqual(r.actualizar[0].id, 'a1');
  assert.strictEqual(r.actualizar[0].cantidad, 5);
});

test('recuperación: >= 80 % vuelve a working → resuelta; 50 % no', () => {
  const abiertas = [{ id: 'a1', tipo: 'CAJA', slot: 2, puerto: '1/2/2', detalle: { onus: [1, 2, 3, 4, 5].map(i => ({ puerto: '1/2/2', onuId: i, estado: 'LOS' })) } }];
  const previa = lectura({ '1/2/2': Array(10).fill('LOS').fill('working', 5) });
  const casi = correr(previa, lectura({ '1/2/2': con(W(10), { 4: 'LOS' }) }), { abiertas });
  assert.deepStrictEqual(casi.resolver.map(x => x.id), ['a1']);
  const poco = correr(previa, lectura({ '1/2/2': con(Array(10).fill('LOS').fill('working', 5), { 0: 'working', 1: 'working' }) }), { abiertas });
  assert.strictEqual(poco.resolver.length, 0);
});

test('PUERTO por puerto down se resuelve cuando el puerto vuelve a up', () => {
  const abiertas = [{ id: 'p1', tipo: 'PUERTO', slot: 2, puerto: '1/2/3', detalle: { causa: 'puerto_down', onus: [{ puerto: '1/2/3', onuId: 1 }] } }];
  const r = correr(lectura({ '1/2/3': ['LOS'] }, ['1/2/3']), lectura({ '1/2/3': ['LOS'] }), { abiertas });
  assert.deepStrictEqual(r.resolver.map(x => x.id), ['p1']);
});

test('ONUs desaparecidas se borran del estado sin eventos', () => {
  const r = correr(lectura({ '1/2/2': W(3) }), lectura({ '1/2/2': W(2) }));
  assert.deepStrictEqual(r.cmp.borrar, [{ puerto: '1/2/2', onuId: 3 }]);
  assert.strictEqual(r.cmp.eventos.length, 0);
});

test('OLT sin respuesta: alerta con 2 fallos seguidos, no con 1, ni si ya hay abierta', () => {
  assert.strictEqual(L.evaluarFalloOlt({ fallosConsecutivos: 1, abierta: null }), 'nada');
  assert.strictEqual(L.evaluarFalloOlt({ fallosConsecutivos: 2, abierta: null }), 'crear');
  assert.strictEqual(L.evaluarFalloOlt({ fallosConsecutivos: 3, abierta: { id: 'x' } }), 'nada');
});

test('resumen por puerto cuenta cada grupo', () => {
  const l = lectura({ '1/2/2': ['working', 'working', 'LOS', 'DyingGasp', 'OffLine', 'syncMib'] });
  assert.deepStrictEqual(L.resumenPorPuerto(l.onus, l.puertos)[0], { puerto: '1/2/2', total: 6, working: 2, los: 1, dyingGasp: 1, offline: 1, otros: 1 });
});

test('segmentos de la línea de tiempo y caídas', () => {
  const evs = [
    { estadoAnterior: 'working', estadoNuevo: 'LOS', ocurridoEn: '2026-12-14T10:00:00Z' },
    { estadoAnterior: 'LOS', estadoNuevo: 'working', ocurridoEn: '2026-12-14T11:00:00Z' },
  ];
  const segs = L.armarSegmentos({ eventos: evs, actual: { estado: 'working' }, desde: '2026-12-14T09:00:00Z', hasta: '2026-12-14T12:00:00Z' });
  assert.deepStrictEqual(segs.map(s => s.estado), ['working', 'LOS', 'working']);
  assert.strictEqual(segs[1].desde, '2026-12-14T10:00:00.000Z');
  assert.strictEqual(L.contarCaidas(evs), 1);
  const sin = L.armarSegmentos({ eventos: [], actual: { estado: 'LOS' }, desde: '2026-12-14T09:00:00Z', hasta: '2026-12-14T12:00:00Z' });
  assert.deepStrictEqual(sin.map(s => s.estado), ['LOS']);
});

test('configuración: validar y normalizar', () => {
  assert.ok(L.validarConfig(CFG).ok);
  assert.ok(!L.validarConfig({ ...CFG, intervaloMin: 1 }).ok);
  assert.ok(!L.validarConfig({ ...CFG, activo: 'si' }).ok);
  assert.deepStrictEqual(L.normalizarConfig(null), CFG);
  assert.strictEqual(L.normalizarConfig({ umbralCaja: 6, intervaloMin: 'x' }).umbralCaja, 6);
});

test('traps: asociar OLT por IP (NAT), afinar por nombre, serializar varbinds', () => {
  const olts = [
    { id: 'a', nombre: 'OLT NUEVA CAJAMARCA', direccionIp: '191.97.56.178', snmpCommunity: 'x' },
    { id: 'b', nombre: 'OLT SORITOR', direccionIp: '191.97.56.178', snmpCommunity: 'y' },
    { id: 'c', nombre: 'OTRA', direccionIp: '1.2.3.4', snmpCommunity: 'x' },
  ];
  assert.deepStrictEqual(asociarOlts(olts, '191.97.56.178', [], null).map(o => o.id), ['a', 'b']);
  assert.deepStrictEqual(asociarOlts(olts, '191.97.56.178', [{ texto: 'olt soritor' }], null).map(o => o.id), ['b']);
  assert.deepStrictEqual(asociarOlts(olts, '191.97.56.178', [], 'y').map(o => o.id), ['b']);
  assert.deepStrictEqual(asociarOlts(olts, '127.0.0.1', [], null), []);
  const s = serializarVarbinds([{ oid: '1.2.3', type: 4, value: Buffer.from('4142', 'hex') }, { oid: '1.2.4', type: 2, value: 5 }]);
  assert.strictEqual(s[0].valor, '4142');
  assert.strictEqual(s[0].texto, 'AB');
  assert.strictEqual(s[1].valor, 5);
});

test('OLT_SIN_RESPUESTA no genera notificación ni Telegram; el resto sí', () => {
  assert.strictEqual(L.generaNotificacion('OLT_SIN_RESPUESTA'), false);
  for (const t of ['CAJA', 'PUERTO', 'TARJETA', 'CORTE_LUZ']) assert.strictEqual(L.generaNotificacion(t), true);
});

test('notificarAlerta / notificarResuelta ignoran OLT_SIN_RESPUESTA (sin tocar BD)', async () => {
  const prisma = require('../src/utils/prisma');
  const svc = require('../src/controllers/olt/monitoreo.service');
  let llamadas = 0;
  const orig = prisma.notificacion.create;
  prisma.notificacion.create = async () => { llamadas++; return {}; };
  try {
    await svc.notificarAlerta({ tipo: 'OLT_SIN_RESPUESTA', mensaje: 'x' }, { id: 'o', nombre: 'OLT' });
    await svc.notificarResuelta({ tipo: 'OLT_SIN_RESPUESTA' }, { id: 'o', nombre: 'OLT' }, 'm');
    assert.strictEqual(llamadas, 0);
  } finally { prisma.notificacion.create = orig; }
});

test('el resumen excluye OLT_SIN_RESPUESTA de activas/sinVer y el listado la oculta sin tipo', async () => {
  const prisma = require('../src/utils/prisma');
  const ctrl = require('../src/controllers/olt/monitoreo.controller');
  const origG = prisma.oltAlerta.groupBy, origC = prisma.oltAlerta.count, origF = prisma.oltAlerta.findMany;
  const origO = prisma.olt.findMany; prisma.olt.findMany = async () => [];
  let whereSinVer, whereLista;
  prisma.oltAlerta.groupBy = async () => [{ tipo: 'CAJA', _count: { _all: 2 } }, { tipo: 'OLT_SIN_RESPUESTA', _count: { _all: 3 } }];
  prisma.oltAlerta.count = async ({ where }) => { whereSinVer = where; return 1; };
  prisma.oltAlerta.findMany = async ({ where }) => { whereLista = where; return []; };
  const res = () => { const r = { json: (b) => { r.body = b; } }; return r; };
  try {
    const r = res();
    await ctrl.resumenAlertas({ usuario: { rol: 'SUPERADMIN' } }, r, (e) => { throw e; });
    assert.strictEqual(r.body.activas, 2);
    assert.strictEqual(r.body.sinRespuesta, 3);
    assert.deepStrictEqual(whereSinVer.tipo, { notIn: ['OLT_SIN_RESPUESTA'] });
    await ctrl.listarAlertas({ usuario: { rol: 'SUPERADMIN' }, query: {} }, res(), (e) => { throw e; });
    assert.deepStrictEqual(whereLista.tipo, { notIn: ['OLT_SIN_RESPUESTA'] });
    await ctrl.listarAlertas({ usuario: { rol: 'SUPERADMIN' }, query: { tipo: 'OLT_SIN_RESPUESTA' } }, res(), (e) => { throw e; });
    assert.strictEqual(whereLista.tipo, 'OLT_SIN_RESPUESTA');
  } finally { prisma.oltAlerta.groupBy = origG; prisma.oltAlerta.count = origC; prisma.oltAlerta.findMany = origF; prisma.olt.findMany = origO; }
});

test('vaPorWhatsApp: solo puerto, caja, corte de luz y tarjeta', () => {
  const L2 = require('../src/controllers/olt/monitoreo.logica');
  for (const t of ['PUERTO', 'CAJA', 'CORTE_LUZ', 'TARJETA']) assert.strictEqual(L2.vaPorWhatsApp(t), true);
  assert.strictEqual(L2.vaPorWhatsApp('OLT_SIN_RESPUESTA'), false);
});
