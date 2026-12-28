-- 1.18 (GS, 28 Dec 12:39): the home page photos and text are edited from Configuración, clients
-- leave reviews that the salon approves, and confirmed citas go to the salon's Google Calendar.
ALTER TABLE "SalonSettings"
  ADD COLUMN "heroPhotoPath" TEXT,
  ADD COLUMN "heroPhotoWidth" INTEGER,
  ADD COLUMN "heroPhotoHeight" INTEGER,
  ADD COLUMN "heroTitle" TEXT,
  ADD COLUMN "heroSubtitle" TEXT,
  ADD COLUMN "aboutPhotoPath" TEXT,
  ADD COLUMN "aboutPhotoWidth" INTEGER,
  ADD COLUMN "aboutPhotoHeight" INTEGER,
  ADD COLUMN "aboutTitle" TEXT,
  ADD COLUMN "aboutText" TEXT,
  ADD COLUMN "googleReviewsUrl" TEXT,
  ADD COLUMN "googleRating" DOUBLE PRECISION,
  ADD COLUMN "googleReviewCount" INTEGER,
  ADD COLUMN "reviewsOpen" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "googleCalendarId" TEXT,
  ADD CONSTRAINT "SalonSettings_googleRating_check" CHECK ("googleRating" IS NULL OR ("googleRating" >= 1 AND "googleRating" <= 5)),
  ADD CONSTRAINT "SalonSettings_googleReviewCount_check" CHECK ("googleReviewCount" IS NULL OR "googleReviewCount" >= 0);

CREATE TABLE "Review" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "rating" INTEGER NOT NULL,
  "text" TEXT NOT NULL,
  "serviceName" TEXT,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "reply" TEXT,
  "repliedAt" TIMESTAMP(3),
  "verified" BOOLEAN NOT NULL DEFAULT false,
  "appointmentId" TEXT,
  "customerId" TEXT,
  "publishedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Review_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Review_rating_check" CHECK ("rating" BETWEEN 1 AND 5),
  CONSTRAINT "Review_status_check" CHECK ("status" IN ('PENDING', 'PUBLISHED', 'HIDDEN'))
);
CREATE UNIQUE INDEX "Review_appointmentId_key" ON "Review"("appointmentId");
CREATE INDEX "Review_status_publishedAt_idx" ON "Review"("status", "publishedAt");
CREATE INDEX "Review_createdAt_idx" ON "Review"("createdAt");
ALTER TABLE "Review" ADD CONSTRAINT "Review_appointmentId_fkey" FOREIGN KEY ("appointmentId") REFERENCES "Appointment"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Review" ADD CONSTRAINT "Review_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Google Calendar: every change to a cita's status, time or services raises "calendarVersion";
-- the sync job brings the salon's calendar up to that version and records it in
-- "calendarSyncedVersion". Kept by the database, so no screen or job can forget to flag a change.
ALTER TABLE "Appointment"
  ADD COLUMN "googleEventId" TEXT,
  ADD COLUMN "calendarVersion" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "calendarSyncedVersion" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "calendarSyncAttempts" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "calendarNextTryAt" TIMESTAMP(3),
  ADD COLUMN "calendarSyncError" TEXT;
-- Citas that already exist count as synced: when the calendar is connected, the job adds the
-- upcoming confirmed ones on its own (see lib/calendar-sync.ts).
UPDATE "Appointment" SET "calendarSyncedVersion" = "calendarVersion" WHERE "endAt" < now();

CREATE OR REPLACE FUNCTION "appointment_calendar_bump"() RETURNS trigger AS $$
BEGIN
  IF NEW."status" IS DISTINCT FROM OLD."status"
     OR NEW."startAt" IS DISTINCT FROM OLD."startAt"
     OR NEW."endAt" IS DISTINCT FROM OLD."endAt"
     OR NEW."bookedServiceName" IS DISTINCT FROM OLD."bookedServiceName"
     OR NEW."technicianId" IS DISTINCT FROM OLD."technicianId"
     OR NEW."notes" IS DISTINCT FROM OLD."notes" THEN
    NEW."calendarVersion" := OLD."calendarVersion" + 1;
    NEW."calendarSyncAttempts" := 0;
    NEW."calendarNextTryAt" := NULL;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "Appointment_calendar_bump" BEFORE UPDATE ON "Appointment"
  FOR EACH ROW EXECUTE FUNCTION "appointment_calendar_bump"();

CREATE OR REPLACE FUNCTION "appointment_item_calendar_bump"() RETURNS trigger AS $$
BEGIN
  UPDATE "Appointment"
     SET "calendarVersion" = "calendarVersion" + 1, "calendarSyncAttempts" = 0, "calendarNextTryAt" = NULL
   WHERE "id" = COALESCE(NEW."appointmentId", OLD."appointmentId");
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "AppointmentItem_calendar_bump" AFTER INSERT OR UPDATE OF "serviceId", "technicianId", "startAt", "endAt" OR DELETE ON "AppointmentItem"
  FOR EACH ROW EXECUTE FUNCTION "appointment_item_calendar_bump"();
