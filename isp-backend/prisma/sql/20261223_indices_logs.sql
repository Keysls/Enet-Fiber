-- Indices para la busqueda de Logs (pantalla de Logs del NOC): fecha, usuario, registro y accion.
-- Idempotente (se puede correr varias veces). Aplicar desde isp-backend:
--   npx prisma db execute --file prisma/sql/20261223_indices_logs.sql --schema prisma/schema.prisma
-- Los nombres coinciden con los @@index(map: ...) de model LogActividad en schema.prisma.

CREATE INDEX IF NOT EXISTS "log_actividad_createdAt_idx"  ON "log_actividad" ("createdAt");
CREATE INDEX IF NOT EXISTS "log_actividad_usuarioId_idx"  ON "log_actividad" ("usuarioId");
CREATE INDEX IF NOT EXISTS "log_actividad_registroId_idx" ON "log_actividad" ("registroId");
CREATE INDEX IF NOT EXISTS "log_actividad_accion_idx"     ON "log_actividad" ("accion");
