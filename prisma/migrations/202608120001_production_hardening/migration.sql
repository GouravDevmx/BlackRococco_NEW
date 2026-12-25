-- Production hardening: authoritative scheduling, secure customer access,
-- auditability, split shifts, time off, outbox notifications and safe payments.

ALTER TYPE "PaymentStatus" ADD VALUE IF NOT EXISTS 'REFUND_PENDING';

CREATE TYPE "CancellationSource" AS ENUM ('CUSTOMER', 'STAFF', 'SYSTEM');
CREATE TYPE "NotificationStatus" AS ENUM ('PENDING', 'PROCESSING', 'SENT', 'FAILED');
CREATE TYPE "NotificationType" AS ENUM ('BOOKING_RECEIVED', 'BOOKING_CONFIRMED', 'BOOKING_CANCELLED', 'BOOKING_RESCHEDULED', 'PAYMENT_RECEIVED', 'REMINDER');
CREATE TYPE "NotificationChannel" AS ENUM ('CONSOLE', 'WHATSAPP', 'EMAIL');

CREATE TABLE "SalonSettings" (
  "id" TEXT NOT NULL DEFAULT 'primary',
  "name" TEXT NOT NULL DEFAULT 'Blackrococcov1',
  "address" TEXT NOT NULL DEFAULT '',
  "phone" TEXT,
  "whatsapp" TEXT,
  "timezone" TEXT NOT NULL DEFAULT 'America/Mexico_City',
  "currency" TEXT NOT NULL DEFAULT 'MXN',
  "locale" TEXT NOT NULL DEFAULT 'es-MX',
  "slotMinutes" INTEGER NOT NULL DEFAULT 30,
  "bookingHorizonDays" INTEGER NOT NULL DEFAULT 90,
  "minLeadMinutes" INTEGER NOT NULL DEFAULT 60,
  "cancellationCutoffHours" INTEGER NOT NULL DEFAULT 4,
  "paymentHoldMinutes" INTEGER NOT NULL DEFAULT 30,
  "manualPaymentInstructions" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SalonSettings_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SalonSettings_slotMinutes_check" CHECK ("slotMinutes" BETWEEN 5 AND 120),
  CONSTRAINT "SalonSettings_bookingHorizonDays_check" CHECK ("bookingHorizonDays" BETWEEN 1 AND 365),
  CONSTRAINT "SalonSettings_minLeadMinutes_check" CHECK ("minLeadMinutes" BETWEEN 0 AND 10080),
  CONSTRAINT "SalonSettings_cancellationCutoffHours_check" CHECK ("cancellationCutoffHours" BETWEEN 0 AND 720),
  CONSTRAINT "SalonSettings_paymentHoldMinutes_check" CHECK ("paymentHoldMinutes" BETWEEN 5 AND 10080)
);

ALTER TABLE "StaffUser"
  ADD COLUMN "technicianId" TEXT,
  ADD COLUMN "mustChangePassword" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "failedLoginCount" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "lockedUntil" TIMESTAMP(3),
  ADD COLUMN "lastLoginAt" TIMESTAMP(3),
  ADD COLUMN "passwordChangedAt" TIMESTAMP(3),
  ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

ALTER TABLE "Service"
  ADD COLUMN "sortOrder" INTEGER NOT NULL DEFAULT 0;

DROP INDEX IF EXISTS "WorkSchedule_technicianId_dayOfWeek_key";

ALTER TABLE "Customer"
  ADD COLUMN "phoneDisplay" TEXT,
  ADD COLUMN "phoneE164" TEXT,
  ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

UPDATE "Customer" SET "phoneDisplay" = "phone" WHERE "phoneDisplay" IS NULL;

ALTER TABLE "Appointment"
  ADD COLUMN "idempotencyKey" TEXT,
  ADD COLUMN "managementTokenHash" TEXT,
  ADD COLUMN "bookedServiceName" TEXT,
  ADD COLUMN "bookedServiceCategory" TEXT,
  ADD COLUMN "bookedPriceCents" INTEGER,
  ADD COLUMN "bookedDurationMinutes" INTEGER,
  ADD COLUMN "bookedDepositCents" INTEGER,
  ADD COLUMN "createdByStaffId" TEXT,
  ADD COLUMN "cancelledByStaffId" TEXT,
  ADD COLUMN "paymentExpiresAt" TIMESTAMP(3),
  ADD COLUMN "cancellationSource" "CancellationSource",
  ADD COLUMN "cancelledAt" TIMESTAMP(3),
  ADD COLUMN "calendarEventId" TEXT;

UPDATE "Appointment" AS appointment
SET
  "bookedServiceName" = service."name",
  "bookedServiceCategory" = service."category",
  "bookedPriceCents" = service."priceCents",
  "bookedDurationMinutes" = service."durationMinutes",
  "bookedDepositCents" = service."depositCents"
FROM "Service" AS service
WHERE service."id" = appointment."serviceId";

ALTER TABLE "Appointment"
  ALTER COLUMN "bookedServiceName" SET NOT NULL,
  ALTER COLUMN "bookedServiceCategory" SET NOT NULL,
  ALTER COLUMN "bookedPriceCents" SET NOT NULL,
  ALTER COLUMN "bookedDurationMinutes" SET NOT NULL,
  ALTER COLUMN "bookedDepositCents" SET NOT NULL;

ALTER TABLE "Payment"
  ADD COLUMN "providerPaymentId" TEXT,
  ADD COLUMN "checkoutUrl" TEXT,
  ADD COLUMN "providerStatus" TEXT,
  ADD COLUMN "refundExternalId" TEXT,
  ADD COLUMN "refundedAt" TIMESTAMP(3),
  ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

CREATE TABLE "TimeOff" (
  "id" TEXT NOT NULL,
  "technicianId" TEXT NOT NULL,
  "startAt" TIMESTAMP(3) NOT NULL,
  "endAt" TIMESTAMP(3) NOT NULL,
  "reason" TEXT,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TimeOff_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "TimeOff_range_check" CHECK ("startAt" < "endAt")
);

CREATE TABLE "AppointmentStatusHistory" (
  "id" TEXT NOT NULL,
  "appointmentId" TEXT NOT NULL,
  "fromStatus" "AppointmentStatus",
  "toStatus" "AppointmentStatus" NOT NULL,
  "actorStaffId" TEXT,
  "actorLabel" TEXT,
  "reason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AppointmentStatusHistory_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "BookingHold" (
  "id" TEXT NOT NULL,
  "tokenHash" TEXT NOT NULL,
  "serviceId" TEXT NOT NULL,
  "technicianId" TEXT NOT NULL,
  "startAt" TIMESTAMP(3) NOT NULL,
  "endAt" TIMESTAMP(3) NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "BookingHold_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "BookingHold_range_check" CHECK ("startAt" < "endAt")
);

CREATE TABLE "NotificationOutbox" (
  "id" TEXT NOT NULL,
  "appointmentId" TEXT,
  "dedupeKey" TEXT,
  "type" "NotificationType" NOT NULL,
  "channel" "NotificationChannel" NOT NULL,
  "recipient" TEXT NOT NULL,
  "subject" TEXT,
  "message" TEXT NOT NULL,
  "payload" JSONB,
  "status" "NotificationStatus" NOT NULL DEFAULT 'PENDING',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastError" TEXT,
  "sentAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "NotificationOutbox_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "RateLimitBucket" (
  "key" TEXT NOT NULL,
  "count" INTEGER NOT NULL DEFAULT 0,
  "windowStart" TIMESTAMP(3) NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "RateLimitBucket_pkey" PRIMARY KEY ("key")
);

CREATE TABLE "WebhookEvent" (
  "id" TEXT NOT NULL,
  "provider" TEXT NOT NULL,
  "dedupeKey" TEXT NOT NULL,
  "payloadHash" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'RECEIVED',
  "lastError" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "processedAt" TIMESTAMP(3),
  CONSTRAINT "WebhookEvent_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "AuditLog" (
  "id" TEXT NOT NULL,
  "staffUserId" TEXT,
  "action" TEXT NOT NULL,
  "entityType" TEXT NOT NULL,
  "entityId" TEXT,
  "details" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "StaffUser_technicianId_key" ON "StaffUser"("technicianId");
CREATE UNIQUE INDEX "Customer_phoneE164_key" ON "Customer"("phoneE164");
CREATE UNIQUE INDEX "Appointment_idempotencyKey_key" ON "Appointment"("idempotencyKey");
CREATE UNIQUE INDEX "Appointment_managementTokenHash_key" ON "Appointment"("managementTokenHash");
CREATE UNIQUE INDEX "Payment_externalId_key" ON "Payment"("externalId");
CREATE UNIQUE INDEX "Payment_providerPaymentId_key" ON "Payment"("providerPaymentId");
CREATE UNIQUE INDEX "BookingHold_tokenHash_key" ON "BookingHold"("tokenHash");
CREATE UNIQUE INDEX "NotificationOutbox_dedupeKey_key" ON "NotificationOutbox"("dedupeKey");
CREATE UNIQUE INDEX "WebhookEvent_dedupeKey_key" ON "WebhookEvent"("dedupeKey");

CREATE INDEX "Service_active_category_sortOrder_idx" ON "Service"("active", "category", "sortOrder");
CREATE INDEX "Technician_active_name_idx" ON "Technician"("active", "name");
CREATE INDEX "WorkSchedule_technicianId_dayOfWeek_startMinutes_idx" ON "WorkSchedule"("technicianId", "dayOfWeek", "startMinutes");
CREATE INDEX "TimeOff_technicianId_startAt_endAt_idx" ON "TimeOff"("technicianId", "startAt", "endAt");
CREATE INDEX "Customer_name_idx" ON "Customer"("name");
CREATE INDEX "Appointment_customerId_startAt_idx" ON "Appointment"("customerId", "startAt");
CREATE INDEX "Appointment_status_paymentExpiresAt_idx" ON "Appointment"("status", "paymentExpiresAt");
CREATE INDEX "AppointmentStatusHistory_appointmentId_createdAt_idx" ON "AppointmentStatusHistory"("appointmentId", "createdAt");
CREATE INDEX "Payment_appointmentId_createdAt_idx" ON "Payment"("appointmentId", "createdAt");
CREATE INDEX "BookingHold_technicianId_startAt_endAt_idx" ON "BookingHold"("technicianId", "startAt", "endAt");
CREATE INDEX "BookingHold_expiresAt_idx" ON "BookingHold"("expiresAt");
CREATE INDEX "NotificationOutbox_status_nextAttemptAt_idx" ON "NotificationOutbox"("status", "nextAttemptAt");
CREATE INDEX "NotificationOutbox_appointmentId_idx" ON "NotificationOutbox"("appointmentId");
CREATE INDEX "WebhookEvent_provider_createdAt_idx" ON "WebhookEvent"("provider", "createdAt");
CREATE INDEX "AuditLog_entityType_entityId_createdAt_idx" ON "AuditLog"("entityType", "entityId", "createdAt");
CREATE INDEX "AuditLog_staffUserId_createdAt_idx" ON "AuditLog"("staffUserId", "createdAt");

ALTER TABLE "StaffUser"
  ADD CONSTRAINT "StaffUser_technicianId_fkey" FOREIGN KEY ("technicianId") REFERENCES "Technician"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "TimeOff"
  ADD CONSTRAINT "TimeOff_technicianId_fkey" FOREIGN KEY ("technicianId") REFERENCES "Technician"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Appointment"
  ADD CONSTRAINT "Appointment_createdByStaffId_fkey" FOREIGN KEY ("createdByStaffId") REFERENCES "StaffUser"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "Appointment_cancelledByStaffId_fkey" FOREIGN KEY ("cancelledByStaffId") REFERENCES "StaffUser"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "AppointmentStatusHistory"
  ADD CONSTRAINT "AppointmentStatusHistory_appointmentId_fkey" FOREIGN KEY ("appointmentId") REFERENCES "Appointment"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "AppointmentStatusHistory_actorStaffId_fkey" FOREIGN KEY ("actorStaffId") REFERENCES "StaffUser"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "BookingHold"
  ADD CONSTRAINT "BookingHold_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "Service"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "BookingHold_technicianId_fkey" FOREIGN KEY ("technicianId") REFERENCES "Technician"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "NotificationOutbox"
  ADD CONSTRAINT "NotificationOutbox_appointmentId_fkey" FOREIGN KEY ("appointmentId") REFERENCES "Appointment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AuditLog"
  ADD CONSTRAINT "AuditLog_staffUserId_fkey" FOREIGN KEY ("staffUserId") REFERENCES "StaffUser"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Service"
  ADD CONSTRAINT "Service_price_check" CHECK ("priceCents" >= 0),
  ADD CONSTRAINT "Service_duration_check" CHECK ("durationMinutes" BETWEEN 5 AND 720),
  ADD CONSTRAINT "Service_deposit_check" CHECK ("depositCents" >= 0 AND "depositCents" <= "priceCents");
ALTER TABLE "WorkSchedule"
  ADD CONSTRAINT "WorkSchedule_day_check" CHECK ("dayOfWeek" BETWEEN 0 AND 6),
  ADD CONSTRAINT "WorkSchedule_range_check" CHECK ("startMinutes" >= 0 AND "endMinutes" <= 1440 AND "startMinutes" < "endMinutes");
ALTER TABLE "Appointment"
  ADD CONSTRAINT "Appointment_range_check" CHECK ("startAt" < "endAt"),
  ADD CONSTRAINT "Appointment_booked_price_check" CHECK ("bookedPriceCents" >= 0),
  ADD CONSTRAINT "Appointment_booked_duration_check" CHECK ("bookedDurationMinutes" BETWEEN 5 AND 720),
  ADD CONSTRAINT "Appointment_booked_deposit_check" CHECK ("bookedDepositCents" >= 0 AND "bookedDepositCents" <= "bookedPriceCents");
ALTER TABLE "Payment"
  ADD CONSTRAINT "Payment_amount_check" CHECK ("amountCents" >= 0);

-- PostgreSQL itself is the final authority against double booking. The application
-- also takes a technician/day advisory lock so temporary holds and appointments
-- are checked in one serialized workflow.
CREATE EXTENSION IF NOT EXISTS btree_gist;
ALTER TABLE "Appointment"
  ADD CONSTRAINT "Appointment_no_technician_overlap"
  EXCLUDE USING gist (
    "technicianId" WITH =,
    tsrange("startAt", "endAt", '[)') WITH &&
  )
  WHERE ("status" NOT IN ('CANCELLED', 'NO_SHOW'));
