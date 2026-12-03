-- Reglas de formato del código PON de las ONUs, por modelo (producto) o por marca.
-- onu_reglas_codigo: una regla = prefijo + largo total + tipo de caracteres (+ opción de convertir 16 hex).
-- onu_regla_productos: modelos (productos) a los que aplica cada regla. Sin vínculos = regla general.
-- Idempotente (se puede correr varias veces). Aplicar desde isp-backend:
--   npx prisma db execute --file prisma/sql/20261202_onu_reglas_codigo.sql --schema prisma/schema.prisma

CREATE TABLE IF NOT EXISTS "onu_reglas_codigo" (
  "id"              SERIAL       PRIMARY KEY,
  "nombre"          VARCHAR(60)  NOT NULL,
  "prefijo"         VARCHAR(8)   NOT NULL DEFAULT '',
  "largo_total"     SMALLINT     NOT NULL,
  "caracteres"      VARCHAR(10)  NOT NULL DEFAULT 'HEX',
  "ejemplo"         VARCHAR(32)  NOT NULL,
  "convertir_hex16" BOOLEAN      NOT NULL DEFAULT FALSE,
  "activo"          BOOLEAN      NOT NULL DEFAULT TRUE,
  "creado_por"      TEXT,
  "created_at"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "onu_reglas_codigo_prefijo_chk"    CHECK ("prefijo" ~ '^[A-Z0-9]*$'),
  CONSTRAINT "onu_reglas_codigo_largo_chk"      CHECK ("largo_total" BETWEEN 4 AND 32 AND char_length("prefijo") < "largo_total"),
  CONSTRAINT "onu_reglas_codigo_caracteres_chk" CHECK ("caracteres" IN ('HEX','ALFANUM','DIGITOS'))
);
CREATE UNIQUE INDEX IF NOT EXISTS "onu_reglas_codigo_prefijo_largo_total_key" ON "onu_reglas_codigo"("prefijo","largo_total");

CREATE TABLE IF NOT EXISTS "onu_regla_productos" (
  "regla_id"    INTEGER NOT NULL REFERENCES "onu_reglas_codigo"("id") ON DELETE CASCADE,
  "producto_id" INTEGER NOT NULL REFERENCES "productos"("id") ON DELETE CASCADE,
  PRIMARY KEY ("regla_id","producto_id")
);
CREATE INDEX IF NOT EXISTS "onu_regla_productos_producto_id_idx" ON "onu_regla_productos"("producto_id");

-- Semilla (el SUPERADMIN la ajusta después en el NOC)
INSERT INTO "onu_reglas_codigo" ("nombre","prefijo","largo_total","caracteres","ejemplo","convertir_hex16","activo") VALUES
  ('OpticTimes','OPTI',12,'HEX','OPTI577A015F',FALSE,TRUE),
  ('ZTE',       'ZTEG',12,'HEX','ZTEGD91FDFB2',FALSE,TRUE),
  ('Huawei',    'HWTC',12,'HEX','HWTC058003B7',TRUE, TRUE),
  ('XPON',      'XPON',12,'HEX','XPON23833AA0',FALSE,TRUE),
  ('FiberHome', 'FHTT',12,'HEX','FHTT6A91C6C8',FALSE,TRUE),
  ('MAC (12 hex)','',   12,'HEX','70A56A320CED',FALSE,FALSE)
ON CONFLICT ("prefijo","largo_total") DO NOTHING;

-- Vínculos con los modelos ONU por nombre (ILIKE; solo productos de categoría ONU). Agrega los que falten:
-- si se vuelve a correr, reaparecen los que el SUPERADMIN haya quitado a mano.
INSERT INTO "onu_regla_productos" ("regla_id","producto_id")
SELECT r.id, p.id FROM "onu_reglas_codigo" r
JOIN "productos" p ON p.nombre ILIKE '%OPTICTIMES%' AND (p.categoria ILIKE 'onu' OR p.nombre ILIKE 'onu%')
WHERE r.prefijo = 'OPTI' AND r.largo_total = 12
ON CONFLICT DO NOTHING;

INSERT INTO "onu_regla_productos" ("regla_id","producto_id")
SELECT r.id, p.id FROM "onu_reglas_codigo" r
JOIN "productos" p ON p.nombre ILIKE '%ZTE%' AND (p.categoria ILIKE 'onu' OR p.nombre ILIKE 'onu%')
WHERE r.prefijo = 'ZTEG' AND r.largo_total = 12
ON CONFLICT DO NOTHING;

INSERT INTO "onu_regla_productos" ("regla_id","producto_id")
SELECT r.id, p.id FROM "onu_reglas_codigo" r
JOIN "productos" p ON p.nombre ILIKE '%HUAWEI%' AND (p.categoria ILIKE 'onu' OR p.nombre ILIKE 'onu%')
WHERE r.prefijo = 'HWTC' AND r.largo_total = 12
ON CONFLICT DO NOTHING;

INSERT INTO "onu_regla_productos" ("regla_id","producto_id")
SELECT r.id, p.id FROM "onu_reglas_codigo" r
JOIN "productos" p ON p.nombre ILIKE '%LANLY%' AND (p.categoria ILIKE 'onu' OR p.nombre ILIKE 'onu%')
WHERE r.prefijo = 'XPON' AND r.largo_total = 12
ON CONFLICT DO NOTHING;
