-- 5,000 registered clients, ~3 years of visits (~43,000 appointments), 2 coupons each.
INSERT INTO "Customer" (id, name, phone, "phoneE164", "phoneDisplay", email, "createdAt", "updatedAt", "birthMonth", "birthDay", "registeredAt", "phoneVerifiedAt")
SELECT 'vol-c-' || g, 'Clienta ' || g, '+52339' || lpad(g::text, 7, '0'), '+52339' || lpad(g::text, 7, '0'), '33 9' || lpad(g::text, 7, '0'),
       'vol' || g || '@example.test', now() - interval '3 years', now(), 1 + g % 12, 1 + g % 28, now() - interval '2 years', now() - interval '2 years'
FROM generate_series(1, 5000) g;

WITH techs AS (SELECT id, row_number() OVER (ORDER BY id) - 1 AS n FROM "Technician" WHERE active),
slots AS (
  SELECT t.id AS tech, d, h, t.n
  FROM techs t, generate_series(date_trunc('day', now()) - interval '1000 days', date_trunc('day', now()) + interval '60 days', interval '1 day') d,
       generate_series(16, 23) h
  WHERE extract(dow FROM d) <> 0
),
numbered AS (SELECT *, row_number() OVER () AS k FROM slots)
INSERT INTO "Appointment" (id, reference, "customerId", "serviceId", "technicianId", "startAt", "endAt", status, "paymentStatus", "updatedAt",
  "bookedServiceName", "bookedServiceCategory", "bookedPriceCents", "bookedDurationMinutes", "bookedDepositCents")
SELECT 'vol-a-' || k, 'VOL' || lpad(k::text, 7, '0'), 'vol-c-' || (1 + k % 5000), 'seed-manicure-gel', tech,
  d + make_interval(hours => h), d + make_interval(hours => h, mins => 60),
  (CASE WHEN d > now() THEN 'CONFIRMED' WHEN k % 17 = 0 THEN 'CANCELLED' ELSE 'COMPLETED' END)::"AppointmentStatus",
  'PAID'::"PaymentStatus", now(), 'Manicure gel', 'Manicure', 45000, 60, 15000
FROM numbered;

INSERT INTO "AppointmentItem" (id, "appointmentId", "serviceId", "technicianId", position, "startAt", "endAt", "bookedServiceName", "bookedServiceCategory", "bookedPriceCents", "bookedDurationMinutes", "bookedDepositCents", "blocksSchedule")
SELECT 'vol-i-' || substr(id, 7), id, "serviceId", "technicianId", 0, "startAt", "endAt", "bookedServiceName", "bookedServiceCategory", "bookedPriceCents", "bookedDurationMinutes", "bookedDepositCents", status <> 'CANCELLED'
FROM "Appointment" WHERE id LIKE 'vol-a-%';

INSERT INTO "Coupon" (id, name, kind, value, active, "createdAt", "updatedAt") VALUES ('vol-coupon', 'Regalo de volumen', 'FIXED', 5000, true, now(), now());
INSERT INTO "CustomerCoupon" (id, "customerId", "couponId", source, "issueKey", "issuedAt")
SELECT 'vol-cc-' || g || '-' || n, 'vol-c-' || g, 'vol-coupon', 'STAFF', 'vol:' || n, now() - interval '30 days' FROM generate_series(1, 5000) g, generate_series(1, 2) n;
ANALYZE;
