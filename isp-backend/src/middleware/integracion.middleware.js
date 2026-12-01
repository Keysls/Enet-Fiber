// Middleware de la API de integración (solo lectura, clave secreta).
// Ver isp-backend/INTEGRACION.md.
const crypto    = require('crypto');
const rateLimit = require('express-rate-limit');

const LIMITE_POR_MINUTO = 120;

const hashCorto = (s) => crypto.createHash('sha256').update(String(s)).digest('hex').slice(0, 16);

function leerClave(req) {
  const x = req.get('x-api-key');
  if (x) return String(x).trim();
  const auth = req.get('authorization') || '';
  const m = auth.match(/^Bearer\s+(.+)$/i);
  return m ? m[1].trim() : '';
}

function claveValida(recibida, esperada) {
  const a = Buffer.from(recibida, 'utf8');
  const b = Buffer.from(esperada, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

const normalizarIp = (ip) => String(ip || '').replace(/^::ffff:/, '');

// Freno a intentos fallidos (solo cuentan las respuestas 4xx/5xx) por IP
const limitadorFallos = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  requestWasSuccessful: (req, res) => res.statusCode < 400 || res.statusCode === 429,
  message: { error: 'Demasiados intentos fallidos, intenta más tarde' },
});

// 120 consultas por minuto por clave (la clave se identifica por su hash)
const limitadorConsultas = rateLimit({
  windowMs: 60 * 1000,
  max: LIMITE_POR_MINUTO,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.integracionClaveId || 'sin-clave',
  validate: { keyGeneratorIpFallback: false },
  handler: (req, res) => {
    const reset = req.rateLimit?.resetTime ? Math.max(1, Math.ceil((req.rateLimit.resetTime - Date.now()) / 1000)) : 60;
    res.set('Retry-After', String(reset));
    res.status(429).json({ error: 'Demasiadas solicitudes, intenta en un momento' });
  },
});

function autenticar(req, res, next) {
  if (req.method !== 'GET') {
    res.set('Allow', 'GET');
    return res.status(405).json({ error: 'Método no permitido: la integración es solo lectura' });
  }

  const esperada = process.env.INTEGRACION_API_CLAVE;
  if (!esperada || esperada.length < 32) {
    return res.status(503).json({ error: 'Integración no configurada' });
  }

  const ips = (process.env.INTEGRACION_IPS || '').split(',').map(s => normalizarIp(s.trim())).filter(Boolean);
  if (ips.length && !ips.includes(normalizarIp(req.ip))) {
    return res.status(403).json({ error: 'IP no autorizada' });
  }

  const recibida = leerClave(req);
  if (!recibida || !claveValida(recibida, esperada)) {
    return res.status(401).json({ error: 'Clave de integración inválida' });
  }

  req.integracionClaveId = hashCorto(esperada);
  next();
}

function registrar(req, res, next) {
  const t = Date.now();
  res.on('finish', () => {
    console.log(`[integracion] ${req.method} ${req.originalUrl.split('?')[0]} ${normalizarIp(req.ip)} ${res.statusCode} ${Date.now() - t}ms`);
  });
  next();
}

module.exports = [
  registrar,
  (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); },
  limitadorFallos,
  autenticar,
  limitadorConsultas,
];
