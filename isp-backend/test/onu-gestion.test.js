// node --test test/onu-gestion.test.js   (sin BD ni red)
const test = require('node:test');
const assert = require('node:assert');
const { sanearNombreOnu, buildComandosRenombrar } = require('../src/controllers/olt/zte.commands');
const G = require('../src/controllers/olt/onu-gestion.logica');

test('sanearNombreOnu: espacios, tildes, caracteres raros y largo', () => {
  assert.strictEqual(sanearNombreOnu('  Juan Pérez  López '), 'Juan Perez Lopez');
  assert.strictEqual(sanearNombreOnu('VASQUEZ JHORDAN 88025'), 'VASQUEZ JHORDAN 88025');
  assert.strictEqual(sanearNombreOnu('SOPLIN OCAMPO 5896 / 300'), 'SOPLIN OCAMPO 5896 / 300');
  assert.strictEqual(sanearNombreOnu('NUÑEZ (casa) A-B, C.D & E'), 'NUNEZ (casa) A-B, C.D & E');
  assert.strictEqual(sanearNombreOnu('Casa #5 ?norte!'), 'Casa 5 norte');
  assert.strictEqual(sanearNombreOnu('x'.repeat(80)).length, 64);
  assert.strictEqual(sanearNombreOnu('***'), '');
  assert.strictEqual(sanearNombreOnu(''), '');
  assert.strictEqual(sanearNombreOnu(null), '');
  assert.strictEqual(sanearNombreOnu('a\nb; reboot'), 'a b reboot'); // sin salto de línea: no puede inyectar comandos
});

test('buildComandosRenombrar: C300/C320', () => {
  for (const modelo of ['C300', 'C320']) {
    assert.deepStrictEqual(buildComandosRenombrar({ slot: 2, pon: 3, onuId: 15, nombre: 'Juan Perez', modeloOlt: modelo }),
      ['configure terminal', 'interface gpon-onu_1/2/3:15', 'name Juan Perez', 'exit', 'exit', 'write']);
  }
});

test('buildComandosRenombrar: C600/C610/C620', () => {
  for (const modelo of ['C600', 'c610', 'C620']) {
    assert.deepStrictEqual(buildComandosRenombrar({ slot: '1', pon: '16', onuId: '128', nombre: 'Ana', modeloOlt: modelo }),
      ['configure terminal', 'interface gpon_onu-1/1/16:128', 'name Ana', 'exit', 'exit', 'write']);
  }
});

test('buildComandosRenombrar: rechaza nombre vacío y números inválidos', () => {
  assert.throws(() => buildComandosRenombrar({ slot: 1, pon: 1, onuId: 1, nombre: '!!!', modeloOlt: 'C300' }), /vacío/);
  assert.throws(() => buildComandosRenombrar({ slot: 1, pon: 'x', onuId: 1, nombre: 'a', modeloOlt: 'C300' }), /inválido/);
  assert.throws(() => buildComandosRenombrar({ slot: 1, pon: 1, onuId: '1; reload', nombre: 'a', modeloOlt: 'C300' }), /inválido/);
});

test('mensajeErrorConexion y salidaRechazada', () => {
  assert.match(G.mensajeErrorConexion(new Error('Telnet timeout (60000ms) en 10.0.0.1:23')), /No se pudo conectar por SSH/);
  assert.match(G.mensajeErrorConexion(Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' })), /No se pudo conectar por SSH/);
  assert.match(G.mensajeErrorConexion(new Error('All configured authentication methods failed')), /usuario o la contraseña/);
  assert.strictEqual(G.salidaRechazada('ZXAN(config)#interface x\n%Error 20201: Invalid input'), true);
  assert.strictEqual(G.salidaRechazada('ZXAN(config-if)#name Juan\nZXAN(config-if)#'), false);
});

const fila = (puerto, onuId, serie, nombre, estado = 'working') => ({ puerto, onuId, serie, nombre, estado });

test('diferenciaSincronizacion: inserta, actualiza y elimina con lectura completa', () => {
  const filas = [fila('1/1/1', 1, 'A1', 'x'), fila('1/1/1', 2, 'A2', 'y'), fila('1/1/1', 3, 'A3', null)];
  const leidas = [fila('1/1/1', 1, 'A1', 'x'), fila('1/1/1', 2, 'A2', 'nuevo', 'LOS'), fila('1/1/2', 1, 'B1', null)];
  const d = G.diferenciaSincronizacion(filas, leidas);
  assert.deepStrictEqual(d.resumen, { nuevas: 1, actualizadas: 1, eliminadas: 1, total: 3, completa: true });
  assert.deepStrictEqual(d.eliminar, [{ puerto: '1/1/1', onuId: 3 }]);
  assert.strictEqual(d.actualizar[0].nombre, 'nuevo');
  assert.strictEqual(d.insertar[0].serie, 'B1');
});

test('diferenciaSincronizacion: solo cambio de estado no actualiza (lo maneja el monitoreo)', () => {
  const d = G.diferenciaSincronizacion([fila('1/1/1', 1, 'A1', 'x')], [fila('1/1/1', 1, 'A1', 'x', 'LOS')]);
  assert.strictEqual(d.actualizar.length, 0);
});

test('diferenciaSincronizacion: sin cambios no actualiza nada', () => {
  const filas = [fila('1/1/1', 1, 'A1', 'x')];
  const d = G.diferenciaSincronizacion(filas, [fila('1/1/1', 1, 'A1', 'x')]);
  assert.deepStrictEqual(d.resumen, { nuevas: 0, actualizadas: 0, eliminadas: 0, total: 1, completa: true });
});

test('diferenciaSincronizacion: lectura incompleta (ONU sin serie) no elimina', () => {
  const filas = [fila('1/1/1', 1, 'A1', 'x'), fila('1/1/1', 2, 'A2', 'y')];
  const d = G.diferenciaSincronizacion(filas, [fila('1/1/1', 1, null, 'x')]);
  assert.strictEqual(d.completa, false);
  assert.deepStrictEqual(d.eliminar, []);
  assert.strictEqual(d.resumen.eliminadas, 0);
  assert.ok(d.motivos.length);
});

test('diferenciaSincronizacion: lectura vacía o muy corta no elimina', () => {
  const filas = Array.from({ length: 20 }, (_, i) => fila('1/1/1', i + 1, `S${i}`, null));
  const vacia = G.diferenciaSincronizacion(filas, []);
  assert.strictEqual(vacia.completa, false);
  assert.strictEqual(vacia.eliminar.length, 0);
  const corta = G.diferenciaSincronizacion(filas, filas.slice(0, 5));
  assert.strictEqual(corta.completa, false);
  assert.strictEqual(corta.eliminar.length, 0);
  const casiCompleta = G.diferenciaSincronizacion(filas, filas.slice(0, 15));
  assert.strictEqual(casiCompleta.completa, true);
  assert.strictEqual(casiCompleta.eliminar.length, 5);
});
