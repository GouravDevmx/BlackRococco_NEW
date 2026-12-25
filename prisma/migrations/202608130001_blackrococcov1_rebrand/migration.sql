-- Apply the Blackrococcov1 identity to existing and new installations.
ALTER TABLE "SalonSettings"
  ALTER COLUMN "name" SET DEFAULT 'Blackrococcov1';

UPDATE "SalonSettings"
SET "name" = 'Blackrococcov1',
    "updatedAt" = CURRENT_TIMESTAMP
WHERE "id" = 'primary';
