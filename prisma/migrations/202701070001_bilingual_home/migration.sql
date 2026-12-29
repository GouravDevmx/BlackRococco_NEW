-- 1.20: the site in Spanish and English, and a home page the salon edits section by section.

-- Everything on the home page beyond the main texts (English versions, highlights, steps,
-- reasons, groups, which sections show). Read with defaults, so an empty value is the standard page.
ALTER TABLE "SalonSettings" ADD COLUMN "homeContent" JSONB;

-- The language the client booked in: her messages are written in it.
ALTER TABLE "Appointment" ADD COLUMN "language" TEXT NOT NULL DEFAULT 'es';
ALTER TABLE "Appointment" ADD CONSTRAINT "Appointment_language_check" CHECK ("language" IN ('es', 'en'));
ALTER TABLE "WaitlistEntry" ADD COLUMN "language" TEXT NOT NULL DEFAULT 'es';
ALTER TABLE "WaitlistEntry" ADD CONSTRAINT "WaitlistEntry_language_check" CHECK ("language" IN ('es', 'en'));

-- English names and descriptions for the menu (categories, services, packages, extras).
-- Keyed by the item's id; an item without a row shows its Spanish name on English pages.
CREATE TABLE "MenuTranslation" (
  "entityId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "MenuTranslation_pkey" PRIMARY KEY ("entityId"),
  CONSTRAINT "MenuTranslation_kind_check" CHECK ("kind" IN ('category', 'subcategory', 'service', 'bundle', 'extra')),
  CONSTRAINT "MenuTranslation_name_check" CHECK (char_length("name") BETWEEN 1 AND 120),
  CONSTRAINT "MenuTranslation_description_check" CHECK ("description" IS NULL OR char_length("description") <= 600)
);

-- Same protection as the other tables: closed to Supabase's public API roles.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['MenuTranslation', 'Review'] LOOP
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
