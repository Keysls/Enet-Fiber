# API de integración (solo lectura)

Permite que otro sistema consulte Enet-Fiber sin usuario ni contraseña, solo con una clave secreta.
Base: `https://api-enetfiber.evelynsac.com/api/integracion`

## Autenticación

Envía la clave en cada petición, en una de estas cabeceras:

- `X-API-Key: <CLAVE>`
- `Authorization: Bearer <CLAVE>`

Respuestas de error: `401` clave inválida o ausente, `403` IP no autorizada, `405` método distinto de GET,
`429` demasiadas solicitudes (cabecera `Retry-After` en segundos), `503` integración no configurada en el servidor.

## Variables de entorno (servidor)

| Variable | Obligatoria | Descripción |
|---|---|---|
| `INTEGRACION_API_CLAVE` | Sí | Clave secreta, mínimo 32 caracteres (`openssl rand -hex 32`). Sin ella la API responde 503. |
| `INTEGRACION_IPS` | No | IPs permitidas separadas por comas. Vacía = cualquier IP con la clave. |

## Límites

- 120 solicitudes por minuto por clave.
- Más de 30 intentos fallidos (401/403) en 10 minutos desde una IP la bloquean temporalmente.
- Paginación: `page` (desde 1) y `limit` (por defecto 100, máximo 500). Respuesta: `{ data, page, limit, total }`.
- Fechas en ISO 8601 UTC. Los filtros `desde`/`hasta` aceptan `YYYY-MM-DD` (UTC, `hasta` inclusivo) o ISO completo.
- Nunca se devuelven contraseñas (`pppoePassword`, claves de WiFi, credenciales de OLT). Sí se devuelven `ipWan` y `pppoeUser`.

## Endpoints

### GET /salud
```
curl -H "X-API-Key: <CLAVE>" https://api-enetfiber.evelynsac.com/api/integracion/salud
```
`{ "ok": true, "hora": "2026-11-30T15:00:00.000Z" }`

### GET /sedes
Campos: `id, nombre, ciudad, activo`.

### GET /ordenes
Parámetros: `sedeId`, `estado` (PENDIENTE_NOC, PENDIENTE_TECNICO, ACEPTADA, EN_PROCESO, COMPLETADA, CANCELADA, REPROGRAMADA),
`tipoOrden` (ej. INSTALACION_I), `desde`, `hasta` (por fecha de servicio), `modificadasDesde` (sincronización incremental, por `updatedAt`),
`q` (N° servicio, código Siscadre, abonado, DNI, contrato, celular), `page`, `limit`.
Excluye órdenes eliminadas. Ordenadas por `updatedAt` descendente.
```
curl -H "X-API-Key: <CLAVE>" "https://api-enetfiber.evelynsac.com/api/integracion/ordenes?estado=COMPLETADA&desde=2026-11-01&limit=50"
```
Campos: `id, nServicio, codigoSiscadre, tipoOrden, tipoOrdenEtiqueta, tipoServicio, estado, sede{id,nombre}, contrato, abonado, dni, celular,
direccion, referencia, sector, observacion, mensualidad, mbps, fechaServicio, fechaInicio, fechaFin, ipWan, pppoeUser, createdAt, updatedAt, tecnico{id,nombre}`.

### GET /ordenes/:id
Lo mismo más `instalacion`: `completada, fechaLlegada, fechaFin, observaciones, modeloOnu, marcaOnu, serieOnu, latitud, longitud,
serieOnuInstalada, onu{serialNumber,mac,estado,potenciaRx}, onusConsumidas[{codigoPon,producto,fecha}], fotos[{tipo,url,createdAt}]`.
Las URLs de fotos que empiezan con `/uploads/` son relativas al dominio de la API.
```
curl -H "X-API-Key: <CLAVE>" https://api-enetfiber.evelynsac.com/api/integracion/ordenes/<ID>
```

### GET /clientes
Contratos. Parámetros: `sedeId`, `q` (número, abonado, DNI, celular, dirección), `modificadosDesde`, `page`, `limit`.
Campos: `id, numero, abonado, dni, celular, direccion, referencia, sector, tipoServicio, sede, plan{id,nombre,mbps}, mbps, ipWan, pppoeUser, lat, lng, updatedAt`.
```
curl -H "X-API-Key: <CLAVE>" "https://api-enetfiber.evelynsac.com/api/integracion/clientes?q=perez"
```

### GET /tecnicos
Parámetro: `sedeId`. Campos: `id, nombre, apellido, activo, sede, sedesExtra[], ultimaUbicacion{lat,lng,fecha}`. Sin email, teléfono ni DNI.

### GET /onus
ONUs de inventario. Parámetros: `codigo` (código PON, búsqueda parcial), `sedeId`, `page`, `limit`.
Campos: `id, codigoPon, producto{id,nombre}, sede, estado, detalle, creadaEn`.
`estado`: `EN_ALMACEN`, `EN_TECNICO` (detalle.tecnico), `INSTALADA` (detalle.ordenId), `SALIDA_DIRECTA`, `ASIGNADA_CLIENTE`.
```
curl -H "X-API-Key: <CLAVE>" "https://api-enetfiber.evelynsac.com/api/integracion/onus?codigo=ABC123"
```
