-- Restore the customer-facing brand name. The previous release wrote the
-- internal codename into the salon settings row; owners who already renamed
-- the salon from the admin are left untouched.
ALTER TABLE "SalonSettings"
  ALTER COLUMN "name" SET DEFAULT 'Black Rococó';

UPDATE "SalonSettings"
SET "name" = 'Black Rococó',
    "updatedAt" = CURRENT_TIMESTAMP
WHERE "id" = 'primary'
  AND "name" IN ('Blackrococcov1', 'Luna Nails Guadalajara', 'Luna Nails');
