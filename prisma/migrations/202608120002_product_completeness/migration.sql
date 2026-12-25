-- Product completeness: multi-service visits, segment-level scheduling,
-- reporting data, waitlist, customer portal, gallery, loyalty/plans and inventory.

ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'WAITLIST_SLOT_AVAILABLE';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'CUSTOMER_LOGIN_CODE';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'LOYALTY_REWARD';

DO $$ BEGIN
  CREATE TYPE "VisitLayout" AS ENUM ('SEQUENTIAL', 'PARALLEL');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE TYPE "WaitlistStatus" AS ENUM ('ACTIVE', 'CONTACTED', 'BOOKED', 'EXPIRED', 'CANCELLED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE TYPE "CustomerAuthChannel" AS ENUM ('CONSOLE', 'WHATSAPP', 'EMAIL');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE TYPE "OfferPlanType" AS ENUM ('PACKAGE', 'MEMBERSHIP');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE TYPE "CustomerPlanStatus" AS ENUM ('ACTIVE', 'PAUSED', 'EXPIRED', 'CANCELLED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE TYPE "LoyaltyTransactionType" AS ENUM ('EARN', 'REDEEM', 'RESTORE', 'ADJUST', 'EXPIRE');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE TYPE "InventoryMovementType" AS ENUM ('PURCHASE', 'CONSUMPTION', 'ADJUSTMENT', 'WASTE', 'RETURN');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE "SalonSettings"
  ADD COLUMN IF NOT EXISTS "waitlistOfferMinutes" INTEGER NOT NULL DEFAULT 30,
  ADD COLUMN IF NOT EXISTS "customerLoginCodeMinutes" INTEGER NOT NULL DEFAULT 10,
  ADD COLUMN IF NOT EXISTS "loyaltyEarnEveryCents" INTEGER NOT NULL DEFAULT 1000,
  ADD COLUMN IF NOT EXISTS "loyaltyRedemptionCents" INTEGER NOT NULL DEFAULT 100,
  ADD COLUMN IF NOT EXISTS "loyaltyMinimumRedeemPoints" INTEGER NOT NULL DEFAULT 20,
  ADD COLUMN IF NOT EXISTS "allowNegativeInventory" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "SalonSettings"
  ADD CONSTRAINT "SalonSettings_waitlistOfferMinutes_check" CHECK ("waitlistOfferMinutes" BETWEEN 5 AND 1440),
  ADD CONSTRAINT "SalonSettings_customerLoginCodeMinutes_check" CHECK ("customerLoginCodeMinutes" BETWEEN 5 AND 60),
  ADD CONSTRAINT "SalonSettings_loyaltyEarnEveryCents_check" CHECK ("loyaltyEarnEveryCents" BETWEEN 1 AND 1000000),
  ADD CONSTRAINT "SalonSettings_loyaltyRedemptionCents_check" CHECK ("loyaltyRedemptionCents" BETWEEN 1 AND 100000),
  ADD CONSTRAINT "SalonSettings_loyaltyMinimumRedeemPoints_check" CHECK ("loyaltyMinimumRedeemPoints" BETWEEN 1 AND 1000000);

ALTER TABLE "Service" ADD COLUMN IF NOT EXISTS "imageUrl" TEXT;

ALTER TABLE "Appointment"
  ADD COLUMN IF NOT EXISTS "layout" "VisitLayout" NOT NULL DEFAULT 'SEQUENTIAL',
  ADD COLUMN IF NOT EXISTS "discountCents" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "planDiscountCents" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "loyaltyDiscountCents" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "loyaltyPointsRedeemed" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "loyaltyPointsEarned" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "referenceImageUrl" TEXT,
  ADD COLUMN IF NOT EXISTS "customerPlanId" TEXT;

ALTER TABLE "Appointment" DROP CONSTRAINT IF EXISTS "Appointment_booked_duration_check";
ALTER TABLE "Appointment"
  ADD CONSTRAINT "Appointment_booked_duration_check" CHECK ("bookedDurationMinutes" BETWEEN 5 AND 1440),
  ADD CONSTRAINT "Appointment_discount_check" CHECK ("discountCents" >= 0 AND "discountCents" <= "bookedPriceCents"),
  ADD CONSTRAINT "Appointment_discount_breakdown_check" CHECK (
    "planDiscountCents" >= 0
    AND "loyaltyDiscountCents" >= 0
    AND "discountCents" = "planDiscountCents" + "loyaltyDiscountCents"
  ),
  ADD CONSTRAINT "Appointment_loyalty_points_check" CHECK ("loyaltyPointsRedeemed" >= 0 AND "loyaltyPointsEarned" >= 0);

ALTER TABLE "BookingHold"
  ADD COLUMN IF NOT EXISTS "layout" "VisitLayout" NOT NULL DEFAULT 'SEQUENTIAL',
  ADD COLUMN IF NOT EXISTS "visitDurationMinutes" INTEGER,
  ADD COLUMN IF NOT EXISTS "totalPriceCents" INTEGER,
  ADD COLUMN IF NOT EXISTS "totalDepositCents" INTEGER;

UPDATE "BookingHold" AS hold
SET
  "visitDurationMinutes" = GREATEST(5, ROUND(EXTRACT(EPOCH FROM (hold."endAt" - hold."startAt")) / 60)::INTEGER),
  "totalPriceCents" = service."priceCents",
  "totalDepositCents" = service."depositCents"
FROM "Service" AS service
WHERE service."id" = hold."serviceId"
  AND (hold."visitDurationMinutes" IS NULL OR hold."totalPriceCents" IS NULL OR hold."totalDepositCents" IS NULL);

ALTER TABLE "BookingHold"
  ALTER COLUMN "visitDurationMinutes" SET NOT NULL,
  ALTER COLUMN "totalPriceCents" SET NOT NULL,
  ALTER COLUMN "totalDepositCents" SET NOT NULL,
  ADD CONSTRAINT "BookingHold_duration_check" CHECK ("visitDurationMinutes" BETWEEN 5 AND 1440),
  ADD CONSTRAINT "BookingHold_price_check" CHECK ("totalPriceCents" >= 0),
  ADD CONSTRAINT "BookingHold_deposit_check" CHECK ("totalDepositCents" >= 0 AND "totalDepositCents" <= "totalPriceCents");

CREATE TABLE "AppointmentItem" (
  "id" TEXT NOT NULL,
  "appointmentId" TEXT NOT NULL,
  "serviceId" TEXT NOT NULL,
  "technicianId" TEXT NOT NULL,
  "position" INTEGER NOT NULL,
  "startAt" TIMESTAMP(3) NOT NULL,
  "endAt" TIMESTAMP(3) NOT NULL,
  "bookedServiceName" TEXT NOT NULL,
  "bookedServiceCategory" TEXT NOT NULL,
  "bookedPriceCents" INTEGER NOT NULL,
  "bookedDurationMinutes" INTEGER NOT NULL,
  "bookedDepositCents" INTEGER NOT NULL,
  "planCreditUsed" BOOLEAN NOT NULL DEFAULT false,
  "planDiscountCents" INTEGER NOT NULL DEFAULT 0,
  "blocksSchedule" BOOLEAN NOT NULL DEFAULT true,
  "inventoryConsumedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AppointmentItem_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "AppointmentItem_range_check" CHECK ("startAt" < "endAt"),
  CONSTRAINT "AppointmentItem_price_check" CHECK ("bookedPriceCents" >= 0),
  CONSTRAINT "AppointmentItem_duration_check" CHECK ("bookedDurationMinutes" BETWEEN 5 AND 720),
  CONSTRAINT "AppointmentItem_deposit_check" CHECK ("bookedDepositCents" >= 0 AND "bookedDepositCents" <= "bookedPriceCents"),
  CONSTRAINT "AppointmentItem_plan_discount_check" CHECK ("planDiscountCents" >= 0 AND "planDiscountCents" <= "bookedPriceCents")
);

INSERT INTO "AppointmentItem" (
  "id", "appointmentId", "serviceId", "technicianId", "position", "startAt", "endAt",
  "bookedServiceName", "bookedServiceCategory", "bookedPriceCents", "bookedDurationMinutes",
  "bookedDepositCents", "blocksSchedule", "createdAt", "updatedAt"
)
SELECT
  'legacy_item_' || md5(random()::text || clock_timestamp()::text || appointment."id"),
  appointment."id", appointment."serviceId", appointment."technicianId", 0,
  appointment."startAt", appointment."endAt", appointment."bookedServiceName",
  appointment."bookedServiceCategory", appointment."bookedPriceCents",
  appointment."bookedDurationMinutes", appointment."bookedDepositCents",
  appointment."status" NOT IN ('CANCELLED', 'NO_SHOW'), appointment."createdAt", appointment."updatedAt"
FROM "Appointment" AS appointment
WHERE NOT EXISTS (
  SELECT 1 FROM "AppointmentItem" AS item WHERE item."appointmentId" = appointment."id"
);

CREATE TABLE "BookingHoldItem" (
  "id" TEXT NOT NULL,
  "bookingHoldId" TEXT NOT NULL,
  "serviceId" TEXT NOT NULL,
  "technicianId" TEXT NOT NULL,
  "position" INTEGER NOT NULL,
  "startAt" TIMESTAMP(3) NOT NULL,
  "endAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "BookingHoldItem_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "BookingHoldItem_range_check" CHECK ("startAt" < "endAt")
);

INSERT INTO "BookingHoldItem" (
  "id", "bookingHoldId", "serviceId", "technicianId", "position", "startAt", "endAt"
)
SELECT
  'legacy_hold_item_' || md5(random()::text || clock_timestamp()::text || hold."id"),
  hold."id", hold."serviceId", hold."technicianId", 0, hold."startAt", hold."endAt"
FROM "BookingHold" AS hold
WHERE NOT EXISTS (
  SELECT 1 FROM "BookingHoldItem" AS item WHERE item."bookingHoldId" = hold."id"
);

CREATE TABLE "WaitlistEntry" (
  "id" TEXT NOT NULL,
  "customerId" TEXT NOT NULL,
  "managementTokenHash" TEXT NOT NULL,
  "status" "WaitlistStatus" NOT NULL DEFAULT 'ACTIVE',
  "layout" "VisitLayout" NOT NULL DEFAULT 'SEQUENTIAL',
  "dateFrom" TEXT NOT NULL,
  "dateTo" TEXT NOT NULL,
  "preferredStartMinutes" INTEGER,
  "preferredEndMinutes" INTEGER,
  "notes" TEXT,
  "lastContactedAt" TIMESTAMP(3),
  "expiresAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "WaitlistEntry_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "WaitlistEntry_date_check" CHECK ("dateFrom" ~ '^\\d{4}-\\d{2}-\\d{2}$' AND "dateTo" ~ '^\\d{4}-\\d{2}-\\d{2}$' AND "dateFrom" <= "dateTo"),
  CONSTRAINT "WaitlistEntry_time_check" CHECK (
    ("preferredStartMinutes" IS NULL AND "preferredEndMinutes" IS NULL)
    OR ("preferredStartMinutes" BETWEEN 0 AND 1439 AND "preferredEndMinutes" BETWEEN 1 AND 1440 AND "preferredStartMinutes" < "preferredEndMinutes")
  )
);

CREATE TABLE "WaitlistService" (
  "waitlistEntryId" TEXT NOT NULL,
  "serviceId" TEXT NOT NULL,
  "technicianId" TEXT,
  "position" INTEGER NOT NULL,
  CONSTRAINT "WaitlistService_pkey" PRIMARY KEY ("waitlistEntryId", "position")
);

CREATE TABLE "CustomerAuthChallenge" (
  "id" TEXT NOT NULL,
  "customerId" TEXT NOT NULL,
  "codeHash" TEXT NOT NULL,
  "channel" "CustomerAuthChannel" NOT NULL,
  "destination" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "usedAt" TIMESTAMP(3),
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CustomerAuthChallenge_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "CustomerAuthChallenge_attempts_check" CHECK ("attempts" BETWEEN 0 AND 20)
);

CREATE TABLE "GalleryItem" (
  "id" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "description" TEXT,
  "imageUrl" TEXT NOT NULL,
  "thumbnailUrl" TEXT,
  "serviceId" TEXT,
  "technicianId" TEXT,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "featured" BOOLEAN NOT NULL DEFAULT false,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "GalleryItem_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "OfferPlan" (
  "id" TEXT NOT NULL,
  "type" "OfferPlanType" NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT,
  "priceCents" INTEGER NOT NULL,
  "validDays" INTEGER NOT NULL DEFAULT 90,
  "billingIntervalMonths" INTEGER,
  "discountPercent" INTEGER NOT NULL DEFAULT 0,
  "loyaltyBonusPoints" INTEGER NOT NULL DEFAULT 0,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "OfferPlan_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "OfferPlan_price_check" CHECK ("priceCents" >= 0),
  CONSTRAINT "OfferPlan_validity_check" CHECK ("validDays" BETWEEN 1 AND 3650),
  CONSTRAINT "OfferPlan_billing_check" CHECK ("billingIntervalMonths" IS NULL OR "billingIntervalMonths" BETWEEN 1 AND 36),
  CONSTRAINT "OfferPlan_discount_check" CHECK ("discountPercent" BETWEEN 0 AND 100),
  CONSTRAINT "OfferPlan_bonus_check" CHECK ("loyaltyBonusPoints" >= 0)
);

CREATE TABLE "OfferPlanService" (
  "offerPlanId" TEXT NOT NULL,
  "serviceId" TEXT NOT NULL,
  "quantity" INTEGER NOT NULL,
  CONSTRAINT "OfferPlanService_pkey" PRIMARY KEY ("offerPlanId", "serviceId"),
  -- A zero quantity is the membership association marker. Packages are
  -- required by the API to use positive quantities.
  CONSTRAINT "OfferPlanService_quantity_check" CHECK ("quantity" BETWEEN 0 AND 1000)
);

CREATE TABLE "CustomerPlan" (
  "id" TEXT NOT NULL,
  "customerId" TEXT NOT NULL,
  "offerPlanId" TEXT NOT NULL,
  "status" "CustomerPlanStatus" NOT NULL DEFAULT 'ACTIVE',
  "startsAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3),
  "autoRenew" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CustomerPlan_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "CustomerPlan_range_check" CHECK ("expiresAt" IS NULL OR "startsAt" < "expiresAt")
);

CREATE TABLE "CustomerPlanCredit" (
  "customerPlanId" TEXT NOT NULL,
  "serviceId" TEXT NOT NULL,
  "totalUses" INTEGER NOT NULL,
  "remainingUses" INTEGER NOT NULL,
  CONSTRAINT "CustomerPlanCredit_pkey" PRIMARY KEY ("customerPlanId", "serviceId"),
  CONSTRAINT "CustomerPlanCredit_uses_check" CHECK ("totalUses" >= 0 AND "remainingUses" >= 0 AND "remainingUses" <= "totalUses")
);

CREATE TABLE "LoyaltyAccount" (
  "customerId" TEXT NOT NULL,
  "points" INTEGER NOT NULL DEFAULT 0,
  "lifetimeEarned" INTEGER NOT NULL DEFAULT 0,
  "lifetimeRedeemed" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "LoyaltyAccount_pkey" PRIMARY KEY ("customerId"),
  CONSTRAINT "LoyaltyAccount_points_check" CHECK ("points" >= 0 AND "lifetimeEarned" >= 0 AND "lifetimeRedeemed" >= 0)
);

CREATE TABLE "LoyaltyTransaction" (
  "id" TEXT NOT NULL,
  "customerId" TEXT NOT NULL,
  "appointmentId" TEXT,
  "type" "LoyaltyTransactionType" NOT NULL,
  "points" INTEGER NOT NULL,
  "balanceAfter" INTEGER NOT NULL,
  "dedupeKey" TEXT,
  "note" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "LoyaltyTransaction_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "LoyaltyTransaction_balance_check" CHECK ("balanceAfter" >= 0)
);

CREATE TABLE "InventoryItem" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "sku" TEXT,
  "unit" TEXT NOT NULL DEFAULT 'unidad',
  "quantityMilliunits" INTEGER NOT NULL DEFAULT 0,
  "reorderLevelMilliunits" INTEGER NOT NULL DEFAULT 0,
  "costCents" INTEGER NOT NULL DEFAULT 0,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "InventoryItem_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "InventoryItem_reorder_check" CHECK ("reorderLevelMilliunits" >= 0),
  CONSTRAINT "InventoryItem_cost_check" CHECK ("costCents" >= 0)
);

CREATE TABLE "ServiceInventoryUsage" (
  "serviceId" TEXT NOT NULL,
  "inventoryItemId" TEXT NOT NULL,
  "quantityMilliunits" INTEGER NOT NULL,
  CONSTRAINT "ServiceInventoryUsage_pkey" PRIMARY KEY ("serviceId", "inventoryItemId"),
  CONSTRAINT "ServiceInventoryUsage_quantity_check" CHECK ("quantityMilliunits" > 0)
);

CREATE TABLE "InventoryMovement" (
  "id" TEXT NOT NULL,
  "inventoryItemId" TEXT NOT NULL,
  "appointmentId" TEXT,
  "appointmentItemId" TEXT,
  "staffUserId" TEXT,
  "type" "InventoryMovementType" NOT NULL,
  "quantityDeltaMilliunits" INTEGER NOT NULL,
  "balanceAfterMilliunits" INTEGER NOT NULL,
  "dedupeKey" TEXT,
  "reason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "InventoryMovement_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "InventoryMovement_delta_check" CHECK ("quantityDeltaMilliunits" <> 0)
);

CREATE UNIQUE INDEX "AppointmentItem_appointmentId_position_key" ON "AppointmentItem"("appointmentId", "position");
CREATE INDEX "AppointmentItem_technicianId_startAt_endAt_idx" ON "AppointmentItem"("technicianId", "startAt", "endAt");
CREATE INDEX "AppointmentItem_appointmentId_startAt_idx" ON "AppointmentItem"("appointmentId", "startAt");
CREATE INDEX "AppointmentItem_serviceId_startAt_idx" ON "AppointmentItem"("serviceId", "startAt");
CREATE UNIQUE INDEX "BookingHoldItem_bookingHoldId_position_key" ON "BookingHoldItem"("bookingHoldId", "position");
CREATE INDEX "BookingHoldItem_technicianId_startAt_endAt_idx" ON "BookingHoldItem"("technicianId", "startAt", "endAt");
CREATE UNIQUE INDEX "WaitlistEntry_managementTokenHash_key" ON "WaitlistEntry"("managementTokenHash");
CREATE INDEX "WaitlistEntry_status_dateFrom_dateTo_idx" ON "WaitlistEntry"("status", "dateFrom", "dateTo");
CREATE INDEX "WaitlistEntry_customerId_createdAt_idx" ON "WaitlistEntry"("customerId", "createdAt");
CREATE INDEX "WaitlistService_serviceId_technicianId_idx" ON "WaitlistService"("serviceId", "technicianId");
CREATE INDEX "CustomerAuthChallenge_customerId_expiresAt_idx" ON "CustomerAuthChallenge"("customerId", "expiresAt");
CREATE INDEX "CustomerAuthChallenge_codeHash_expiresAt_idx" ON "CustomerAuthChallenge"("codeHash", "expiresAt");
CREATE INDEX "GalleryItem_active_featured_sortOrder_idx" ON "GalleryItem"("active", "featured", "sortOrder");
CREATE INDEX "GalleryItem_serviceId_idx" ON "GalleryItem"("serviceId");
CREATE INDEX "GalleryItem_technicianId_idx" ON "GalleryItem"("technicianId");
CREATE INDEX "OfferPlan_active_type_name_idx" ON "OfferPlan"("active", "type", "name");
CREATE INDEX "CustomerPlan_customerId_status_expiresAt_idx" ON "CustomerPlan"("customerId", "status", "expiresAt");
CREATE INDEX "CustomerPlan_offerPlanId_idx" ON "CustomerPlan"("offerPlanId");
CREATE UNIQUE INDEX "LoyaltyTransaction_dedupeKey_key" ON "LoyaltyTransaction"("dedupeKey");
CREATE INDEX "LoyaltyTransaction_customerId_createdAt_idx" ON "LoyaltyTransaction"("customerId", "createdAt");
CREATE INDEX "LoyaltyTransaction_appointmentId_idx" ON "LoyaltyTransaction"("appointmentId");
CREATE UNIQUE INDEX "InventoryItem_sku_key" ON "InventoryItem"("sku");
CREATE INDEX "InventoryItem_active_name_idx" ON "InventoryItem"("active", "name");
CREATE UNIQUE INDEX "InventoryMovement_dedupeKey_key" ON "InventoryMovement"("dedupeKey");
CREATE INDEX "InventoryMovement_inventoryItemId_createdAt_idx" ON "InventoryMovement"("inventoryItemId", "createdAt");
CREATE INDEX "InventoryMovement_appointmentId_idx" ON "InventoryMovement"("appointmentId");
CREATE INDEX "Appointment_customerPlanId_idx" ON "Appointment"("customerPlanId");
CREATE INDEX "Customer_email_idx" ON "Customer"("email");

ALTER TABLE "AppointmentItem"
  ADD CONSTRAINT "AppointmentItem_appointmentId_fkey" FOREIGN KEY ("appointmentId") REFERENCES "Appointment"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "AppointmentItem_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "Service"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "AppointmentItem_technicianId_fkey" FOREIGN KEY ("technicianId") REFERENCES "Technician"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BookingHoldItem"
  ADD CONSTRAINT "BookingHoldItem_bookingHoldId_fkey" FOREIGN KEY ("bookingHoldId") REFERENCES "BookingHold"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "BookingHoldItem_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "Service"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "BookingHoldItem_technicianId_fkey" FOREIGN KEY ("technicianId") REFERENCES "Technician"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WaitlistEntry"
  ADD CONSTRAINT "WaitlistEntry_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WaitlistService"
  ADD CONSTRAINT "WaitlistService_waitlistEntryId_fkey" FOREIGN KEY ("waitlistEntryId") REFERENCES "WaitlistEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "WaitlistService_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "Service"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "WaitlistService_technicianId_fkey" FOREIGN KEY ("technicianId") REFERENCES "Technician"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "CustomerAuthChallenge"
  ADD CONSTRAINT "CustomerAuthChallenge_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "GalleryItem"
  ADD CONSTRAINT "GalleryItem_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "Service"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "GalleryItem_technicianId_fkey" FOREIGN KEY ("technicianId") REFERENCES "Technician"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "OfferPlanService"
  ADD CONSTRAINT "OfferPlanService_offerPlanId_fkey" FOREIGN KEY ("offerPlanId") REFERENCES "OfferPlan"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "OfferPlanService_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "Service"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CustomerPlan"
  ADD CONSTRAINT "CustomerPlan_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "CustomerPlan_offerPlanId_fkey" FOREIGN KEY ("offerPlanId") REFERENCES "OfferPlan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CustomerPlanCredit"
  ADD CONSTRAINT "CustomerPlanCredit_customerPlanId_fkey" FOREIGN KEY ("customerPlanId") REFERENCES "CustomerPlan"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "CustomerPlanCredit_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "Service"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "LoyaltyAccount"
  ADD CONSTRAINT "LoyaltyAccount_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LoyaltyTransaction"
  ADD CONSTRAINT "LoyaltyTransaction_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "LoyaltyTransaction_appointmentId_fkey" FOREIGN KEY ("appointmentId") REFERENCES "Appointment"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ServiceInventoryUsage"
  ADD CONSTRAINT "ServiceInventoryUsage_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "Service"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "ServiceInventoryUsage_inventoryItemId_fkey" FOREIGN KEY ("inventoryItemId") REFERENCES "InventoryItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "InventoryMovement"
  ADD CONSTRAINT "InventoryMovement_inventoryItemId_fkey" FOREIGN KEY ("inventoryItemId") REFERENCES "InventoryItem"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "InventoryMovement_appointmentId_fkey" FOREIGN KEY ("appointmentId") REFERENCES "Appointment"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "InventoryMovement_appointmentItemId_fkey" FOREIGN KEY ("appointmentItemId") REFERENCES "AppointmentItem"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "InventoryMovement_staffUserId_fkey" FOREIGN KEY ("staffUserId") REFERENCES "StaffUser"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Appointment"
  ADD CONSTRAINT "Appointment_customerPlanId_fkey" FOREIGN KEY ("customerPlanId") REFERENCES "CustomerPlan"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- The visit itself may span several technicians. Each service segment is the
-- authoritative resource reservation, so overlap protection moves here.
ALTER TABLE "Appointment" DROP CONSTRAINT IF EXISTS "Appointment_no_technician_overlap";
CREATE EXTENSION IF NOT EXISTS btree_gist;
ALTER TABLE "AppointmentItem"
  ADD CONSTRAINT "AppointmentItem_no_technician_overlap"
  EXCLUDE USING gist (
    "technicianId" WITH =,
    tsrange("startAt", "endAt", '[)') WITH &&
  )
  WHERE ("blocksSchedule" = true);
