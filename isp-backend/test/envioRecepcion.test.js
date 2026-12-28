const test = require('node:test');
const assert = require('node:assert');
const { puedeMarcarYaRegistrado, validarYaRegistrado, calcularMontos, validarConfig } = require('../src/utils/envioRecepcion');

const detalles = [{ id: 1, productoId: 10, cantidad: 5 }, { id: 2, productoId: 20, cantidad: 3 }];

test('permisos', () => {
  assert.equal(puedeMarcarYaRegistrado({ rol: 'SUPERADMIN', activo: false }), true);
  assert.equal(puedeMarcarYaRegistrado({ rol: 'ADMIN', usuarioSedeId: 'a', envioSedeId: 'a', activo: true }), true);
  assert.equal(puedeMarcarYaRegistrado({ rol: 'ADMIN', usuarioSedeId: 'a', envioSedeId: 'a', activo: false }), false);
  assert.equal(puedeMarcarYaRegistrado({ rol: 'ADMIN', usuarioSedeId: 'a', envioSedeId: 'b', activo: true }), false);
  assert.equal(puedeMarcarYaRegistrado({ rol: 'OPERADOR_NOC', usuarioSedeId: 'a', envioSedeId: 'a', activo: true }), false);
});

test('validación de entrada', () => {
  assert.equal(validarYaRegistrado(undefined, detalles).marcas.size, 0);
  assert.equal(validarYaRegistrado([{ detalleId: 1 }], detalles, 'ok').ok, false);
  const v = validarYaRegistrado([{ detalleId: 1 }, 2], detalles, 'ya entró por entrada');
  assert.equal(v.ok, true);
  assert.equal(v.marcas.get(1), 5);
  assert.equal(v.marcas.get(2), 3);
  assert.equal(validarYaRegistrado([{ detalleId: 1, cantidad: 6 }], detalles, 'comentario').ok, false);
  assert.equal(validarYaRegistrado([{ detalleId: 1, cantidad: 0 }], detalles, 'comentario').ok, false);
  assert.equal(validarYaRegistrado([{ detalleId: 9 }], detalles, 'comentario').ok, false);
  assert.equal(validarYaRegistrado([1, 1], detalles, 'comentario').ok, false);
  assert.equal(validarYaRegistrado('x', detalles, 'comentario').ok, false);
  assert.equal(validarYaRegistrado([{ detalleId: 1, cantidad: 2 }], detalles, 'comentario').marcas.get(1), 2);
});

test('montos', () => {
  const marcas = new Map([[1, 2], [2, 3]]);
  const m = calcularMontos(detalles, marcas, new Map([[10, 100], [20, 1]]));
  assert.deepEqual(m.map(x => x.sumarSede), [3, 0]);
  assert.deepEqual(m.map(x => x.descontarTotal), [2, 1]);
  assert.equal(m[1].ajustado, true);
  const sin = calcularMontos(detalles, new Map());
  assert.deepEqual(sin.map(x => x.sumarSede), [5, 3]);
});

test('config', () => {
  assert.equal(validarConfig({ activo: true }).ok, true);
  assert.equal(validarConfig({ activo: 'si' }).ok, false);
});
