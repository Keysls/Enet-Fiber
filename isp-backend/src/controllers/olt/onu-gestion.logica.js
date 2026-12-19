// src/controllers/olt/onu-gestion.logica.js
// Lógica PURA (sin BD ni red) de "Cambiar nombre" y "Sincronizar" del panel Monitoreo OLT.
// Se prueba con test/onu-gestion.test.js.

const claveOnu = (puerto, onuId) => `${puerto}/${onuId}`;

// Si la lectura trae menos de esta fracción de lo que había guardado, se considera sospechosa (no se borra nada).
const FRACCION_MINIMA = 0.5;
const MIN_PREVIAS_PARA_COMPARAR = 10;

// ── Errores de conexión por SSH/Telnet → mensaje en español ──
const mensajeErrorConexion = (err) => {
  const txt = `${err?.code || ''} ${err?.level || ''} ${err?.message || ''}`.toLowerCase();
  if (/authentication|all configured authentication|login failed|password/.test(txt))
    return 'La OLT rechazó el usuario o la contraseña de acceso por SSH. Revisa las credenciales registradas para esta OLT.';
  if (/timeout|timed out|etimedout|ehostunreach|enetunreach|econnrefused|econnreset|enotfound|handshake/.test(txt))
    return 'No se pudo conectar por SSH a la OLT (revisa que el servidor tenga permitido el puerto SSH en el firewall/MikroTik y que la OLT esté encendida).';
  return 'No se pudo ejecutar el comando en la OLT por SSH. Intenta de nuevo en un momento.';
};

// La OLT ZTE responde "%Error ..." / "% Invalid input" cuando rechaza un comando.
const salidaRechazada = (salida) => /%\s*(error|invalid|unknown|incomplete|ambiguous)/i.test(String(salida || ''));

// ── Sincronizar ──
// filas: onu_estado_actual de la OLT. leidas: ONUs de la lectura completa [{ puerto, onuId, serie, nombre, estado }].
// Devuelve qué insertar/actualizar/eliminar. Solo propone eliminar si la lectura es completa.
const evaluarLectura = (filas, leidas) => {
  const motivos = [];
  if (!leidas.length) motivos.push('la lectura no trajo ninguna ONU');
  const sinSerie = leidas.filter(o => !o.serie).length;
  if (sinSerie) motivos.push(`${sinSerie} ONU(s) sin número de serie en la lectura`);
  if (filas.length >= MIN_PREVIAS_PARA_COMPARAR && leidas.length < filas.length * FRACCION_MINIMA)
    motivos.push(`la lectura trajo ${leidas.length} ONUs y había ${filas.length} guardadas`);
  return { completa: motivos.length === 0, motivos };
};

const diferenciaSincronizacion = (filas, leidas) => {
  const previas = new Map(filas.map(f => [claveOnu(f.puerto, f.onuId), f]));
  const vistas = new Set();
  const insertar = [], actualizar = [];
  for (const o of leidas) {
    const k = claveOnu(o.puerto, o.onuId);
    if (vistas.has(k)) continue;
    vistas.add(k);
    const p = previas.get(k);
    if (!p) { insertar.push(o); continue; }
    const cambio = (p.serie || null) !== (o.serie || null) || (p.nombre || null) !== (o.nombre || null);
    if (cambio) actualizar.push(o);
  }
  const { completa, motivos } = evaluarLectura(filas, leidas);
  const eliminar = completa
    ? filas.filter(f => !vistas.has(claveOnu(f.puerto, f.onuId))).map(f => ({ puerto: f.puerto, onuId: f.onuId }))
    : [];
  return {
    insertar, actualizar, eliminar, completa, motivos,
    resumen: { nuevas: insertar.length, actualizadas: actualizar.length, eliminadas: eliminar.length, total: vistas.size, completa },
  };
};

module.exports = { mensajeErrorConexion, salidaRechazada, evaluarLectura, diferenciaSincronizacion, claveOnu };
