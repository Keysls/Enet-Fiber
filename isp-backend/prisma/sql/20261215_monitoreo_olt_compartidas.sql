-- Monitoreo OLT: una misma OLT fisica registrada en varias sedes se monitorea UNA sola vez.
-- Clave fisica = (direccionIp, puertoSnmp). Canonica = el registro ACTIVO mas antiguo del grupo.
-- Este script mueve los datos de monitoreo ya guardados bajo registros NO canonicos a la canonica.
-- Idempotente (se puede correr varias veces; la segunda no cambia nada). Aplicar desde isp-backend:
--   npx prisma db execute --file prisma/sql/20261215_monitoreo_olt_compartidas.sql --schema prisma/schema.prisma
-- No crea ni borra tablas; no toca la tabla olts.

DO $$
BEGIN
  -- hermana -> canonica (solo registros activos con otra OLT mas antigua en la misma IP + puerto SNMP)
  CREATE TEMP TABLE _olt_canonica ON COMMIT DROP AS
  SELECT id, canonica FROM (
    SELECT id, FIRST_VALUE(id) OVER (PARTITION BY lower(btrim("direccionIp")), "puertoSnmp" ORDER BY "createdAt", id) AS canonica
    FROM olts WHERE activo
  ) x WHERE id <> canonica;

  IF NOT EXISTS (SELECT 1 FROM _olt_canonica) THEN RETURN; END IF;

  -- 1) Estado actual: por (puerto, onu_id) se conserva la fila mas reciente
  INSERT INTO onu_estado_actual (olt_id, puerto, onu_id, serie, nombre, estado, desde, actualizado_en)
  SELECT DISTINCT ON (m.canonica, e.puerto, e.onu_id) m.canonica, e.puerto, e.onu_id, e.serie, e.nombre, e.estado, e.desde, e.actualizado_en
  FROM onu_estado_actual e JOIN _olt_canonica m ON m.id = e.olt_id
  ORDER BY m.canonica, e.puerto, e.onu_id, e.actualizado_en DESC
  ON CONFLICT (olt_id, puerto, onu_id) DO UPDATE
    SET serie = EXCLUDED.serie, nombre = EXCLUDED.nombre, estado = EXCLUDED.estado,
        desde = EXCLUDED.desde, actualizado_en = EXCLUDED.actualizado_en
    WHERE EXCLUDED.actualizado_en > onu_estado_actual.actualizado_en;
  DELETE FROM onu_estado_actual WHERE olt_id IN (SELECT id FROM _olt_canonica);

  -- 2) Eventos: se reasignan; los que son el mismo cambio visto por dos registros (mismo puerto, ONU y
  --    transicion en menos de 10 min) se dejan una sola vez
  CREATE TEMP TABLE _ev_movidos ON COMMIT DROP AS
  SELECT id FROM onu_eventos WHERE olt_id IN (SELECT id FROM _olt_canonica);
  UPDATE onu_eventos e SET olt_id = m.canonica FROM _olt_canonica m WHERE e.olt_id = m.id;
  DELETE FROM onu_eventos e
  WHERE e.id IN (SELECT id FROM _ev_movidos)
    AND EXISTS (
      SELECT 1 FROM onu_eventos o
      WHERE o.id < e.id AND o.olt_id = e.olt_id AND o.puerto = e.puerto AND o.onu_id = e.onu_id
        AND o.estado_anterior IS NOT DISTINCT FROM e.estado_anterior AND o.estado_nuevo = e.estado_nuevo
        AND abs(extract(epoch FROM (o.ocurrido_en - e.ocurrido_en))) < 600
    );

  -- 3) Resumen por puerto: igual, lecturas del mismo puerto a menos de 3 min cuentan una vez
  CREATE TEMP TABLE _rs_movidos ON COMMIT DROP AS
  SELECT id FROM olt_lectura_resumen WHERE olt_id IN (SELECT id FROM _olt_canonica);
  UPDATE olt_lectura_resumen r SET olt_id = m.canonica FROM _olt_canonica m WHERE r.olt_id = m.id;
  DELETE FROM olt_lectura_resumen r
  WHERE r.id IN (SELECT id FROM _rs_movidos)
    AND EXISTS (
      SELECT 1 FROM olt_lectura_resumen o
      WHERE o.id < r.id AND o.olt_id = r.olt_id AND o.puerto = r.puerto
        AND abs(extract(epoch FROM (o.leido_en - r.leido_en))) < 180
    );

  -- 4) Alertas: se reasignan y, entre las ACTIVAS del mismo tipo/slot/puerto, queda la mas antigua
  --    (las demas se cierran, no se borran)
  UPDATE olt_alertas a SET olt_id = m.canonica FROM _olt_canonica m WHERE a.olt_id = m.id;
  UPDATE olt_alertas a SET resuelta_en = CURRENT_TIMESTAMP
  WHERE a.resuelta_en IS NULL
    AND EXISTS (
      SELECT 1 FROM olt_alertas o
      WHERE o.resuelta_en IS NULL AND o.olt_id = a.olt_id AND o.tipo = a.tipo
        AND COALESCE(o.puerto, o.slot::text) IS NOT DISTINCT FROM COALESCE(a.puerto, a.slot::text)
        AND (o.creada_en, o.id) < (a.creada_en, a.id)
    );
END $$;
