-- Monitoreo de caidas de ONUs por SNMP (traps + lectura de respaldo). Solo lectura sobre las OLT.
-- Idempotente (se puede correr varias veces). Aplicar desde isp-backend:
--   npx prisma db execute --file prisma/sql/20261214_monitoreo_onu.sql --schema prisma/schema.prisma

-- Tipo de notificacion para las alertas de OLT (campana del NOC)
ALTER TYPE "TipoNotificacion" ADD VALUE IF NOT EXISTS 'OLT_ALERTA';

-- Configuracion general (por si aun no existe) y semilla del monitoreo
CREATE TABLE IF NOT EXISTS "config_sistema" (
  "clave"           VARCHAR(60)  PRIMARY KEY,
  "valor"           JSONB        NOT NULL,
  "actualizado_por" TEXT,
  "updated_at"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT INTO "config_sistema" ("clave", "valor")
VALUES ('monitoreo_olt', '{"activo": true, "intervaloMin": 20, "umbralCaja": 4, "umbralLuz": 4, "trapsActivos": true, "retencionEventosDias": 180, "retencionResumenDias": 90}'::jsonb)
ON CONFLICT ("clave") DO NOTHING;

-- Ultimo estado conocido de cada ONU
CREATE TABLE IF NOT EXISTS "onu_estado_actual" (
  "olt_id"        TEXT         NOT NULL REFERENCES "olts"("id") ON DELETE CASCADE,
  "puerto"        VARCHAR(20)  NOT NULL,
  "onu_id"        INTEGER      NOT NULL,
  "serie"         VARCHAR(40),
  "nombre"        VARCHAR(200),
  "estado"        VARCHAR(30)  NOT NULL,
  "desde"         TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "actualizado_en" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("olt_id", "puerto", "onu_id")
);

-- Cambios de estado (historial por ONU)
CREATE TABLE IF NOT EXISTS "onu_eventos" (
  "id"              SERIAL       PRIMARY KEY,
  "olt_id"          TEXT         NOT NULL REFERENCES "olts"("id") ON DELETE CASCADE,
  "puerto"          VARCHAR(20)  NOT NULL,
  "onu_id"          INTEGER      NOT NULL,
  "serie"           VARCHAR(40),
  "nombre"          VARCHAR(200),
  "estado_anterior" VARCHAR(30),
  "estado_nuevo"    VARCHAR(30)  NOT NULL,
  "ocurrido_en"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "origen"          VARCHAR(10)  NOT NULL DEFAULT 'lectura'
);
CREATE INDEX IF NOT EXISTS "onu_eventos_onu_idx"   ON "onu_eventos" ("olt_id", "puerto", "onu_id", "ocurrido_en");
CREATE INDEX IF NOT EXISTS "onu_eventos_fecha_idx" ON "onu_eventos" ("ocurrido_en");

-- Una fila por puerto y lectura (graficos de ONUs en linea)
CREATE TABLE IF NOT EXISTS "olt_lectura_resumen" (
  "id"         SERIAL       PRIMARY KEY,
  "olt_id"     TEXT         NOT NULL REFERENCES "olts"("id") ON DELETE CASCADE,
  "puerto"     VARCHAR(20)  NOT NULL,
  "leido_en"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "total"      INTEGER      NOT NULL DEFAULT 0,
  "working"    INTEGER      NOT NULL DEFAULT 0,
  "los"        INTEGER      NOT NULL DEFAULT 0,
  "dying_gasp" INTEGER      NOT NULL DEFAULT 0,
  "offline"    INTEGER      NOT NULL DEFAULT 0,
  "otros"      INTEGER      NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS "olt_lectura_resumen_olt_idx"   ON "olt_lectura_resumen" ("olt_id", "leido_en");
CREATE INDEX IF NOT EXISTS "olt_lectura_resumen_fecha_idx" ON "olt_lectura_resumen" ("leido_en");

-- Alertas (caja, puerto, tarjeta, corte de luz, OLT sin respuesta)
CREATE TABLE IF NOT EXISTS "olt_alertas" (
  "id"         TEXT         PRIMARY KEY DEFAULT (gen_random_uuid())::text,
  "olt_id"     TEXT         NOT NULL REFERENCES "olts"("id") ON DELETE CASCADE,
  "tipo"       VARCHAR(30)  NOT NULL,
  "slot"       INTEGER,
  "puerto"     VARCHAR(20),
  "cantidad"   INTEGER      NOT NULL DEFAULT 0,
  "detalle"    JSONB,
  "mensaje"    TEXT         NOT NULL,
  "creada_en"  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "resuelta_en" TIMESTAMP(3),
  "vista_por"  TEXT,
  "vista_en"   TIMESTAMP(3)
);
CREATE INDEX IF NOT EXISTS "olt_alertas_olt_idx"    ON "olt_alertas" ("olt_id", "resuelta_en");
CREATE INDEX IF NOT EXISTS "olt_alertas_fecha_idx"  ON "olt_alertas" ("creada_en");

-- Traps SNMP recibidos (diagnostico; se conservan 7 dias)
CREATE TABLE IF NOT EXISTS "olt_traps" (
  "id"          SERIAL       PRIMARY KEY,
  "ip_origen"   VARCHAR(45)  NOT NULL,
  "recibido_en" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "oid_trap"    VARCHAR(200),
  "varbinds"    JSONB,
  "olt_ids"     TEXT[]       NOT NULL DEFAULT ARRAY[]::TEXT[]
);
CREATE INDEX IF NOT EXISTS "olt_traps_fecha_idx" ON "olt_traps" ("recibido_en");
