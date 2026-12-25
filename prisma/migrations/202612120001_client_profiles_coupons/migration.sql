-- Client profiles, drinks menu, coupons and per-visit photos.

ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'COUPON_AVAILABLE';

CREATE TYPE "CouponKind" AS ENUM ('PERCENT', 'FIXED');
CREATE TYPE "CouponTrigger" AS ENUM ('WELCOME', 'BIRTHDAY');
CREATE TYPE "CustomerCouponSource" AS ENUM ('WELCOME', 'BIRTHDAY', 'STAFF', 'PROMO');

-- Drinks menu managed by the salon
CREATE TABLE "DrinkOption" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "DrinkOption_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "DrinkOption_active_sortOrder_idx" ON "DrinkOption"("active", "sortOrder");

-- Customer profile fields
ALTER TABLE "Customer"
  ADD COLUMN "birthMonth" INTEGER,
  ADD COLUMN "birthDay" INTEGER,
  ADD COLUMN "allergies" TEXT,
  ADD COLUMN "drinkOptionId" TEXT,
  ADD COLUMN "registeredAt" TIMESTAMP(3),
  ADD COLUMN "phoneVerifiedAt" TIMESTAMP(3),
  ADD CONSTRAINT "Customer_birthday_check" CHECK (
    ("birthMonth" IS NULL AND "birthDay" IS NULL)
    OR ("birthMonth" BETWEEN 1 AND 12 AND "birthDay" BETWEEN 1 AND 31)
  );
CREATE INDEX "Customer_birthMonth_birthDay_idx" ON "Customer"("birthMonth", "birthDay");
ALTER TABLE "Customer"
  ADD CONSTRAINT "Customer_drinkOptionId_fkey" FOREIGN KEY ("drinkOptionId") REFERENCES "DrinkOption"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Appointment coupon discount
-- The total discount must still equal the sum of its parts, now including the coupon.
ALTER TABLE "Appointment"
  ADD COLUMN "couponDiscountCents" INTEGER NOT NULL DEFAULT 0,
  DROP CONSTRAINT "Appointment_discount_breakdown_check",
  ADD CONSTRAINT "Appointment_discount_breakdown_check" CHECK (
    "planDiscountCents" >= 0
    AND "loyaltyDiscountCents" >= 0
    AND "couponDiscountCents" >= 0
    AND "discountCents" = "planDiscountCents" + "couponDiscountCents" + "loyaltyDiscountCents"
  );

-- Sign-up challenges have no customer until the code is verified
ALTER TABLE "CustomerAuthChallenge"
  ALTER COLUMN "customerId" DROP NOT NULL,
  ADD COLUMN "phoneE164" TEXT,
  ADD COLUMN "signupData" JSONB,
  ADD CONSTRAINT "CustomerAuthChallenge_target_check" CHECK ("customerId" IS NOT NULL OR "phoneE164" IS NOT NULL);
CREATE INDEX "CustomerAuthChallenge_phoneE164_createdAt_idx" ON "CustomerAuthChallenge"("phoneE164", "createdAt");

-- Coupons
CREATE TABLE "Coupon" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT,
  "code" TEXT,
  "kind" "CouponKind" NOT NULL,
  "value" INTEGER NOT NULL,
  "minSubtotalCents" INTEGER NOT NULL DEFAULT 0,
  "maxDiscountCents" INTEGER,
  "validDays" INTEGER,
  "startsAt" TIMESTAMP(3),
  "endsAt" TIMESTAMP(3),
  "maxRedemptions" INTEGER,
  "trigger" "CouponTrigger",
  "active" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Coupon_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Coupon_value_check" CHECK ("value" > 0 AND ("kind" <> 'PERCENT' OR "value" <= 100)),
  CONSTRAINT "Coupon_amounts_check" CHECK (
    "minSubtotalCents" >= 0
    AND ("maxDiscountCents" IS NULL OR "maxDiscountCents" > 0)
    AND ("validDays" IS NULL OR "validDays" BETWEEN 1 AND 730)
    AND ("maxRedemptions" IS NULL OR "maxRedemptions" > 0)
  ),
  CONSTRAINT "Coupon_window_check" CHECK ("startsAt" IS NULL OR "endsAt" IS NULL OR "startsAt" < "endsAt"),
  CONSTRAINT "Coupon_code_format_check" CHECK ("code" IS NULL OR "code" ~ '^[A-Z0-9_-]{3,32}$')
);
CREATE UNIQUE INDEX "Coupon_code_key" ON "Coupon"("code");
CREATE INDEX "Coupon_trigger_active_idx" ON "Coupon"("trigger", "active");
CREATE INDEX "Coupon_active_createdAt_idx" ON "Coupon"("active", "createdAt");

CREATE TABLE "CustomerCoupon" (
  "id" TEXT NOT NULL,
  "customerId" TEXT NOT NULL,
  "couponId" TEXT NOT NULL,
  "source" "CustomerCouponSource" NOT NULL,
  "issueKey" TEXT NOT NULL,
  "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3),
  "usedAt" TIMESTAMP(3),
  "revokedAt" TIMESTAMP(3),
  "appointmentId" TEXT,
  "discountCents" INTEGER NOT NULL DEFAULT 0,
  "issuedByStaffId" TEXT,
  CONSTRAINT "CustomerCoupon_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "CustomerCoupon_discountCents_check" CHECK ("discountCents" >= 0)
);
CREATE UNIQUE INDEX "CustomerCoupon_appointmentId_key" ON "CustomerCoupon"("appointmentId");
CREATE UNIQUE INDEX "CustomerCoupon_customerId_couponId_issueKey_key" ON "CustomerCoupon"("customerId", "couponId", "issueKey");
CREATE INDEX "CustomerCoupon_customerId_usedAt_idx" ON "CustomerCoupon"("customerId", "usedAt");
CREATE INDEX "CustomerCoupon_couponId_usedAt_idx" ON "CustomerCoupon"("couponId", "usedAt");
ALTER TABLE "CustomerCoupon"
  ADD CONSTRAINT "CustomerCoupon_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "CustomerCoupon_couponId_fkey" FOREIGN KEY ("couponId") REFERENCES "Coupon"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "CustomerCoupon_appointmentId_fkey" FOREIGN KEY ("appointmentId") REFERENCES "Appointment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Finished-work photos per visit
CREATE TABLE "AppointmentPhoto" (
  "id" TEXT NOT NULL,
  "appointmentId" TEXT NOT NULL,
  "imageUrl" TEXT NOT NULL,
  "caption" TEXT,
  "uploadedByStaffId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AppointmentPhoto_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "AppointmentPhoto_imageUrl_check" CHECK ("imageUrl" LIKE 'https://%')
);
CREATE INDEX "AppointmentPhoto_appointmentId_createdAt_idx" ON "AppointmentPhoto"("appointmentId", "createdAt");
ALTER TABLE "AppointmentPhoto"
  ADD CONSTRAINT "AppointmentPhoto_appointmentId_fkey" FOREIGN KEY ("appointmentId") REFERENCES "Appointment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
