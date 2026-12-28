-- Sectores: la empresa se divide en 4 sectores y cada sede pertenece a uno.
-- Un operador NOC puede tener uno o varios sectores (usuario_sectores) y solo ve las sedes de esos
-- sectores; sin ningun sector ve todo. SUPERADMIN y GERENTE siempre ven todo.
-- Idempotente (se puede correr varias veces). Aplicar desde isp-backend:
--   npx prisma db execute --file prisma/sql/20261224_sectores.sql --schema prisma/schema.prisma

BEGIN;

CREATE TABLE IF NOT EXISTS "sectores" (
  "id"        TEXT         PRIMARY KEY DEFAULT (gen_random_uuid())::text,
  "nombre"    TEXT         NOT NULL,
  "orden"     INTEGER      NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS "sectores_nombre_key" ON "sectores" ("nombre");

ALTER TABLE "sedes" ADD COLUMN IF NOT EXISTS "sectorId" TEXT;
CREATE INDEX IF NOT EXISTS "sedes_sectorId_idx" ON "sedes" ("sectorId");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sedes_sectorId_fkey') THEN
    ALTER TABLE "sedes" ADD CONSTRAINT "sedes_sectorId_fkey"
      FOREIGN KEY ("sectorId") REFERENCES "sectores"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "usuario_sectores" (
  "usuarioId" TEXT NOT NULL,
  "sectorId"  TEXT NOT NULL,
  CONSTRAINT "usuario_sectores_pkey" PRIMARY KEY ("usuarioId", "sectorId")
);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'usuario_sectores_usuarioId_fkey') THEN
    ALTER TABLE "usuario_sectores" ADD CONSTRAINT "usuario_sectores_usuarioId_fkey"
      FOREIGN KEY ("usuarioId") REFERENCES "usuarios"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'usuario_sectores_sectorId_fkey') THEN
    ALTER TABLE "usuario_sectores" ADD CONSTRAINT "usuario_sectores_sectorId_fkey"
      FOREIGN KEY ("sectorId") REFERENCES "sectores"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

INSERT INTO "sectores" ("nombre", "orden") VALUES
  ('La Libertad', 1),
  ('Nororiente',  2),
  ('Alto Mayo',   3),
  ('Huallaga',    4)
ON CONFLICT ("nombre") DO UPDATE SET "orden" = EXCLUDED."orden";

UPDATE "sedes" SET "sectorId" = (SELECT "id" FROM "sectores" WHERE "nombre" = 'La Libertad')
 WHERE "nombre" IN ('Sede Trujillo', 'Sede Guadalupe', 'Sede Porvenir');

UPDATE "sedes" SET "sectorId" = (SELECT "id" FROM "sectores" WHERE "nombre" = 'Nororiente')
 WHERE "nombre" IN ('Sede Bagua Capital', 'Sede Bagua Grande', 'Sede Jaen');

UPDATE "sedes" SET "sectorId" = (SELECT "id" FROM "sectores" WHERE "nombre" = 'Alto Mayo')
 WHERE "nombre" IN ('Sede Nueva Cajamarca', 'Sede Rioja', 'Sede Soritor',
                    'Sede Naranjillo / Naranjos / Varias Oficinas', 'Sede Segunda Jerusalen');

UPDATE "sedes" SET "sectorId" = (SELECT "id" FROM "sectores" WHERE "nombre" = 'Huallaga')
 WHERE "nombre" IN ('Sede Juanjui', 'Sede Bellavista', 'Sede San Hilarion', 'Sede Yurimaguas', 'Sede Consuelo');

-- 'Sede Prueba' queda sin sector.

COMMIT;
