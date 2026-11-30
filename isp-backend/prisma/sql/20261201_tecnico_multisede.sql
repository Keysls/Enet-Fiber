-- Técnicos que también trabajan en otras sedes + sede de recojos + sede de trabajo del consumo.
-- Idempotente. CORRER ANTES de desplegar el backend nuevo (Prisma lee recojos.sede_id y
-- consumo_tecnico.sede_trabajo_id en cada consulta). Es aditivo: el código viejo sigue funcionando.
-- Aplicar desde isp-backend:
--   npx prisma db execute --file prisma/sql/20261201_tecnico_multisede.sql --schema prisma/schema.prisma

-- 1) Sedes extra por técnico
CREATE TABLE IF NOT EXISTS "tecnico_sedes_extra" (
  "tecnico_id" TEXT         NOT NULL,
  "sede_id"    TEXT         NOT NULL,
  "creado_por" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "tecnico_sedes_extra_pkey" PRIMARY KEY ("tecnico_id", "sede_id")
);
CREATE INDEX IF NOT EXISTS "tecnico_sedes_extra_sede_id_idx" ON "tecnico_sedes_extra"("sede_id");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tecnico_sedes_extra_tecnico_id_fkey') THEN
    ALTER TABLE "tecnico_sedes_extra"
      ADD CONSTRAINT "tecnico_sedes_extra_tecnico_id_fkey"
      FOREIGN KEY ("tecnico_id") REFERENCES "tecnicos"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tecnico_sedes_extra_sede_id_fkey') THEN
    ALTER TABLE "tecnico_sedes_extra"
      ADD CONSTRAINT "tecnico_sedes_extra_sede_id_fkey"
      FOREIGN KEY ("sede_id") REFERENCES "sedes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- 2) Sede a la que vuelve cada equipo recogido (NULL = sede base del técnico, datos viejos)
ALTER TABLE "recojos" ADD COLUMN IF NOT EXISTS "sede_id" TEXT;
CREATE INDEX IF NOT EXISTS "recojos_sede_id_idx" ON "recojos"("sede_id");
-- Los recojos abiertos quedan con la sede base actual del técnico (lo que ya pasaba implícitamente)
UPDATE "recojos" r SET "sede_id" = t."sedeId"
FROM "tecnicos" t
WHERE r."tecnico_id" = t."id" AND r."sede_id" IS NULL AND r."estado" IN ('en_mano', 'en_revision');

-- 3) Sede donde se gastó el material (orden / trabajo de planta externa).
--    consumo_tecnico."sedeId" sigue siendo la sede de la que salió el material.
ALTER TABLE "consumo_tecnico" ADD COLUMN IF NOT EXISTS "sede_trabajo_id" TEXT;
CREATE INDEX IF NOT EXISTS "consumo_tecnico_sede_trabajo_id_idx" ON "consumo_tecnico"("sede_trabajo_id");
CREATE INDEX IF NOT EXISTS "consumo_tecnico_tecnico_sede_idx"     ON "consumo_tecnico"("tecnico_id", "sedeId");

-- Relleno de históricos: orden citada en la descripción ("Orden: <uuid>") y trabajos PE
UPDATE "consumo_tecnico" c SET "sede_trabajo_id" = o."sedeId"
FROM "ordenes_servicio" o
WHERE c."sede_trabajo_id" IS NULL
  AND c."descripcion" ~* '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
  AND o."id" = lower(substring(c."descripcion" from '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}'));

UPDATE "consumo_tecnico" c SET "sede_trabajo_id" = p."sedeId"
FROM "trabajos_planta_externa" p
WHERE c."sede_trabajo_id" IS NULL AND c."trabajo_pe_id" = p."id";
