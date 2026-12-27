-- 1.12: the smart engine from the salon's reservation spec.
-- Cleanup time per service (blocks the specialist, hidden from clients), services that can't run
-- in parallel, the order inside an area (removal first, art last), per-specialist durations, and
-- optional pedicure chair / manicure table limits. Existing data keeps today's behaviour:
-- no cleanup, everything may run in parallel, no station limits.

ALTER TABLE "SalonSettings"
  ADD COLUMN "bufferBeforeClose" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "pedicureChairs" INTEGER,
  ADD COLUMN "manicureTables" INTEGER;

ALTER TABLE "Service"
  ADD COLUMN "bufferMinutes" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "parallelOk" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "stage" INTEGER NOT NULL DEFAULT 2;
-- Removals already go first (1.11 read it from the name); now it is a setting staff can change.
UPDATE "Service" SET "stage" = 1 WHERE "name" ~* '\m(retiro|retirar|remoci[oó]n|remover|quitar)\M';
ALTER TABLE "Service"
  ADD CONSTRAINT "Service_bufferMinutes_range" CHECK ("bufferMinutes" BETWEEN 0 AND 120),
  ADD CONSTRAINT "Service_stage_range" CHECK ("stage" BETWEEN 1 AND 3);

ALTER TABLE "TechnicianService" ADD COLUMN "durationMinutes" INTEGER;
ALTER TABLE "TechnicianService"
  ADD CONSTRAINT "TechnicianService_durationMinutes_range" CHECK ("durationMinutes" IS NULL OR "durationMinutes" BETWEEN 5 AND 600);

-- Each booked (or held) service keeps its own cleanup: the specialist is busy until
-- "blockedUntil", which the database keeps equal to "endAt" + "bufferMinutes".
ALTER TABLE "AppointmentItem"
  ADD COLUMN "bufferMinutes" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "blockedUntil" TIMESTAMP(3);
UPDATE "AppointmentItem" SET "blockedUntil" = "endAt";
ALTER TABLE "AppointmentItem" ALTER COLUMN "blockedUntil" SET NOT NULL;
ALTER TABLE "AppointmentItem"
  ADD CONSTRAINT "AppointmentItem_bufferMinutes_range" CHECK ("bufferMinutes" BETWEEN 0 AND 120);

ALTER TABLE "BookingHoldItem"
  ADD COLUMN "bufferMinutes" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "blockedUntil" TIMESTAMP(3);
UPDATE "BookingHoldItem" SET "blockedUntil" = "endAt";
ALTER TABLE "BookingHoldItem" ALTER COLUMN "blockedUntil" SET NOT NULL;

CREATE OR REPLACE FUNCTION "set_blocked_until"() RETURNS trigger AS $$
BEGIN
  NEW."blockedUntil" := NEW."endAt" + make_interval(mins => NEW."bufferMinutes");
  RETURN NEW;
END
$$ LANGUAGE plpgsql;

CREATE TRIGGER "AppointmentItem_set_blocked_until"
  BEFORE INSERT OR UPDATE OF "endAt", "bufferMinutes", "blockedUntil" ON "AppointmentItem"
  FOR EACH ROW EXECUTE FUNCTION "set_blocked_until"();
CREATE TRIGGER "BookingHoldItem_set_blocked_until"
  BEFORE INSERT OR UPDATE OF "endAt", "bufferMinutes", "blockedUntil" ON "BookingHoldItem"
  FOR EACH ROW EXECUTE FUNCTION "set_blocked_until"();

-- The database guard against double booking now covers the cleanup too.
ALTER TABLE "AppointmentItem" DROP CONSTRAINT IF EXISTS "AppointmentItem_no_technician_overlap";
ALTER TABLE "AppointmentItem"
  ADD CONSTRAINT "AppointmentItem_no_technician_overlap"
  EXCLUDE USING gist (
    "technicianId" WITH =,
    tsrange("startAt", "blockedUntil", '[)') WITH &&
  )
  WHERE ("blocksSchedule" = true);
CREATE INDEX "AppointmentItem_technicianId_startAt_blockedUntil_idx" ON "AppointmentItem" ("technicianId", "startAt", "blockedUntil");
CREATE INDEX "BookingHoldItem_technicianId_startAt_blockedUntil_idx" ON "BookingHoldItem" ("technicianId", "startAt", "blockedUntil");
