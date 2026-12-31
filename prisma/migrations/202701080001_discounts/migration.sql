-- 1.26: discounts attached to a client, public offers with a real price rule, and one discount per visit.
ALTER TABLE "Customer" ADD COLUMN "anniversaryMonth" INTEGER, ADD COLUMN "anniversaryDay" INTEGER;

CREATE TABLE "CustomerDiscount" (
  "id" TEXT NOT NULL,
  "customerId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "mode" TEXT NOT NULL,
  "percent" INTEGER NOT NULL DEFAULT 0,
  "amountCents" INTEGER NOT NULL DEFAULT 0,
  "dateWindow" TEXT NOT NULL DEFAULT 'DAY',
  "serviceIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "bundles" BOOLEAN NOT NULL DEFAULT true,
  "validFrom" TEXT,
  "validUntil" TEXT,
  "note" TEXT,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "createdById" TEXT,
  "createdByName" TEXT NOT NULL,
  "removedAt" TIMESTAMP(3),
  "removedByName" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CustomerDiscount_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "CustomerDiscount_kind_check" CHECK ("kind" IN ('NEXT_VISIT', 'BIRTHDAY', 'ANNIVERSARY')),
  CONSTRAINT "CustomerDiscount_window_check" CHECK ("dateWindow" IN ('DAY', 'WEEK', 'MONTH')),
  CONSTRAINT "CustomerDiscount_value_check" CHECK (("mode" = 'PERCENT' AND "percent" BETWEEN 1 AND 100) OR ("mode" = 'FIXED' AND "amountCents" >= 100))
);
CREATE INDEX "CustomerDiscount_customerId_active_idx" ON "CustomerDiscount"("customerId", "active");
ALTER TABLE "CustomerDiscount" ADD CONSTRAINT "CustomerDiscount_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- One birthday and one anniversary discount at a time per client.
CREATE UNIQUE INDEX "CustomerDiscount_one_yearly" ON "CustomerDiscount"("customerId", "kind") WHERE "active" AND "kind" <> 'NEXT_VISIT';

ALTER TABLE "Appointment"
  ADD COLUMN "discountCents" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "discountSource" TEXT,
  ADD COLUMN "discountLabel" TEXT,
  ADD COLUMN "discountRule" JSONB,
  ADD COLUMN "customerDiscountId" TEXT,
  ADD COLUMN "offerId" TEXT,
  ADD COLUMN "discountPeriod" TEXT NOT NULL DEFAULT '',
  ADD CONSTRAINT "Appointment_discount_check" CHECK ("discountCents" >= 0 AND "bookedPriceCents" >= 0);
CREATE INDEX "Appointment_customerDiscountId_idx" ON "Appointment"("customerDiscountId");
ALTER TABLE "Appointment" ADD CONSTRAINT "Appointment_customerDiscountId_fkey" FOREIGN KEY ("customerDiscountId") REFERENCES "CustomerDiscount"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- The last word on "only once", even with two bookings at the same instant. A cancelled visit
-- (by her, by the salon or for not paying) gives the discount back; a no-show does not.
CREATE UNIQUE INDEX "Appointment_client_discount_once" ON "Appointment"("customerDiscountId", "discountPeriod") WHERE "customerDiscountId" IS NOT NULL AND "status" <> 'CANCELLED';
CREATE UNIQUE INDEX "Appointment_offer_once" ON "Appointment"("customerId", "offerId") WHERE "offerId" IS NOT NULL AND "status" <> 'CANCELLED';

-- Same protection as the other tables: closed to Supabase's public API roles.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'CustomerDiscount' AND tableowner = current_user) THEN
    ALTER TABLE "CustomerDiscount" ENABLE ROW LEVEL SECURITY;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE "CustomerDiscount" FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE "CustomerDiscount" FROM authenticated;
  END IF;
END $$;
