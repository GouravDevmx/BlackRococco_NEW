-- 1.17 (GS, 27 Dec 23:40 and 23:49): the anticipo becomes one yes/no per client.
-- She pays it once; while it is ticked, every new cita is confirmed at once. It is never taken
-- off the bill and never refunded: an on-time cancellation keeps it, staff untick it (with a
-- note) after a no-show or a late cancellation. Plus an optional client profile and private
-- before/after photos of each visit.
ALTER TABLE "Customer"
  ADD COLUMN "anticipoPaid" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "anticipoCents" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "anticipoChangedAt" TIMESTAMP(3),
  ADD COLUMN "favoriteDrink" TEXT,
  ADD COLUMN "nailShape" TEXT,
  ADD COLUMN "nailLength" TEXT,
  ADD COLUMN "favoriteColors" TEXT,
  ADD COLUMN "styleNotes" TEXT,
  ADD COLUMN "photoConsent" BOOLEAN NOT NULL DEFAULT false,
  ADD CONSTRAINT "Customer_anticipoCents_check" CHECK ("anticipoCents" BETWEEN 0 AND 10000000);

ALTER TABLE "Appointment" ADD COLUMN "coveredByAnticipo" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "CustomerAnticipoEvent" (
  "id" TEXT NOT NULL,
  "customerId" TEXT NOT NULL,
  "paid" BOOLEAN NOT NULL,
  "amountCents" INTEGER NOT NULL DEFAULT 0,
  "note" TEXT,
  "appointmentId" TEXT,
  "reference" TEXT,
  "actorStaffId" TEXT,
  "actorLabel" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CustomerAnticipoEvent_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "CustomerAnticipoEvent_customerId_createdAt_idx" ON "CustomerAnticipoEvent"("customerId", "createdAt");
ALTER TABLE "CustomerAnticipoEvent" ADD CONSTRAINT "CustomerAnticipoEvent_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "VisitPhoto" (
  "id" TEXT NOT NULL,
  "appointmentId" TEXT NOT NULL,
  "customerId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "path" TEXT NOT NULL,
  "width" INTEGER NOT NULL,
  "height" INTEGER NOT NULL,
  "createdByStaffId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "VisitPhoto_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "VisitPhoto_kind_check" CHECK ("kind" IN ('BEFORE', 'AFTER'))
);
CREATE UNIQUE INDEX "VisitPhoto_path_key" ON "VisitPhoto"("path");
CREATE INDEX "VisitPhoto_appointmentId_createdAt_idx" ON "VisitPhoto"("appointmentId", "createdAt");
CREATE INDEX "VisitPhoto_customerId_createdAt_idx" ON "VisitPhoto"("customerId", "createdAt");
ALTER TABLE "VisitPhoto" ADD CONSTRAINT "VisitPhoto_appointmentId_fkey" FOREIGN KEY ("appointmentId") REFERENCES "Appointment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "VisitPhoto" ADD CONSTRAINT "VisitPhoto_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- There are no refunds any more: a paid anticipo that was waiting to be returned stays with her.
UPDATE "Payment" SET "status" = 'PAID', "updatedAt" = CURRENT_TIMESTAMP WHERE "status" = 'REFUND_PENDING';
UPDATE "Appointment" SET "paymentStatus" = 'PAID', "updatedAt" = CURRENT_TIMESTAMP WHERE "paymentStatus" = 'REFUND_PENDING';

-- Clients who already paid an anticipo keep it (the latest amount paid), unless that cita was a no-show.
WITH latest AS (
  SELECT DISTINCT ON (a."customerId") a."customerId", a."id" AS "appointmentId", a."reference", a."status", p."amountCents", p."updatedAt"
  FROM "Payment" p JOIN "Appointment" a ON a."id" = p."appointmentId"
  WHERE p."status" = 'PAID' AND p."amountCents" > 0
  ORDER BY a."customerId", p."updatedAt" DESC
)
UPDATE "Customer" c
SET "anticipoPaid" = true, "anticipoCents" = latest."amountCents", "anticipoChangedAt" = latest."updatedAt"
FROM latest
WHERE latest."customerId" = c."id" AND latest."status" <> 'NO_SHOW';

INSERT INTO "CustomerAnticipoEvent" ("id", "customerId", "paid", "amountCents", "note", "appointmentId", "reference", "actorLabel", "createdAt")
SELECT 'mig17-' || md5(c."id"), c."id", true, c."anticipoCents", 'Anticipo pagado antes de la versión 1.17.',
  (SELECT a."id" FROM "Appointment" a JOIN "Payment" p ON p."appointmentId" = a."id" WHERE a."customerId" = c."id" AND p."status" = 'PAID' ORDER BY p."updatedAt" DESC LIMIT 1),
  (SELECT a."reference" FROM "Appointment" a JOIN "Payment" p ON p."appointmentId" = a."id" WHERE a."customerId" = c."id" AND p."status" = 'PAID' ORDER BY p."updatedAt" DESC LIMIT 1),
  'Sistema', COALESCE(c."anticipoChangedAt", CURRENT_TIMESTAMP)
FROM "Customer" c WHERE c."anticipoPaid";
