-- 1.8: categories and subcategories become two separate lists.
-- A service picks one category (required) and one subcategory (optional).
-- Old nested subcategories become rows of the new list; their services move to the parent
-- category and keep the subcategory. Subcategories with the same name (and the same
-- visibility) under different categories become one. "parentId" stays, always null,
-- so a rollback to 1.7 still works.

CREATE TABLE "ServiceSubcategory" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ServiceSubcategory_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ServiceSubcategory_sortOrder_idx" ON "ServiceSubcategory"("sortOrder");

ALTER TABLE "Service" ADD COLUMN "subcategoryId" TEXT;
ALTER TABLE "Service" ADD COLUMN "archivedAt" TIMESTAMP(3);
CREATE INDEX "Service_subcategoryId_idx" ON "Service"("subcategoryId");
ALTER TABLE "Service"
  ADD CONSTRAINT "Service_subcategoryId_fkey" FOREIGN KEY ("subcategoryId") REFERENCES "ServiceSubcategory"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- One row per old nested subcategory: which new subcategory it becomes, and its parent.
CREATE TEMP TABLE "_flat_sub_map" AS
WITH nested AS (
  SELECT c."id", c."parentId", c."name", c."active", c."sortOrder", p."sortOrder" AS "parentSort",
         lower(btrim(regexp_replace(c."name", '\s+', ' ', 'g'))) AS "key"
  FROM "ServiceCategory" c
  JOIN "ServiceCategory" p ON p."id" = c."parentId"
), grouped AS (
  SELECT *,
         first_value("id") OVER (PARTITION BY "key", "active" ORDER BY "parentSort", "sortOrder", "name", "id") AS "newId",
         min("parentSort"::bigint * 100000 + "sortOrder") OVER (PARTITION BY "key", "active") AS "firstAt"
  FROM nested
)
SELECT "id" AS "oldId", "parentId", "newId",
       dense_rank() OVER (ORDER BY "firstAt", "key", "active" DESC) AS "position"
FROM grouped;

INSERT INTO "ServiceSubcategory" ("id", "name", "sortOrder", "active", "createdAt", "updatedAt")
SELECT c."id", btrim(c."name"), m."position" * 10, c."active", c."createdAt", CURRENT_TIMESTAMP
FROM "_flat_sub_map" m
JOIN "ServiceCategory" c ON c."id" = m."oldId"
WHERE m."oldId" = m."newId";

UPDATE "Service" s
SET "categoryId" = m."parentId", "subcategoryId" = m."newId"
FROM "_flat_sub_map" m
WHERE s."categoryId" = m."oldId";

DELETE FROM "ServiceCategory" WHERE "parentId" IS NOT NULL;
DROP TABLE "_flat_sub_map";

-- Same protection as the other tables: closed to Supabase's public API roles.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'ServiceSubcategory' AND tableowner = current_user) THEN
    ALTER TABLE "ServiceSubcategory" ENABLE ROW LEVEL SECURITY;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE "ServiceSubcategory" FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE "ServiceSubcategory" FROM authenticated;
  END IF;
END $$;
