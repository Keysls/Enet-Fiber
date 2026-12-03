const { hoyPeru } = require('./fechaPeru');

// Modo navideño: lógica pura (sin BD) para decidir si está activo y validar lo que manda el NOC.
const PREDETERMINADO = {
  activo:  false,
  mensaje: '¡Felices fiestas! Gracias por tu esfuerzo este año. — Enet Fiber',
  hasta:   '2027-01-07',
  papaNoel: true,
  papaNoelMinutos: 5,
  adornoLogo: 'gorro',
  nieveInterior: true,
  arbolMenu: true,
  papaEsquina: true,
  preguntar: true,
  intensidad: 'maximo',
};
const INTENSIDADES = ['sutil', 'festivo', 'maximo'];
const BANDERAS = ['nieveInterior', 'arbolMenu', 'papaEsquina', 'preguntar'];
const ADORNOS_LOGO = ['gorro', 'papanoel', 'ninguno'];
const MINUTOS_PAPA_NOEL = [3, 5, 10];

const esFechaValida = (s) => {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};

// activo = interruptor prendido y hoy (hora Lima) todavía es anterior a "hasta"
function navidadActiva(cfg, ahora = new Date()) {
  const c = { ...PREDETERMINADO, ...(cfg || {}) };
  const vigente = esFechaValida(c.hasta) ? hoyPeru(ahora) < c.hasta : false;
  return {
    activo:  c.activo === true && vigente,
    mensaje: String(c.mensaje ?? PREDETERMINADO.mensaje),
    hasta:   c.hasta,
    papaNoel: c.papaNoel !== false,
    papaNoelMinutos: MINUTOS_PAPA_NOEL.includes(c.papaNoelMinutos) ? c.papaNoelMinutos : PREDETERMINADO.papaNoelMinutos,
    adornoLogo: ADORNOS_LOGO.includes(c.adornoLogo) ? c.adornoLogo : PREDETERMINADO.adornoLogo,
    nieveInterior: c.nieveInterior !== false,
    arbolMenu: c.arbolMenu !== false,
    papaEsquina: c.papaEsquina !== false,
    preguntar: c.preguntar !== false,
    intensidad: INTENSIDADES.includes(c.intensidad) ? c.intensidad : PREDETERMINADO.intensidad,
  };
}

// Valida el cuerpo del PUT. Devuelve { ok, error?, valor? }
function validarNavidad(body) {
  const b = body || {};
  if (typeof b.activo !== 'boolean') return { ok: false, error: 'activo debe ser verdadero o falso' };
  if (typeof b.mensaje !== 'string') return { ok: false, error: 'El mensaje es obligatorio' };
  const mensaje = b.mensaje.trim();
  if (mensaje.length > 300) return { ok: false, error: 'El mensaje no puede pasar de 300 caracteres' };
  if (!esFechaValida(b.hasta)) return { ok: false, error: 'La fecha "hasta" debe ser YYYY-MM-DD' };
  const papaNoel = b.papaNoel === undefined ? PREDETERMINADO.papaNoel : b.papaNoel;
  if (typeof papaNoel !== 'boolean') return { ok: false, error: 'papaNoel debe ser verdadero o falso' };
  const papaNoelMinutos = b.papaNoelMinutos === undefined ? PREDETERMINADO.papaNoelMinutos : b.papaNoelMinutos;
  if (!MINUTOS_PAPA_NOEL.includes(papaNoelMinutos)) return { ok: false, error: 'papaNoelMinutos debe ser 3, 5 o 10' };
  const adornoLogo = b.adornoLogo === undefined ? PREDETERMINADO.adornoLogo : b.adornoLogo;
  if (!ADORNOS_LOGO.includes(adornoLogo)) return { ok: false, error: 'adornoLogo debe ser gorro, papanoel o ninguno' };
  const banderas = {};
  for (const k of BANDERAS) {
    const v = b[k] === undefined ? PREDETERMINADO[k] : b[k];
    if (typeof v !== 'boolean') return { ok: false, error: `${k} debe ser verdadero o falso` };
    banderas[k] = v;
  }
  const intensidad = b.intensidad === undefined ? PREDETERMINADO.intensidad : b.intensidad;
  if (!INTENSIDADES.includes(intensidad)) return { ok: false, error: 'intensidad debe ser sutil, festivo o maximo' };
  return { ok: true, valor: { activo: b.activo, mensaje, hasta: b.hasta, papaNoel, papaNoelMinutos, adornoLogo, ...banderas, intensidad } };
}

module.exports = { PREDETERMINADO, esFechaValida, navidadActiva, validarNavidad };
