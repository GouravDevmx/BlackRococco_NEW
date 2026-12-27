-- 1.14: the growth part of the salon's reservation spec (NAIL-501/502/503).

-- NAIL-501 smart deposit: when on, the deposit rule applies only to long visits or visits
-- with two specialists at the same time. Off by default: nothing changes until it's turned on.
ALTER TABLE "SalonSettings" ADD COLUMN "depositSmart" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "SalonSettings" ADD COLUMN "depositSmartMinutes" INTEGER NOT NULL DEFAULT 90;
ALTER TABLE "SalonSettings" ADD CONSTRAINT "SalonSettings_depositSmartMinutes_check" CHECK ("depositSmartMinutes" BETWEEN 30 AND 480);

-- NAIL-502 return reminder: days after a visit to suggest the next one (null = none).
ALTER TABLE "Service" ADD COLUMN "rebookDays" INTEGER;
ALTER TABLE "Service" ADD CONSTRAINT "Service_rebookDays_check" CHECK ("rebookDays" IS NULL OR "rebookDays" BETWEEN 7 AND 120);
-- Gelish lasts about three weeks: gel services (not the removals) suggest coming back at 21 days.
UPDATE "Service" SET "rebookDays" = 21
WHERE "stage" <> 1 AND "archivedAt" IS NULL AND "name" ~* '\mgel';

ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'REBOOK_REMINDER';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'WAITLIST_OPENING';

-- NAIL-503 waitlist: a client asks to hear if a time opens on a day for her services.
CREATE TYPE "WaitlistStatus" AS ENUM ('WAITING', 'NOTIFIED', 'BOOKED', 'CLOSED');
CREATE TABLE "WaitlistEntry" (
  "id" TEXT NOT NULL,
  "customerId" TEXT,
  "name" TEXT NOT NULL,
  "phone" TEXT NOT NULL,
  "phoneE164" TEXT NOT NULL,
  "date" TEXT NOT NULL,
  "serviceIds" TEXT[] NOT NULL,
  "technicianId" TEXT,
  "status" "WaitlistStatus" NOT NULL DEFAULT 'WAITING',
  "notifiedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "WaitlistEntry_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "WaitlistEntry_date_check" CHECK ("date" ~ '^\d{4}-\d{2}-\d{2}$'),
  CONSTRAINT "WaitlistEntry_services_check" CHECK (cardinality("serviceIds") BETWEEN 1 AND 6)
);
CREATE UNIQUE INDEX "WaitlistEntry_phoneE164_date_key" ON "WaitlistEntry"("phoneE164", "date");
CREATE INDEX "WaitlistEntry_date_status_idx" ON "WaitlistEntry"("date", "status");
ALTER TABLE "WaitlistEntry" ADD CONSTRAINT "WaitlistEntry_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "WaitlistEntry" ADD CONSTRAINT "WaitlistEntry_technicianId_fkey" FOREIGN KEY ("technicianId") REFERENCES "Technician"("id") ON DELETE SET NULL ON UPDATE CASCADE;
