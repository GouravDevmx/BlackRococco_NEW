-- Data as a 1.4.x database holds it (before migration 202612260001_simple_studio):
-- every feature that 1.5 removes has rows, so the upgrade has to clear or convert them.
INSERT INTO "SalonSettings" (id, name, address, timezone, currency, locale, "slotMinutes", "bookingHorizonDays", "minLeadMinutes",
  "cancellationCutoffHours", "paymentHoldMinutes", "waitlistOfferMinutes", "customerLoginCodeMinutes", "loyaltyEarnEveryCents",
  "loyaltyRedemptionCents", "loyaltyMinimumRedeemPoints", "allowNegativeInventory", "manualPaymentInstructions", "updatedAt")
VALUES ('primary', 'Black Rococó', 'Zapopan, Jalisco', 'America/Mexico_City', 'MXN', 'es-MX', 30, 60, 60, 24, 30, 30, 10, 10000, 100, 50, false,
  'Transferencia a la cuenta del estudio.', now());

INSERT INTO "StaffUser" (id, name, email, "passwordHash", role, "updatedAt")
VALUES ('legacy-owner', 'Dueña', 'legacy-owner@example.test', 'x', 'OWNER', now());

INSERT INTO "Technician" (id, name, bio, "updatedAt") VALUES ('legacy-t1', 'Mariana', 'Especialista en manicura rusa', now());
INSERT INTO "WorkSchedule" (id, "technicianId", "dayOfWeek", "startMinutes", "endMinutes")
SELECT 'legacy-ws-' || d, 'legacy-t1', d, 600, 1140 FROM generate_series(0, 6) AS d;

INSERT INTO "Service" (id, name, category, description, "imageUrl", "priceCents", "durationMinutes", "depositCents", "sortOrder", "updatedAt") VALUES
  ('legacy-s1', 'Manicura rusa', 'Manicura Rusa', 'Cutícula perfecta', 'https://res.cloudinary.com/demo/image/upload/a.jpg', 45000, 60, 15000, 10, now()),
  ('legacy-s2', 'Gel en manos', ' Manicura Rusa ', NULL, NULL, 38000, 60, 0, 20, now()),
  ('legacy-s3', 'Pedicure spa', 'Pedicura', NULL, NULL, 50000, 60, 0, 30, now());
INSERT INTO "TechnicianService" ("technicianId", "serviceId") VALUES ('legacy-t1', 'legacy-s1'), ('legacy-t1', 'legacy-s2'), ('legacy-t1', 'legacy-s3');

INSERT INTO "DrinkOption" (id, name, "updatedAt") VALUES ('legacy-drink', 'Café', now());
INSERT INTO "Customer" (id, name, phone, "phoneE164", "drinkOptionId", allergies, "registeredAt", "updatedAt")
VALUES ('legacy-c1', 'Clienta Antigua', '+523310000001', '+523310000001', 'legacy-drink', 'Látex', now(), now());
INSERT INTO "LoyaltyAccount" ("customerId", points) VALUES ('legacy-c1', 120);

-- a1: pending manual deposit; a2: paid online (a two-service visit done in parallel); a3: paid cash, no deadline.
INSERT INTO "Appointment" (id, reference, "customerId", "serviceId", "technicianId", "startAt", "endAt", status, "paymentStatus",
  "paymentExpiresAt", layout, "referenceImageUrl", "calendarEventId", "discountCents", "couponDiscountCents", "loyaltyPointsRedeemed",
  "bookedServiceName", "bookedServiceCategory", "bookedPriceCents", "bookedDurationMinutes", "bookedDepositCents", "updatedAt")
SELECT v.id, v.ref, 'legacy-c1', 'legacy-s1', 'legacy-t1',
  date_trunc('hour', now() AT TIME ZONE 'UTC') + v.offset_days * interval '1 day',
  date_trunc('hour', now() AT TIME ZONE 'UTC') + v.offset_days * interval '1 day' + interval '1 hour',
  v.status::"AppointmentStatus", v.pay::"PaymentStatus", v.expires, v.layout::"VisitLayout",
  'https://res.cloudinary.com/demo/ref.jpg', 'gcal-1', 1000, 1000, 10, 'Manicura rusa', 'Manicura Rusa', 45000, 60, 15000, now()
FROM (VALUES
  ('legacy-a1', 'BR-LEGACY-0001', 10, 'PENDING',   'PENDING', (now() AT TIME ZONE 'UTC') + interval '2 hours', 'SEQUENTIAL'),
  ('legacy-a2', 'BR-LEGACY-0002', 11, 'CONFIRMED', 'PAID',    NULL::timestamp, 'PARALLEL'),
  ('legacy-a3', 'BR-LEGACY-0003', 12, 'CONFIRMED', 'PAID',    NULL::timestamp, 'SEQUENTIAL')
) AS v(id, ref, offset_days, status, pay, expires, layout);

INSERT INTO "AppointmentItem" (id, "appointmentId", "serviceId", "technicianId", position, "startAt", "endAt", "bookedServiceName",
  "bookedServiceCategory", "bookedPriceCents", "bookedDurationMinutes", "bookedDepositCents", "planCreditUsed", "inventoryConsumedAt", "updatedAt")
SELECT 'legacy-i-' || a.id, a.id, 'legacy-s1', 'legacy-t1', 0, a."startAt", a."endAt", 'Manicura rusa', 'Manicura Rusa', 45000, 60, 15000, false, NULL, now()
FROM "Appointment" a WHERE a.id LIKE 'legacy-a%';

INSERT INTO "Payment" (id, "appointmentId", provider, "externalId", "checkoutUrl", "providerStatus", "amountCents", method, status, "updatedAt") VALUES
  ('legacy-p1', 'legacy-a1', 'manual', 'manual-legacy-a1', NULL, NULL, 15000, 'TRANSFER', 'PENDING', now()),
  ('legacy-p2', 'legacy-a2', 'mercadopago', 'pref-legacy-a2', 'https://sandbox.example.test/checkout', 'approved', 15000, 'ONLINE', 'PAID', now()),
  ('legacy-p3', 'legacy-a3', 'manual', 'manual-legacy-a3', NULL, NULL, 15000, 'CASH', 'PAID', now());

INSERT INTO "Coupon" (id, name, code, kind, value, "updatedAt") VALUES ('legacy-coupon', 'Bienvenida', 'HOLA10', 'PERCENT', 10, now());
INSERT INTO "CustomerCoupon" (id, "customerId", "couponId", source, "issueKey") VALUES ('legacy-cc', 'legacy-c1', 'legacy-coupon', 'WELCOME', 'welcome:legacy-c1');
INSERT INTO "WaitlistEntry" (id, "customerId", "managementTokenHash", status, layout, "dateFrom", "dateTo", "updatedAt")
VALUES ('legacy-w1', 'legacy-c1', repeat('a', 64), 'ACTIVE', 'SEQUENTIAL', '2026-12-30', '2027-01-05', now());
INSERT INTO "GalleryItem" (id, title, "imageUrl", "updatedAt") VALUES ('legacy-g1', 'Rococó', 'https://res.cloudinary.com/demo/g.jpg', now());
INSERT INTO "AuditLog" (id, "staffUserId", action, "entityType") VALUES ('legacy-log', 'legacy-owner', 'service.update', 'Service');

-- n1-n3 stay; n4 (email) and n5 (coupon message) belong to removed features.
INSERT INTO "NotificationOutbox" (id, "appointmentId", "dedupeKey", type, channel, recipient, subject, message, status, attempts, "nextAttemptAt", "lastError", "updatedAt") VALUES
  ('legacy-n1', 'legacy-a1', 'legacy:due', 'BOOKING_RECEIVED', 'CONSOLE', '+523310000001', NULL, 'Recibimos tu reserva.', 'PENDING', 0, (now() AT TIME ZONE 'UTC') - interval '1 minute', NULL, now()),
  ('legacy-n2', 'legacy-a1', 'legacy:failed', 'REMINDER', 'WHATSAPP', '+523310000001', NULL, 'Recordatorio.', 'FAILED', 3, (now() AT TIME ZONE 'UTC') - interval '1 minute', 'fetch failed: connect ECONNREFUSED graph.facebook.com', now()),
  ('legacy-n3', 'legacy-a2', 'legacy:sent', 'BOOKING_CONFIRMED', 'CONSOLE', '+523310000001', NULL, 'Cita confirmada.', 'SENT', 1, (now() AT TIME ZONE 'UTC') - interval '1 day', NULL, now()),
  ('legacy-n4', 'legacy-a1', 'legacy:email', 'BOOKING_RECEIVED', 'EMAIL', 'clienta@example.test', 'Tu reserva', 'Recibimos tu reserva.', 'PENDING', 0, now() AT TIME ZONE 'UTC', NULL, now()),
  ('legacy-n5', NULL, 'legacy:coupon', 'COUPON_AVAILABLE', 'CONSOLE', '+523310000001', NULL, 'Tienes un cupón.', 'PENDING', 0, now() AT TIME ZONE 'UTC', NULL, now());
