-- 1.11: each category says where on the body its services are done.
-- Before, any two categories were done at the same time by two specialists, so a category such
-- as "Additional" (Retiro) next to "Manos" put a removal and a gelish on the same hands at once.
-- Now only Manos and Pies (and "Otra zona": cabello, pestañas…) run side by side; services of the
-- same area follow one another. Existing categories are read from their names: pies/pedicura → FEET,
-- hair, lashes, brows, face, make-up, waxing → OTHER, everything else → HANDS (the safe choice:
-- it never puts two people on the same hands).
CREATE TYPE "BodyArea" AS ENUM ('HANDS', 'FEET', 'OTHER');

ALTER TABLE "ServiceCategory" ADD COLUMN "area" "BodyArea" NOT NULL DEFAULT 'HANDS';

UPDATE "ServiceCategory"
SET "area" = CASE
  WHEN lower("name") ~ '(pie|pedi|feet|foot)' THEN 'FEET'::"BodyArea"
  WHEN lower("name") ~ '(cabell|pelo|hair|pestañ|pestan|ceja|facial|maquill|depila|corte|barba)' THEN 'OTHER'::"BodyArea"
  ELSE 'HANDS'::"BodyArea"
END;
