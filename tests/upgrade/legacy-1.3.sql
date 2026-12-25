-- Data as a 1.3.x database holds it (before migration 202612140001_notification_operations).
-- Loaded after the 1.3.x migrations and the seed, then the new migrations are applied on top.
INSERT INTO "Customer" (id, name, phone, "phoneE164", "createdAt", "updatedAt")
VALUES ('legacy-c1', 'Clienta Antigua', '+523310000001', '+523310000001', now(), now());

INSERT INTO "Appointment" (id, reference, "customerId", "serviceId", "technicianId", "startAt", "endAt", status, "paymentStatus",
  "paymentExpiresAt", "updatedAt", "bookedServiceName", "bookedServiceCategory", "bookedPriceCents", "bookedDurationMinutes", "bookedDepositCents")
SELECT v.id, v.ref, 'legacy-c1', s.id, (SELECT id FROM "Technician" ORDER BY id LIMIT 1),
  (now() AT TIME ZONE 'UTC') + v.offset_days * interval '1 day', (now() AT TIME ZONE 'UTC') + v.offset_days * interval '1 day' + interval '1 hour',
  v.status::"AppointmentStatus", v.pay::"PaymentStatus", v.expires, now(), s.name, s.category, s."priceCents", s."durationMinutes", v.deposit
FROM (VALUES
  ('legacy-a1', 'BR-LEGACY-0001', 10, 'PENDING',   'PENDING', (now() AT TIME ZONE 'UTC') + interval '2 hours', 15000),
  ('legacy-a2', 'BR-LEGACY-0002', 11, 'CONFIRMED', 'PAID',    NULL::timestamp, 15000),
  ('legacy-a3', 'BR-LEGACY-0003', 12, 'PENDING',   'PENDING', NULL::timestamp, 15000)
) AS v(id, ref, offset_days, status, pay, expires, deposit)
CROSS JOIN LATERAL (SELECT * FROM "Service" WHERE active ORDER BY "sortOrder", name LIMIT 1) s;

INSERT INTO "Payment" (id, "appointmentId", provider, "externalId", "amountCents", method, status, "updatedAt") VALUES
  ('legacy-p1', 'legacy-a1', 'manual', 'manual-legacy-a1', 15000, 'TRANSFER', 'PENDING', now()),
  ('legacy-p2', 'legacy-a2', 'mercadopago', 'pref-legacy-a2', 15000, 'ONLINE', 'PAID', now()),
  ('legacy-p3', 'legacy-a3', 'manual', 'manual-legacy-a3', 15000, 'TRANSFER', 'PENDING', now());

INSERT INTO "NotificationOutbox" (id, "appointmentId", "dedupeKey", type, channel, recipient, message, status, attempts, "nextAttemptAt", "lastError", "updatedAt") VALUES
  ('legacy-n1', 'legacy-a1', 'legacy:due', 'BOOKING_RECEIVED', 'CONSOLE', '+523310000001', 'Recibimos tu reserva.', 'PENDING', 0, (now() AT TIME ZONE 'UTC') - interval '1 minute', NULL, now()),
  ('legacy-n2', 'legacy-a1', 'legacy:failed', 'REMINDER', 'CONSOLE', '+523310000001', 'Recordatorio.', 'FAILED', 3, (now() AT TIME ZONE 'UTC') - interval '1 minute', 'fetch failed: connect ECONNREFUSED graph.facebook.com', now()),
  ('legacy-n3', 'legacy-a2', 'legacy:sent', 'BOOKING_CONFIRMED', 'CONSOLE', '+523310000001', 'Cita confirmada.', 'SENT', 1, (now() AT TIME ZONE 'UTC') - interval '1 day', NULL, now());
