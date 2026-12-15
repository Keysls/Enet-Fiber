// node --test test/codigoOnu.test.js   (sin BD)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const core = require('../src/utils/codigoOnuReglas');

// Reglas como quedarían con la semilla SQL: productos 1=OpticTimes, 2=ZTE, 3=Huawei, 4=Lanly, 5=Dixon (sin vínculo)
const reglas = (extra = {}) => core.REGLAS_SEMILLA.map(r => ({
  ...r,
  ...(extra[r.prefijo] || {}),
  productoIds: { OPTI: [1], ZTEG: [2], HWTC: [3], XPON: [4] }[r.prefijo] || [],
}));
const val = (c, o, rs = reglas()) => core.validarCodigoOnu(c, rs, o);

test('códigos válidos en su modelo', () => {
  let v = val('OPTI577A015F', { productoId: 1 });
  assert.ok(v.valido); assert.strictEqual(v.regla.nombre, 'OpticTimes');
  assert.strictEqual(val('opti 577a-015f', { productoId: 1 }).normalizado, 'OPTI577A015F');
  assert.ok(val('opti 577a-015f', { productoId: 1 }).valido);
  assert.ok(val('ZTEGD91FDFB2', { productoId: 2 }).valido);
  assert.ok(val('XPON23833AA0', { productoId: 4 }).valido);
  assert.ok(val('HWTC058003B7', { productoId: 3 }).valido);
});

test('Huawei 16 hex se convierte solo en su producto', () => {
  let v = val('48575443058003B7', { productoId: 3 });
  assert.ok(v.valido); assert.strictEqual(v.normalizado, 'HWTC058003B7'); assert.ok(v.convertido);
  // producto OpticTimes: Huawei no está en su alcance, no se convierte
  v = val('48575443058003B7', { productoId: 1 });
  assert.ok(!v.valido); assert.notStrictEqual(v.normalizado, 'HWTC058003B7');
  // sin producto o sin reglas vinculadas: no se valida ni se convierte
  v = val('48575443058003B7');
  assert.ok(v.valido); assert.strictEqual(v.normalizado, '48575443058003B7'); assert.ok(!v.convertido);
  // sin la opción convertir_hex16 no convierte
  v = val('48575443058003B7', { productoId: 3 }, reglas({ HWTC: { convertirHex16: false } }));
  assert.ok(!v.valido);
});

test('errores con regla más cercana, formato y ejemplo', () => {
  let v = val('OPCTIC2', { productoId: 1 });
  assert.ok(!v.valido);
  assert.match(v.error, /^OpticTimes: debe ser OPTI \+ 8 caracteres \(0-9, A-F\)\. Ej\.: OPTI577A015F/);
  v = val('ZTE123456789', { productoId: 2 });
  assert.ok(!v.valido); assert.match(v.error, /^ZTE: debe ser ZTEG \+ 8/);
  v = val('OPTI577A0ADF0', { productoId: 1 });
  assert.match(v.error, /tiene 13 caracteres/);
  assert.match(val('OPTI577A0AD/', { productoId: 1 }).error, /sobra "\/"/);
  assert.match(val('').error, /Escribe el código/);
});

test('sugerencia O -> 0 e I/L -> 1', () => {
  let v = val('OPTI577A0ADO', { productoId: 1 });
  assert.ok(!v.valido); assert.strictEqual(v.sugerencia, 'OPTI577A0AD0');
  assert.match(v.error, /O se confunde con el cero/);
  assert.strictEqual(val('OPTI577A0ADI', { productoId: 1 }).sugerencia, 'OPTI577A0AD1');
  assert.strictEqual(val('OPTI577A0ADL', { productoId: 1 }).sugerencia, 'OPTI577A0AD1');
});

test('regla aplica solo a sus modelos: OpticTimes activa no afecta a Dixon', () => {
  const soloOpti = reglas();
  soloOpti.forEach(r => { if (r.prefijo !== 'OPTI') r.activo = false; });
  // Dixon (5) sin vínculos: MAC y texto libre pasan, solo normalizados
  let v = val('70A56A320CED', { productoId: 5 }, soloOpti);
  assert.ok(v.valido); assert.strictEqual(v.normalizado, '70A56A320CED'); assert.strictEqual(v.regla, null);
  v = val('cualquier-cosa 123', { productoId: 5 }, soloOpti);
  assert.ok(v.valido); assert.strictEqual(v.normalizado, 'CUALQUIERCOSA123');
  assert.ok(!val('', { productoId: 5 }, soloOpti).valido);
  // OpticTimes (1): estricto
  v = val('XPON23833AA0', { productoId: 1 }, soloOpti);
  assert.ok(!v.valido);
  assert.ok(val('OPTI577A015F', { productoId: 1 }, soloOpti).valido);
});

test('por modelo: con vínculos solo vale lo suyo', () => {
  let v = val('XPON23833AA0', { productoId: 1 });
  assert.ok(!v.valido);
  assert.match(v.error, /este modelo usa OPTI/);
  assert.ok(val('XPON23833AA0', { productoId: 4 }).valido);
  assert.ok(val('OPTI577A015F', { productoId: 1 }).valido);
  // producto sin vínculos o sin producto: sin validación, solo normaliza
  assert.ok(val('XPON23833AA0', { productoId: 5 }).valido);
  assert.ok(val('OPCTIC2', { productoId: 5 }).valido);
  assert.ok(val('opctic-2').valido);
  assert.strictEqual(val('opctic-2').normalizado, 'OPCTIC2');
});

test('regla activa sin vínculos no afecta a nadie', () => {
  const sinVinculos = reglas().map(r => ({ ...r, productoIds: [] }));
  for (const pid of [1, 5, null]) assert.ok(val('LO QUE SEA', { productoId: pid }, sinVinculos).valido);
});

test('regla vinculada inactiva: el modelo queda sin validación', () => {
  const v = val('XPON23833AA0', { productoId: 1 }, reglas({ OPTI: { activo: false } }));
  assert.ok(v.valido); assert.strictEqual(v.regla, null);
  // MAC vinculada y activa a un producto: rechaza otra cosa y acepta MAC
  const conMac = reglas({ '': { activo: true, productoIds: [5] } });
  conMac.forEach(r => { if (r.prefijo === '') r.productoIds = [5]; });
  assert.ok(!val('XPON23833AA0', { productoId: 5 }, conMac).valido);
  assert.strictEqual(val('70A56A320CED', { productoId: 5 }, conMac).regla.nombre, 'MAC (12 hex)');
});

test('búsqueda: candidatos y mismoCodigoOnu', () => {
  assert.strictEqual(core.codigoA16Hex('HWTC058003B7'), '48575443058003B7');
  const c = core.candidatosBusqueda(' opti-577a015f ', reglas());
  assert.ok(c.includes('OPTI-577A015F') && c.includes('OPTI577A015F'));
  assert.ok(core.candidatosBusqueda('HWTC058003B7').includes('48575443058003B7'));
  assert.ok(core.mismoCodigoOnu('48575443058003B7', 'hwtc-058003b7', reglas()));
  assert.ok(!core.mismoCodigoOnu('OPTI577A015F', 'OPTI577A015E', reglas()));
});

test('validarRegla', () => {
  const ok = { nombre: 'X', prefijo: 'ABCD', largoTotal: 12, caracteres: 'HEX', ejemplo: 'ABCD12345678' };
  assert.ok(core.validarRegla({ ...ok, nombre: 'Xyz' }) === null);
  assert.ok(core.validarRegla({ ...ok, nombre: 'Xyz', prefijo: 'op!' }));
  assert.ok(core.validarRegla({ ...ok, nombre: 'Xyz', largoTotal: 4 }));
  assert.ok(core.validarRegla({ ...ok, nombre: 'Xyz', ejemplo: 'ABCD1234567Z' }));
  assert.ok(core.validarRegla({ ...ok, nombre: 'Xyz', caracteres: 'RARO' }));
});

test('sin reglas activas no se valida', () => {
  assert.ok(core.validarCodigoOnu('lo que sea', []).valido);
  assert.ok(core.validarCodigoOnu('lo que sea', [], { productoId: 1 }).valido);
});

test('las copias de isp-admin e isp-noc están sincronizadas con el backend', async () => {
  const raiz = path.join(__dirname, '..', '..');
  const admin = fs.readFileSync(path.join(raiz, 'isp-admin/src/utils/codigoOnu.js'), 'utf8');
  const noc = fs.readFileSync(path.join(raiz, 'isp-noc/src/utils/codigoOnu.js'), 'utf8');
  assert.strictEqual(admin, noc);
  const back = fs.readFileSync(path.join(__dirname, '../src/utils/codigoOnuReglas.js'), 'utf8');
  assert.strictEqual(admin.replace(/^export (function|const)/gm, '$1').trim(), back.replace(/\nmodule\.exports[\s\S]*$/, '').trim());
  const esm = await import(pathToFileURL(path.join(raiz, 'isp-admin/src/utils/codigoOnu.js')).href);
  assert.strictEqual(esm.validarCodigoOnu('OPCTIC2', reglas(), { productoId: 1 }).error, val('OPCTIC2', { productoId: 1 }).error);
});
