const test = require('node:test');
const assert = require('node:assert/strict');
const WA = require('../src/utils/whatsapp');

const ENV = ['EVOLUTION_API_URL', 'EVOLUTION_API_KEY', 'EVOLUTION_INSTANCIA', 'WHATSAPP_DESTINOS'];
const limpiar = () => ENV.forEach(k => delete process.env[k]);
const poner = () => {
  process.env.EVOLUTION_API_URL = 'http://evo.local:8080/';
  process.env.EVOLUTION_API_KEY = 'clave-secreta';
  process.env.EVOLUTION_INSTANCIA = 'enet';
  process.env.WHATSAPP_DESTINOS = '+51 987-654-321, 1203630@g.us ,,51987654321';
};

test('parsearDestinos limpia números, conserva JID y quita duplicados', () => {
  assert.deepEqual(WA.parsearDestinos('+51 987-654-321, 1203630@g.us ,,51987654321'), ['51987654321', '1203630@g.us']);
  assert.deepEqual(WA.parsearDestinos(''), []);
});

test('sin configuración no hace nada ni llama a fetch', async () => {
  limpiar();
  const orig = global.fetch; let llamado = false; global.fetch = async () => { llamado = true; };
  try {
    assert.equal(WA.configurado(), false);
    assert.deepEqual(await WA.enviarWhatsApp('hola'), []);
    assert.equal(llamado, false);
  } finally { global.fetch = orig; }
});

test('envía a cada destino con URL, apikey y body correctos; un fallo no frena al otro', async () => {
  poner();
  const orig = global.fetch; const llamadas = [];
  global.fetch = async (url, opt) => {
    llamadas.push({ url, opt });
    const body = JSON.parse(opt.body);
    if (body.number === '51987654321') throw new Error('boom clave-secreta');
    return { ok: true, status: 201 };
  };
  const err = console.error; console.error = () => {};
  try {
    const r = await WA.enviarWhatsApp('texto');
    assert.equal(llamadas.length, 2);
    assert.equal(llamadas[0].url, 'http://evo.local:8080/message/sendText/enet');
    assert.equal(llamadas[0].opt.method, 'POST');
    assert.equal(llamadas[0].opt.headers.apikey, 'clave-secreta');
    assert.deepEqual(JSON.parse(llamadas[0].opt.body), { number: '51987654321', text: 'texto' });
    assert.equal(r[0].ok, false);
    assert.ok(!JSON.stringify(r).includes('clave-secreta'));
    assert.deepEqual(r[1], { destino: '1203630@g.us', ok: true });
  } finally { global.fetch = orig; console.error = err; limpiar(); }
});

test('estado no expone la key', () => {
  poner();
  try { assert.ok(!JSON.stringify(WA.estado()).includes('clave-secreta')); assert.equal(WA.estado().destinos, 2); } finally { limpiar(); }
});

test('listarGrupos devuelve id y subject', async () => {
  poner();
  const orig = global.fetch;
  global.fetch = async (url, opt) => {
    assert.equal(url, 'http://evo.local:8080/group/fetchAllGroups/enet?getParticipants=false');
    assert.equal(opt.headers.apikey, 'clave-secreta');
    return { ok: true, json: async () => [{ id: 'a@g.us', subject: 'NOC', size: 3 }] };
  };
  try { assert.deepEqual(await WA.listarGrupos(), [{ id: 'a@g.us', subject: 'NOC' }]); } finally { global.fetch = orig; limpiar(); }
});

test('textoAlerta y textoResuelta usan formato WhatsApp', () => {
  const t = WA.textoAlerta({ tipoTexto: 'Caja/splitter caído', olt: 'OLT-1', sede: 'Lima, Cusco', puerto: '1/2', cantidad: 12, mensaje: 'detalle', hora: '16/12/26, 10:00',
    onus: [{ nombre: 'Juan', puerto: '1/2', onuId: 5, serie: 'ABC', estado: 'LOS' }] });
  assert.match(t, /^🔴 \*ALERTA: Caja\/splitter caído\*/);
  assert.match(t, /\*OLT:\* OLT-1 \(sede Lima, Cusco\)/);
  assert.match(t, /\*ONUs afectadas:\* 12/);
  assert.match(t, /- Juan \(1\/2\/5, ABC\) LOS/);
  const r = WA.textoResuelta({ tipoTexto: 'Puerto caído', olt: 'OLT-1', puerto: '1/2', motivo: 'se recuperó', hora: 'x' });
  assert.match(r, /^✅ \*Resuelta: Puerto caído\*/);
  assert.match(r, /\(se recuperó\)/);
});
