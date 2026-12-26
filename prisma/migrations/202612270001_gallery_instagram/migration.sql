-- 1.6.0: a gallery of the studio's work and the Instagram handle in Configuración.

ALTER TABLE "SalonSettings" ADD COLUMN "instagram" TEXT;
ALTER TABLE "SalonSettings" ADD CONSTRAINT "SalonSettings_instagram_check"
  CHECK ("instagram" IS NULL OR "instagram" ~ '^[A-Za-z0-9._]{1,30}$');

CREATE TABLE "GalleryPhoto" (
  "id" TEXT NOT NULL,
  "path" TEXT NOT NULL,
  "width" INTEGER NOT NULL,
  "height" INTEGER NOT NULL,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "GalleryPhoto_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "GalleryPhoto_size_check" CHECK ("width" BETWEEN 1 AND 10000 AND "height" BETWEEN 1 AND 10000)
);
CREATE UNIQUE INDEX "GalleryPhoto_path_key" ON "GalleryPhoto"("path");
CREATE INDEX "GalleryPhoto_sortOrder_idx" ON "GalleryPhoto"("sortOrder");

-- On Supabase, keep the new table out of the public API like the rest.
DO $$
BEGIN
  IF pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid = 'public."GalleryPhoto"'::regclass)) = current_user THEN
    ALTER TABLE public."GalleryPhoto" ENABLE ROW LEVEL SECURITY;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON public."GalleryPhoto" FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON public."GalleryPhoto" FROM authenticated';
  END IF;
END $$;
