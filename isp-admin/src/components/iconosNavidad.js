// Iconos navideños a color para el menú lateral (Noto Emoji, Apache 2.0). Mapa ruta → archivo, con ⭐ de respaldo.
const archivos = import.meta.glob('../assets/navidad/iconos/*.svg', { eager: true, query: '?url', import: 'default' });
const url = (cp) => archivos[`../assets/navidad/iconos/${cp}.svg`];

const POR_RUTA = {
  '/': '1f384',                    // árbol
  '/pendientes': '1f514',          // campana
  '/seguimiento': '1f98c',         // reno
  '/clientes': '26c4',             // muñeco de nieve
  '/mapa': '1f6f7',                // trineo
  '/onus-pendientes': '1f56f',     // vela
  '/almacen': '2b50',              // estrella
  '/almacen/inventario': '1f381',  // regalo
  '/almacen/equipo': '1f9e3',      // bufanda
  '/almacen/catalogo': '1f36a',    // galleta
  '/almacen/reportes': '1f4dc',    // lista de Santa
  '/almacen/devoluciones': '1f9e6',// calcetín
  '/sedes': '1f3e0',               // casita
  '/usuarios': '1f385',            // Papá Noel
  '/tipos-orden': '1f380',         // lazo
  '/reglas-codigo-onu': '1f36c',   // caramelo
  '/logs': '1f36d',                // paleta
  '/modo-navideno': '2744',        // copo
  '/ordenes': '1f4e6',             // paquete
  '/tecnicos': '1f9dd',            // duende
  '/secretarios': '1f9e4',         // mitones
  '/supervisores': '1f9e3',
  '/reportes': '1f4dc',
  '/programar': '1f4c5',           // calendario
  '/planes': '1f36c',
  '/planta-externa': '1f332',      // pino
  '/perfil': '1f385',
};

export function iconoNavideno(ruta) {
  return url(POR_RUTA[ruta]) || url('2b50');
}
