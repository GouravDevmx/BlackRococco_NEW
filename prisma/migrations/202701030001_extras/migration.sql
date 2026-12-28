-- 1.15: extras — add-ons chosen only on the booking page (Retiro de gel, Diseño, masaje de
-- cabeza, una bebida…). Each has its own price and minutes, and is offered with some services
-- or with the whole visit. A chosen extra is done by the same specialist, in the same block.
CREATE TABLE "ServiceExtra" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT,
  "priceCents" INTEGER NOT NULL DEFAULT 0,
  "durationMinutes" INTEGER NOT NULL DEFAULT 0,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "wholeVisit" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ServiceExtra_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ServiceExtra_price_check" CHECK ("priceCents" BETWEEN 0 AND 10000000),
  CONSTRAINT "ServiceExtra_minutes_check" CHECK ("durationMinutes" BETWEEN 0 AND 240)
);
CREATE INDEX "ServiceExtra_active_sortOrder_idx" ON "ServiceExtra"("active", "sortOrder");

CREATE TABLE "ServiceExtraLink" (
  "extraId" TEXT NOT NULL,
  "serviceId" TEXT NOT NULL,
  CONSTRAINT "ServiceExtraLink_pkey" PRIMARY KEY ("extraId", "serviceId")
);
CREATE INDEX "ServiceExtraLink_serviceId_idx" ON "ServiceExtraLink"("serviceId");
ALTER TABLE "ServiceExtraLink" ADD CONSTRAINT "ServiceExtraLink_extraId_fkey" FOREIGN KEY ("extraId") REFERENCES "ServiceExtra"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ServiceExtraLink" ADD CONSTRAINT "ServiceExtraLink_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "Service"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- What was chosen, kept on the booked service as it was sold (name, price, minutes), so a later
-- change to an extra never changes a booked visit.
ALTER TABLE "AppointmentItem" ADD COLUMN "extraIds" TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE "AppointmentItem" ADD COLUMN "extras" JSONB;
ALTER TABLE "AppointmentItem" ADD COLUMN "extrasPriceCents" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "AppointmentItem" ADD COLUMN "extrasMinutes" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "BookingHoldItem" ADD COLUMN "extraIds" TEXT[] NOT NULL DEFAULT '{}';
