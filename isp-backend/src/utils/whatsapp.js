// src/utils/whatsapp.js
// Envío de alertas por WhatsApp con Evolution API v2 (autohospedada). Opcional: sin variables no hace nada.
//   EVOLUTION_API_URL   p. ej. https://evo.midominio o http://evolution-api:8080
//   EVOLUTION_API_KEY   apikey de la instancia/servidor
//   EVOLUTION_INSTANCIA nombre de la instancia conectada a WhatsApp
//   WHATSAPP_DESTINOS   lista separada por comas: números con código de país (51987654321) o JID de grupo (…@g.us)

const TIMEOUT_MS = 8000;

const leerEnv = () => ({
  url:       String(process.env.EVOLUTION_API_URL || '').trim().replace(/\/+$/, ''),
  key:       String(process.env.EVOLUTION_API_KEY || '').trim(),
  instancia: String(process.env.EVOLUTION_INSTANCIA || '').trim(),
});

// "51987654321, 1203...@g.us" → ['51987654321', '1203...@g.us']. Los números se limpian a solo dígitos.
const parsearDestinos = (valor = process.env.WHATSAPP_DESTINOS) => {
  const vistos = new Set();
  for (const bruto of String(valor || '').split(',')) {
    const t = bruto.trim();
    if (!t) continue;
    const d = t.includes('@') ? t : t.replace(/\D/g, '');
    if (d) vistos.add(d);
  }
  return [...vistos];
};

const configurado = () => {
  const c = leerEnv();
  return !!(c.url && c.key && c.instancia && parsearDestinos().length);
};

// Para el NOC: nunca incluye la key
const estado = () => {
  const c = leerEnv();
  return {
    configurado: configurado(),
    urlConfigurada: !!c.url, keyConfigurada: !!c.key, instanciaConfigurada: !!c.instancia,
    destinos: parsearDestinos().length,
  };
};

const quitarKey = (msg, key) => (key ? String(msg).split(key).join('***') : String(msg));

const llamar = async (ruta, { method = 'GET', body } = {}) => {
  const c = leerEnv();
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    return await fetch(`${c.url}${ruta}`, {
      method,
      headers: { apikey: c.key, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: ctl.signal,
    });
  } finally { clearTimeout(t); }
};

// Envía el texto a cada destino por separado. Devuelve [{ destino, ok, error? }]; nunca lanza.
const enviarWhatsApp = async (texto) => {
  if (!configurado()) { console.debug('[whatsapp] sin configurar, no se envía'); return []; }
  const c = leerEnv();
  const res = [];
  for (const destino of parsearDestinos()) {
    try {
      const r = await llamar(`/message/sendText/${encodeURIComponent(c.instancia)}`, { method: 'POST', body: { number: destino, text: texto } });
      if (r.ok) res.push({ destino, ok: true });
      else {
        console.error(`[whatsapp] ${destino}: Evolution respondió ${r.status}`);
        res.push({ destino, ok: false, error: `Evolution respondió ${r.status}` });
      }
    } catch (e) {
      const msg = e.name === 'AbortError' ? 'tiempo de espera agotado' : quitarKey(e.message, c.key);
      console.error(`[whatsapp] ${destino} falló: ${msg}`);
      res.push({ destino, ok: false, error: msg });
    }
  }
  return res;
};

// Grupos de la instancia → [{ id, subject }] (para saber el JID)
const listarGrupos = async () => {
  const c = leerEnv();
  if (!c.url || !c.key || !c.instancia) { const e = new Error('Falta configurar Evolution API en el servidor'); e.status = 400; throw e; }
  let r;
  try {
    r = await llamar(`/group/fetchAllGroups/${encodeURIComponent(c.instancia)}?getParticipants=false`);
  } catch (e) {
    const err = new Error(e.name === 'AbortError' ? 'Evolution API no respondió a tiempo' : `No se pudo conectar con Evolution API: ${quitarKey(e.message, c.key)}`);
    err.status = 502; throw err;
  }
  if (!r.ok) { const e = new Error(`Evolution API respondió ${r.status}`); e.status = 502; throw e; }
  const data = await r.json();
  return (Array.isArray(data) ? data : []).map(g => ({ id: g.id, subject: g.subject || '' })).filter(g => g.id);
};

// ── Textos (formato WhatsApp: *negrita*) ─────────────────────
const textoAlerta = ({ tipoTexto, olt, sede, puerto, slot, cantidad, mensaje, onus = [], hora }) => {
  const lineas = [
    `🔴 *ALERTA: ${tipoTexto}*`,
    `*OLT:* ${olt}${sede ? ` (sede ${sede})` : ''}`,
    puerto ? `*Puerto:* ${puerto}` : (slot != null ? `*Tarjeta/slot:* ${slot}` : null),
    cantidad != null ? `*ONUs afectadas:* ${cantidad}` : null,
    `*Hora:* ${hora} (Perú)`,
    mensaje,
  ].filter(Boolean);
  if (onus.length) {
    lineas.push('', '*Clientes:*');
    for (const o of onus.slice(0, 10)) lineas.push(`- ${o.nombre || 'sin nombre'} (${o.puerto}/${o.onuId}${o.serie ? ', ' + o.serie : ''}) ${o.estado}`);
    if (onus.length > 10) lineas.push(`... y ${onus.length - 10} más`);
  }
  return lineas.join('\n');
};

const textoResuelta = ({ tipoTexto, olt, puerto, motivo, hora }) =>
  [`✅ *Resuelta: ${tipoTexto}*`, `*OLT:* ${olt}${puerto ? ' ' + puerto : ''}`, motivo ? `(${motivo})` : null, `*Hora:* ${hora} (Perú)`].filter(Boolean).join('\n');

module.exports = { parsearDestinos, configurado, estado, enviarWhatsApp, listarGrupos, textoAlerta, textoResuelta };
