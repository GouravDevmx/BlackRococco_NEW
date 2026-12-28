-- 1.19: Supabase's security check asks every function to fix its search_path, so a function can
-- never be pointed at look-alike tables in another schema. These three are trigger functions.
ALTER FUNCTION "set_blocked_until"() SET search_path = public, pg_temp;
ALTER FUNCTION "appointment_calendar_bump"() SET search_path = public, pg_temp;
ALTER FUNCTION "appointment_item_calendar_bump"() SET search_path = public, pg_temp;

-- 1.19: a short announcement at the top of the site, shown until its end date (in the salon's
-- time zone), and the Instagram follower count shown as social proof. Both edited in
-- Admin › Página de inicio; empty = nothing shown.
ALTER TABLE "SalonSettings"
  ADD COLUMN "announcementText" TEXT,
  ADD COLUMN "announcementLink" TEXT,
  ADD COLUMN "announcementUntil" TEXT,
  ADD COLUMN "instagramFollowers" INTEGER,
  ADD CONSTRAINT "SalonSettings_announcementUntil_check" CHECK ("announcementUntil" IS NULL OR "announcementUntil" ~ '^\d{4}-\d{2}-\d{2}$'),
  ADD CONSTRAINT "SalonSettings_instagramFollowers_check" CHECK ("instagramFollowers" IS NULL OR "instagramFollowers" >= 0);
