-- Limpiar ONUs caidas: historial de borrados en la OLT (con respaldo de la configuracion) y propuestas
-- de limpieza pendientes de autorizar (aviso automatico). La configuracion del aviso automatico
-- (limpiezaActiva, limpiezaCadaDias, limpiezaHorasMin, limpiezaMax, limpiezaUltima) vive en el JSON
-- config_sistema('monitoreo_olt'): no requiere columnas nuevas.
-- Idempotente (se puede correr varias veces). Aplicar desde isp-backend:
--   npx prisma db execute --file prisma/sql/20261222_limpieza_onus.sql --schema prisma/schema.prisma

CREATE TABLE IF NOT EXISTS "onu_limpiezas" (
  "id"           TEXT         PRIMARY KEY DEFAULT (gen_random_uuid())::text,
  "olt_id"       TEXT         NOT NULL,
  "olt_nombre"   VARCHAR(150) NOT NULL,
  "puerto"       VARCHAR(20)  NOT NULL,
  "onu_id"       INTEGER      NOT NULL,
  "serie"        VARCHAR(40),
  "nombre"       VARCHAR(200),
  "estado"       VARCHAR(30),
  "desde"        TIMESTAMP(3),
  "horas_caida"  INTEGER      NOT NULL DEFAULT 0,
  "respaldo"     TEXT,
  "automatica"   BOOLEAN      NOT NULL DEFAULT false,
  "usuario_id"   TEXT,
  "ok"           BOOLEAN      NOT NULL DEFAULT false,
  "motivo"       TEXT,
  "created_at"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "onu_limpiezas_olt_idx"   ON "onu_limpiezas" ("olt_id");
CREATE INDEX IF NOT EXISTS "onu_limpiezas_fecha_idx" ON "onu_limpiezas" ("created_at");

CREATE TABLE IF NOT EXISTS "onu_limpieza_propuestas" (
  "id"                TEXT         PRIMARY KEY DEFAULT (gen_random_uuid())::text,
  "created_at"        TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "estado"            VARCHAR(12)  NOT NULL DEFAULT 'PENDIENTE',
  "horas_min"         INTEGER      NOT NULL DEFAULT 42,
  "items"             JSONB        NOT NULL DEFAULT '[]'::jsonb,
  "puertos_omitidos"  JSONB        NOT NULL DEFAULT '[]'::jsonb,
  "resuelta_por"      TEXT,
  "resuelta_en"       TIMESTAMP(3),
  "resultado"         JSONB
);
CREATE INDEX IF NOT EXISTS "onu_limpieza_propuestas_estado_idx" ON "onu_limpieza_propuestas" ("estado", "created_at");
