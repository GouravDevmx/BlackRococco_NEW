\set ON_ERROR_STOP on
\echo 'Blackrococcov1 upgrade preflight'
\echo 'The violation counts below must all be zero before applying the production-hardening migration.'

SELECT
  current_database() AS database_name,
  current_user AS database_user,
  has_database_privilege(current_user, current_database(), 'CREATE') AS can_create_database_objects;

SELECT
  name,
  installed_version,
  default_version
FROM pg_available_extensions
WHERE name = 'btree_gist';

SELECT 'invalid_services' AS check_name, count(*) AS violations
FROM "Service"
WHERE "priceCents" < 0
   OR "durationMinutes" NOT BETWEEN 5 AND 720
   OR "depositCents" < 0
   OR "depositCents" > "priceCents"
UNION ALL
SELECT 'invalid_work_schedules', count(*)
FROM "WorkSchedule"
WHERE "dayOfWeek" NOT BETWEEN 0 AND 6
   OR "startMinutes" < 0
   OR "endMinutes" > 1440
   OR "startMinutes" >= "endMinutes"
UNION ALL
SELECT 'invalid_appointment_ranges', count(*)
FROM "Appointment"
WHERE "startAt" >= "endAt"
UNION ALL
SELECT 'invalid_payment_amounts', count(*)
FROM "Payment"
WHERE "amountCents" < 0
UNION ALL
SELECT 'duplicate_payment_external_ids', count(*)
FROM (
  SELECT "externalId"
  FROM "Payment"
  WHERE "externalId" IS NOT NULL
  GROUP BY "externalId"
  HAVING count(*) > 1
) AS duplicates;

\echo 'The overlap query below must return no rows.'
SELECT
  left_appointment."id" AS first_appointment_id,
  left_appointment."reference" AS first_reference,
  right_appointment."id" AS second_appointment_id,
  right_appointment."reference" AS second_reference,
  left_appointment."technicianId" AS technician_id,
  left_appointment."startAt" AS first_start,
  left_appointment."endAt" AS first_end,
  right_appointment."startAt" AS second_start,
  right_appointment."endAt" AS second_end
FROM "Appointment" AS left_appointment
JOIN "Appointment" AS right_appointment
  ON left_appointment."id" < right_appointment."id"
 AND left_appointment."technicianId" = right_appointment."technicianId"
 AND left_appointment."status" NOT IN ('CANCELLED', 'NO_SHOW')
 AND right_appointment."status" NOT IN ('CANCELLED', 'NO_SHOW')
 AND tsrange(left_appointment."startAt", left_appointment."endAt", '[)')
     && tsrange(right_appointment."startAt", right_appointment."endAt", '[)')
ORDER BY left_appointment."technicianId", left_appointment."startAt";
