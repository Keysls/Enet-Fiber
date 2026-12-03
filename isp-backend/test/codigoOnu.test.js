// node --test test/codigoOnu.test.js   (sin BD)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const core = require('../src/utils/codigoOnuReglas');

// Reglas como quedarían con la semilla SQL: productos 1=OpticTimes, 2=ZTE, 3=Huawei, 4=Lanly, 5=sin vínculo
const reglas = (extra = {}) => core.REGLAS_SEMILLA.map(r => ({
  ...r,
  ...(extra[r.prefijo] || {}),
  productoIds: { OPTI: [1], ZTEG: [2], HWTC: [3], XPON: [4] }[r.prefijo] || [],
}));
const val = (c, o, rs = reglas()) => core.validarCodigoOnu(c, rs, o);

test('códigos válidos', () => {
  let v = val('OPTI577A015F');
  assert.ok(v.valido); assert.strictEqual(v.regla.nombre, 'OpticTimes');
  assert.strictEqual(val('opti 577a-015f').normalizado, 'OPTI577A015F');
  assert.ok(val('opti 577a-015f').valido);
  assert.ok(val('ZTEGD91FDFB2').valido);
  assert.ok(val('XPON23833AA0').valido);
  assert.ok(val('HWTC058003B7').valido);
  assert.ok(val('FHTT6A91C6C8').valido);
});

test('Huawei 16 hex se convierte (con su producto y sin producto)', () => {
  let v = val('48575443058003B7', { productoId: 3 });
  assert.ok(v.valido); assert.strictEqual(v.normalizado, 'HWTC058003B7'); assert.ok(v.convertido);
  v = val('48575443058003B7');
  assert.strictEqual(v.normalizado, 'HWTC058003B7');
  // producto OpticTimes: Huawei no está en su alcance, no se convierte
  v = val('48575443058003B7', { productoId: 1 });
  assert.ok(!v.valido); assert.notStrictEqual(v.normalizado, 'HWTC058003B7');
  // sin la opción convertir_hex16 no convierte
  v = val('48575443058003B7', {}, reglas({ HWTC: { convertirHex16: false } }));
  assert.ok(!v.valido);
});

test('errores con regla más cercana, formato y ejemplo', () => {
  let v = val('OPCTIC2');
  assert.ok(!v.valido);
  assert.match(v.error, /^OpticTimes: debe ser OPTI \+ 8 caracteres \(0-9, A-F\)\. Ej\.: OPTI577A015F/);
  v = val('ZTE123456789');
  assert.ok(!v.valido); assert.match(v.error, /^ZTE: debe ser ZTEG \+ 8/);
  v = val('OPTI577A0ADF0');
  assert.match(v.error, /tiene 13 caracteres/);
  assert.match(val('OPTI577A0AD/').error, /sobra "\/"/);
  assert.match(val('').error, /Escribe el código/);
});

test('sugerencia O -> 0 e I/L -> 1', () => {
  let v = val('OPTI577A0ADO');
  assert.ok(!v.valido); assert.strictEqual(v.sugerencia, 'OPTI577A0AD0');
  assert.match(v.error, /O se confunde con el cero/);
  assert.strictEqual(val('OPTI577A0ADI').sugerencia, 'OPTI577A0AD1');
  assert.strictEqual(val('OPTI577A0ADL').sugerencia, 'OPTI577A0AD1');
});

test('MAC: inactiva rechaza, activa acepta', () => {
  assert.ok(!val('70A56A320CED').valido);
  const v = val('70A56A320CED', {}, reglas({ '': { activo: true } }));
  assert.ok(v.valido); assert.strictEqual(v.regla.nombre, 'MAC (12 hex)');
});

test('por modelo: con vínculos solo vale lo suyo', () => {
  let v = val('XPON23833AA0', { productoId: 1 });
  assert.ok(!v.valido);
  assert.match(v.error, /este modelo usa OPTI/);
  assert.ok(val('XPON23833AA0', { productoId: 4 }).valido);
  assert.ok(val('OPTI577A015F', { productoId: 1 }).valido);
  // producto sin vínculos: cualquier regla activa
  assert.ok(val('XPON23833AA0', { productoId: 5 }).valido);
  assert.ok(val('OPTI577A015F', { productoId: 5 }).valido);
  assert.ok(!val('OPCTIC2', { productoId: 5 }).valido);
});

test('regla vinculada inactiva no cuenta: cae a las generales', () => {
  const v = val('XPON23833AA0', { productoId: 1 }, reglas({ OPTI: { activo: false } }));
  assert.ok(v.valido);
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
});

test('las copias de isp-admin e isp-noc están sincronizadas con el backend', async () => {
  const raiz = path.join(__dirname, '..', '..');
  const admin = fs.readFileSync(path.join(raiz, 'isp-admin/src/utils/codigoOnu.js'), 'utf8');
  const noc = fs.readFileSync(path.join(raiz, 'isp-noc/src/utils/codigoOnu.js'), 'utf8');
  assert.strictEqual(admin, noc);
  const back = fs.readFileSync(path.join(__dirname, '../src/utils/codigoOnuReglas.js'), 'utf8');
  assert.strictEqual(admin.replace(/^export (function|const)/gm, '$1').trim(), back.replace(/\nmodule\.exports[\s\S]*$/, '').trim());
  const esm = await import(pathToFileURL(path.join(raiz, 'isp-admin/src/utils/codigoOnu.js')).href);
  assert.strictEqual(esm.validarCodigoOnu('OPCTIC2', reglas()).error, val('OPCTIC2').error);
});
