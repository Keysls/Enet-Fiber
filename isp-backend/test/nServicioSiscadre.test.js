// node --test test/nServicioSiscadre.test.js   (sin BD)
const test = require('node:test');
const assert = require('node:assert');
const { candidatosNServicio, elegirNServicio } = require('../src/utils/nServicioSiscadre');

test('candidatos: 4, 5, luego más dígitos sin ceros delante, y el número completo al final', () => {
  assert.deepStrictEqual(
    candidatosNServicio('S0010040022427'),
    ['2427', '22427', '40022427', '10040022427', '0010040022427'],
  );
});

test('candidatos: solo dígitos, sin duplicados, siempre empieza por los 4 últimos', () => {
  assert.deepStrictEqual(candidatosNServicio('1234567'), ['4567', '34567', '234567', '1234567']);
  assert.deepStrictEqual(candidatosNServicio('12345'), ['2345', '12345']);
  assert.deepStrictEqual(candidatosNServicio('1234'), ['1234']);
  assert.deepStrictEqual(candidatosNServicio('12'), ['12']);
  // 4 últimos con cero delante se conserva (es el comportamiento histórico)
  assert.deepStrictEqual(candidatosNServicio('1230427'), ['0427', '30427', '230427', '1230427']);
  for (const c of ['S0010040022427', '1111111', '0000000']) {
    const l = candidatosNServicio(c);
    assert.strictEqual(new Set(l).size, l.length);
  }
});

test('candidatos: prefijo de letras se ignora; código sin dígitos al final', () => {
  assert.deepStrictEqual(candidatosNServicio('ORD-12345'), ['2345', '12345']);
  assert.deepStrictEqual(candidatosNServicio('12345X'), ['2345', '12345']);
  assert.deepStrictEqual(candidatosNServicio('ABC'), ['ABC']);
  assert.deepStrictEqual(candidatosNServicio(null), ['']);
});

// Prisma simulado: ordenes = [{ nServicio, sedeId, codigoSiscadre }]
const fakePrisma = (ordenes) => ({
  ordenServicio: {
    findUnique: async ({ where: { nServicio_sedeId: k } }) =>
      ordenes.find(o => o.nServicio === k.nServicio && o.sedeId === k.sedeId) || null,
  },
});

test('elegir: libre -> usa 4 dígitos', async () => {
  const r = await elegirNServicio(fakePrisma([]), 'S0010040022427', 'sedeA');
  assert.deepStrictEqual(r, { nServicio: '2427' });
});

test('elegir: mismo sufijo, misma sede, distinto código -> usa 5 dígitos', async () => {
  const p = fakePrisma([{ id: 'x', nServicio: '2427', sedeId: 'sedeA', codigoSiscadre: 'S0010130012427' }]);
  assert.deepStrictEqual(await elegirNServicio(p, 'S0010040022427', 'sedeA'), { nServicio: '22427' });
});

test('elegir: mismo sufijo en OTRA sede no choca', async () => {
  const p = fakePrisma([{ id: 'x', nServicio: '2427', sedeId: 'sedeB', codigoSiscadre: 'S0010130012427' }]);
  assert.deepStrictEqual(await elegirNServicio(p, 'S0010040022427', 'sedeA'), { nServicio: '2427' });
});

test('elegir: orden de Excel (sin codigoSiscadre) ocupando el número también cuenta', async () => {
  const p = fakePrisma([{ id: 'x', nServicio: '2427', sedeId: 'sedeA', codigoSiscadre: null }]);
  assert.deepStrictEqual(await elegirNServicio(p, 'S0010040022427', 'sedeA'), { nServicio: '22427' });
});

test('elegir: mismo código -> existe, no crea (aunque ocupara el número de 5 dígitos)', async () => {
  const p = fakePrisma([
    { id: 'a', nServicio: '2427', sedeId: 'sedeA', codigoSiscadre: 'OTRO0012427' },
    { id: 'b', nServicio: '22427', sedeId: 'sedeA', codigoSiscadre: 'S0010040022427' },
  ]);
  assert.deepStrictEqual(await elegirNServicio(p, 'S0010040022427', 'sedeA'), { existe: true, id: 'b' });
});

test('elegir: omitir salta candidatos ya intentados (reintento tras P2002)', async () => {
  const r = await elegirNServicio(fakePrisma([]), 'S0010040022427', 'sedeA', { omitir: ['2427'] });
  assert.deepStrictEqual(r, { nServicio: '22427' });
});

test('elegir: todos ocupados -> agotado', async () => {
  const ordenes = candidatosNServicio('1234567').map((n, i) => ({ id: String(i), nServicio: n, sedeId: 's', codigoSiscadre: 'otro' + i }));
  assert.deepStrictEqual(await elegirNServicio(fakePrisma(ordenes), '1234567', 's'), { agotado: true });
});

test('carrera P2002: otro proceso toma el número entre la consulta y el create -> segundo intento usa el siguiente', async () => {
  // Simula la lógica del sync: primero elige '2427'; el create falla P2002 porque
  // otro proceso lo tomó; se reconsulta (omitiendo '2427') y se crea con '22427'.
  const ordenes = [];
  const p = fakePrisma(ordenes);
  const codigo = 'S0010040022427';
  const primera = await elegirNServicio(p, codigo, 'sedeA');
  assert.strictEqual(primera.nServicio, '2427');
  ordenes.push({ id: 'z', nServicio: '2427', sedeId: 'sedeA', codigoSiscadre: 'S0010130012427' }); // el otro proceso
  const segunda = await elegirNServicio(p, codigo, 'sedeA', { omitir: [primera.nServicio] });
  assert.deepStrictEqual(segunda, { nServicio: '22427' });
});

test('elegir: orden de Excel (sin codigoSiscadre) con el mismo contrato -> existe, no duplica', async () => {
  const p = fakePrisma([{ id: 'x', nServicio: '2427', sedeId: 'sedeA', codigoSiscadre: null, contrato: 'C-100', tipoOrden: 'INSTALACION_I' }]);
  assert.deepStrictEqual(
    await elegirNServicio(p, 'S0010040022427', 'sedeA', { contrato: 'C-100', tipoOrden: 'INSTALACION_I' }),
    { existe: true, id: 'x' },
  );
  // sin tipoOrden en la llamada, basta el contrato
  assert.deepStrictEqual(
    await elegirNServicio(p, 'S0010040022427', 'sedeA', { contrato: ' C-100 ' }),
    { existe: true, id: 'x' },
  );
});

test('elegir: orden de Excel con otro contrato o distinto tipoOrden -> sigue al siguiente candidato', async () => {
  const p = fakePrisma([{ id: 'x', nServicio: '2427', sedeId: 'sedeA', codigoSiscadre: null, contrato: 'C-100', tipoOrden: 'INSTALACION_I' }]);
  assert.deepStrictEqual(
    await elegirNServicio(p, 'S0010040022427', 'sedeA', { contrato: 'C-999', tipoOrden: 'INSTALACION_I' }),
    { nServicio: '22427' },
  );
  assert.deepStrictEqual(
    await elegirNServicio(p, 'S0010040022427', 'sedeA', { contrato: 'C-100', tipoOrden: 'AVERIA_I' }),
    { nServicio: '22427' },
  );
  // contrato vacío nunca cuenta como coincidencia
  const q = fakePrisma([{ id: 'y', nServicio: '2427', sedeId: 'sedeA', codigoSiscadre: null, contrato: null, tipoOrden: 'X' }]);
  assert.deepStrictEqual(await elegirNServicio(q, 'S0010040022427', 'sedeA', { contrato: '' }), { nServicio: '22427' });
});

test('elegir: ocupante con OTRO codigoSiscadre y mismo contrato no es la misma orden', async () => {
  const p = fakePrisma([{ id: 'x', nServicio: '2427', sedeId: 'sedeA', codigoSiscadre: 'S0010130012427', contrato: 'C-100', tipoOrden: 'INSTALACION_I' }]);
  assert.deepStrictEqual(
    await elegirNServicio(p, 'S0010040022427', 'sedeA', { contrato: 'C-100', tipoOrden: 'INSTALACION_I' }),
    { nServicio: '22427' },
  );
});
