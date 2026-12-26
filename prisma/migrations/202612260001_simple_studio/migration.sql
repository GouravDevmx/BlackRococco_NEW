-- 1.5.0 "simple studio": categories -> subcategories -> services with photos;
-- removes waitlist, gallery, packages, points, coupons, drinks, inventory,
-- activity log, online payments, calendar sync, parallel visits and email messages.

-- Categories (two levels) --------------------------------------------------
CREATE TABLE "ServiceCategory" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "parentId" TEXT,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ServiceCategory_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ServiceCategory_name_check" CHECK (length(btrim("name")) BETWEEN 2 AND 60),
  CONSTRAINT "ServiceCategory_not_own_parent_check" CHECK ("parentId" IS NULL OR "parentId" <> "id")
);
CREATE INDEX "ServiceCategory_parentId_sortOrder_idx" ON "ServiceCategory"("parentId", "sortOrder");
ALTER TABLE "ServiceCategory" ADD CONSTRAINT "ServiceCategory_parentId_fkey"
  FOREIGN KEY ("parentId") REFERENCES "ServiceCategory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Existing services keep working: one top-level "Servicios" category with a
-- subcategory for each old category name. The owner can rename or move them.
ALTER TABLE "Service" ADD COLUMN "categoryId" TEXT;
DO $$
DECLARE
  top_id TEXT;
  old_name TEXT;
  sub_id TEXT;
  position INTEGER := 0;
BEGIN
  IF EXISTS (SELECT 1 FROM "Service") THEN
    top_id := 'cat_' || substr(md5(random()::text || clock_timestamp()::text), 1, 21);
    INSERT INTO "ServiceCategory" ("id", "name", "sortOrder") VALUES (top_id, 'Servicios', 0);
    FOR old_name IN SELECT DISTINCT btrim("category") FROM "Service" ORDER BY 1 LOOP
      position := position + 10;
      sub_id := 'cat_' || substr(md5(random()::text || clock_timestamp()::text || old_name), 1, 21);
      INSERT INTO "ServiceCategory" ("id", "name", "parentId", "sortOrder")
        VALUES (sub_id, CASE WHEN length(old_name) >= 2 THEN left(old_name, 60) ELSE 'General' END, top_id, position);
      UPDATE "Service" SET "categoryId" = sub_id WHERE btrim("category") = old_name;
    END LOOP;
  END IF;
END $$;
ALTER TABLE "Service" ALTER COLUMN "categoryId" SET NOT NULL;
ALTER TABLE "Service" ADD CONSTRAINT "Service_categoryId_fkey"
  FOREIGN KEY ("categoryId") REFERENCES "ServiceCategory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
DROP INDEX IF EXISTS "Service_active_category_sortOrder_idx";
ALTER TABLE "Service" DROP COLUMN "category", DROP COLUMN "imageUrl";
CREATE INDEX "Service_active_categoryId_sortOrder_idx" ON "Service"("active", "categoryId", "sortOrder");

-- Service photos (files live in Supabase Storage) ---------------------------
CREATE TABLE "ServicePhoto" (
  "id" TEXT NOT NULL,
  "serviceId" TEXT NOT NULL,
  "path" TEXT NOT NULL,
  "width" INTEGER NOT NULL,
  "height" INTEGER NOT NULL,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ServicePhoto_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ServicePhoto_size_check" CHECK ("width" BETWEEN 1 AND 10000 AND "height" BETWEEN 1 AND 10000)
);
CREATE UNIQUE INDEX "ServicePhoto_path_key" ON "ServicePhoto"("path");
CREATE INDEX "ServicePhoto_serviceId_sortOrder_idx" ON "ServicePhoto"("serviceId", "sortOrder");
ALTER TABLE "ServicePhoto" ADD CONSTRAINT "ServicePhoto_serviceId_fkey"
  FOREIGN KEY ("serviceId") REFERENCES "Service"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Removed features ---------------------------------------------------------
DROP TABLE IF EXISTS "WaitlistService", "WaitlistEntry", "GalleryItem", "AppointmentPhoto",
  "OfferPlanService", "CustomerPlanCredit", "LoyaltyTransaction", "LoyaltyAccount",
  "ServiceInventoryUsage", "InventoryMovement", "InventoryItem", "WebhookEvent", "AuditLog",
  "CustomerCoupon", "Coupon" CASCADE;
ALTER TABLE "Appointment" DROP COLUMN IF EXISTS "customerPlanId" CASCADE;
DROP TABLE IF EXISTS "CustomerPlan", "OfferPlan" CASCADE;
ALTER TABLE "Customer" DROP COLUMN IF EXISTS "drinkOptionId" CASCADE;
DROP TABLE IF EXISTS "DrinkOption" CASCADE;

ALTER TABLE "SalonSettings"
  DROP COLUMN "waitlistOfferMinutes",
  DROP COLUMN "loyaltyEarnEveryCents",
  DROP COLUMN "loyaltyRedemptionCents",
  DROP COLUMN "loyaltyMinimumRedeemPoints",
  DROP COLUMN "allowNegativeInventory";

ALTER TABLE "Appointment"
  DROP COLUMN "discountCents",
  DROP COLUMN "planDiscountCents",
  DROP COLUMN "loyaltyDiscountCents",
  DROP COLUMN "couponDiscountCents",
  DROP COLUMN "loyaltyPointsRedeemed",
  DROP COLUMN "loyaltyPointsEarned",
  DROP COLUMN "layout",
  DROP COLUMN "referenceImageUrl",
  DROP COLUMN "calendarEventId";

ALTER TABLE "AppointmentItem"
  DROP COLUMN "planCreditUsed",
  DROP COLUMN "planDiscountCents",
  DROP COLUMN "inventoryConsumedAt";

ALTER TABLE "BookingHold" DROP COLUMN "layout";
ALTER TABLE "Technician" DROP COLUMN "bio";

-- Payments are manual deposits only: the method is recorded when staff confirm.
ALTER TABLE "Payment"
  DROP COLUMN "provider",
  DROP COLUMN "externalId",
  DROP COLUMN "providerPaymentId",
  DROP COLUMN "checkoutUrl",
  DROP COLUMN "providerStatus",
  DROP COLUMN "refundExternalId";
ALTER TABLE "Payment" ALTER COLUMN "method" DROP NOT NULL;
UPDATE "Payment" SET "method" = NULL WHERE "status" NOT IN ('PAID', 'REFUNDED', 'REFUND_PENDING');

ALTER TYPE "PaymentMethod" RENAME TO "PaymentMethod_old";
CREATE TYPE "PaymentMethod" AS ENUM ('CASH', 'CARD', 'TRANSFER');
ALTER TABLE "Payment" ALTER COLUMN "method" TYPE "PaymentMethod"
  USING (CASE WHEN "method"::text = 'ONLINE' THEN 'CARD' ELSE "method"::text END)::"PaymentMethod";
DROP TYPE "PaymentMethod_old";

-- Messages: WhatsApp, sent automatically or by staff from the admin (MANUAL);
-- the console channel is for development.
ALTER TABLE "NotificationOutbox" DROP COLUMN "subject";
DELETE FROM "NotificationOutbox"
  WHERE "type"::text IN ('WAITLIST_SLOT_AVAILABLE', 'LOYALTY_REWARD', 'COUPON_AVAILABLE') OR "channel"::text = 'EMAIL';
ALTER TYPE "NotificationType" RENAME TO "NotificationType_old";
CREATE TYPE "NotificationType" AS ENUM (
  'BOOKING_RECEIVED', 'BOOKING_CONFIRMED', 'BOOKING_CANCELLED', 'BOOKING_RESCHEDULED',
  'PAYMENT_RECEIVED', 'REMINDER', 'CUSTOMER_LOGIN_CODE'
);
ALTER TABLE "NotificationOutbox" ALTER COLUMN "type" TYPE "NotificationType" USING ("type"::text::"NotificationType");
DROP TYPE "NotificationType_old";

ALTER TYPE "NotificationChannel" RENAME TO "NotificationChannel_old";
CREATE TYPE "NotificationChannel" AS ENUM ('CONSOLE', 'WHATSAPP', 'MANUAL');
ALTER TABLE "NotificationOutbox" ALTER COLUMN "channel" TYPE "NotificationChannel" USING ("channel"::text::"NotificationChannel");
DROP TYPE "NotificationChannel_old";

DELETE FROM "CustomerAuthChallenge" WHERE "channel"::text = 'EMAIL';
ALTER TYPE "CustomerAuthChannel" RENAME TO "CustomerAuthChannel_old";
CREATE TYPE "CustomerAuthChannel" AS ENUM ('CONSOLE', 'WHATSAPP');
ALTER TABLE "CustomerAuthChallenge" ALTER COLUMN "channel" TYPE "CustomerAuthChannel" USING ("channel"::text::"CustomerAuthChannel");
DROP TYPE "CustomerAuthChannel_old";

DROP TYPE IF EXISTS "VisitLayout", "WaitlistStatus", "OfferPlanType", "CustomerPlanStatus",
  "LoyaltyTransactionType", "InventoryMovementType", "CouponKind", "CouponTrigger", "CustomerCouponSource";

-- On Supabase, keep new tables out of the public API like the rest.
DO $$
DECLARE
  table_name TEXT;
BEGIN
  FOR table_name IN
    SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT c.relrowsecurity
      AND pg_get_userbyid(c.relowner) = current_user
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON public."ServiceCategory", public."ServicePhoto" FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON public."ServiceCategory", public."ServicePhoto" FROM authenticated';
  END IF;
END $$;
