-- Configuración general clave -> JSON (config_sistema) y semilla del modo navideño.
-- El SUPERADMIN lo prende/apaga desde el NOC (PUT /api/config/navidad).
-- Idempotente (se puede correr varias veces; la semilla no pisa lo ya guardado). Aplicar desde isp-backend:
--   npx prisma db execute --file prisma/sql/20261202_config_navidad.sql --schema prisma/schema.prisma

CREATE TABLE IF NOT EXISTS "config_sistema" (
  "clave"           VARCHAR(60)  PRIMARY KEY,
  "valor"           JSONB        NOT NULL,
  "actualizado_por" TEXT,
  "updated_at"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO "config_sistema" ("clave", "valor")
VALUES ('navidad', '{"activo": false, "mensaje": "¡Felices fiestas! Gracias por tu esfuerzo este año. — Enet Fiber", "hasta": "2027-01-07"}'::jsonb)
ON CONFLICT ("clave") DO NOTHING;
