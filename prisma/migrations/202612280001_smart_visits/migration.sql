-- 1.7.0: one deposit rule for the whole salon, service bundles, and services
-- that can sit directly in a main category (subcategories become optional).

ALTER TABLE "SalonSettings"
  ADD COLUMN "depositMode" TEXT NOT NULL DEFAULT 'NONE',
  ADD COLUMN "depositPercent" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "depositFixedCents" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "SalonSettings"
  ADD CONSTRAINT "SalonSettings_depositMode_check" CHECK ("depositMode" IN ('NONE', 'PERCENT', 'FIXED')),
  ADD CONSTRAINT "SalonSettings_depositPercent_check" CHECK ("depositPercent" BETWEEN 0 AND 100),
  ADD CONSTRAINT "SalonSettings_depositFixedCents_check" CHECK ("depositFixedCents" BETWEEN 0 AND 10000000);

-- Keep deposits close to what the menu asked for until now: the average share of
-- the price asked by services that had a deposit, rounded to 5 %.
UPDATE "SalonSettings" s SET
  "depositMode" = 'PERCENT',
  "depositPercent" = LEAST(100, GREATEST(5, (ROUND(d.share * 20) * 5)::int))
FROM (
  SELECT AVG("depositCents"::numeric / NULLIF("priceCents", 0)) AS share
  FROM "Service" WHERE active AND "depositCents" > 0 AND "priceCents" > 0
) d
WHERE d.share IS NOT NULL;

CREATE TABLE "ServiceBundle" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT,
  "priceCents" INTEGER NOT NULL,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ServiceBundle_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ServiceBundle_name_check" CHECK (length(btrim("name")) BETWEEN 2 AND 100),
  CONSTRAINT "ServiceBundle_price_check" CHECK ("priceCents" BETWEEN 0 AND 10000000)
);
CREATE INDEX "ServiceBundle_active_sortOrder_idx" ON "ServiceBundle"("active", "sortOrder");

CREATE TABLE "ServiceBundleItem" (
  "bundleId" TEXT NOT NULL,
  "serviceId" TEXT NOT NULL,
  "position" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "ServiceBundleItem_pkey" PRIMARY KEY ("bundleId", "serviceId"),
  CONSTRAINT "ServiceBundleItem_bundleId_fkey" FOREIGN KEY ("bundleId") REFERENCES "ServiceBundle"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ServiceBundleItem_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "Service"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "ServiceBundleItem_serviceId_idx" ON "ServiceBundleItem"("serviceId");

ALTER TABLE "BookingHoldItem" ADD COLUMN "bundleId" TEXT;
ALTER TABLE "BookingHoldItem"
  ADD CONSTRAINT "BookingHoldItem_bundleId_fkey" FOREIGN KEY ("bundleId") REFERENCES "ServiceBundle"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "AppointmentItem" ADD COLUMN "bookedBundleName" TEXT;

-- Same protection as the other tables: closed to Supabase's public API roles.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ServiceBundle', 'ServiceBundleItem'] LOOP
    IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = t AND tableowner = current_user) THEN
      EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
      EXECUTE format('REVOKE ALL ON TABLE %I FROM anon', t);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
      EXECUTE format('REVOKE ALL ON TABLE %I FROM authenticated', t);
    END IF;
  END LOOP;
END $$;
