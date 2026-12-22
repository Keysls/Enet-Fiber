// Misma normalización que el servidor (isp-backend/src/controllers/olt/consola.logica.js)
// Acepta aa:bb:cc:dd:ee:ff, aa-bb-cc-dd-ee-ff, aabb.ccdd.eeff y aabbccddeeff. Devuelve 12 hex en minúscula o null.
export const normalizarMac = (texto) => {
  const t = String(texto ?? '').trim();
  if (!/^[0-9a-f]{2}([:-][0-9a-f]{2}){5}$/i.test(t) && !/^[0-9a-f]{4}\.[0-9a-f]{4}\.[0-9a-f]{4}$/i.test(t) && !/^[0-9a-f]{12}$/i.test(t)) return null;
  return t.replace(/[:.-]/g, '').toLowerCase();
};

// 12 hex → AA:BB:CC:DD:EE:FF
export const macLegible = (m) => String(m).toUpperCase().match(/.{2}/g).join(':');
