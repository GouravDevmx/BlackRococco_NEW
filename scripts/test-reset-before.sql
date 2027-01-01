-- TEST site only (start.sh runs it when APP_STAGE=test, never against Supabase). GS, 1 Jan 2027: every new
-- version starts from fresh data. Clears clients, appointments, menu, team and settings once per
-- version; staff logins stay, so nobody has to create the owner account again.
CREATE TABLE IF NOT EXISTS "TestSiteData" ("version" TEXT PRIMARY KEY, "loadedAt" TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TEMP TABLE "keep_staff" AS SELECT * FROM "StaffUser";
CREATE TEMP TABLE "fresh" AS SELECT NOT EXISTS (SELECT 1 FROM "TestSiteData" WHERE "version" = '__VERSION__') AS "needed";
DO $reset$
DECLARE names TEXT;
BEGIN
  IF NOT (SELECT "needed" FROM "fresh") THEN RETURN; END IF;
  SELECT string_agg(format('%I.%I', schemaname, tablename), ', ') INTO names FROM pg_tables
    WHERE schemaname = current_schema() AND tablename NOT IN ('_prisma_migrations', 'TestSiteData');
  EXECUTE 'TRUNCATE ' || names || ' CASCADE';
END
$reset$;
