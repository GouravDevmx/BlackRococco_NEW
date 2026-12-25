-- The original rule used doubled backslashes ('\\d'), which PostgreSQL reads as a
-- literal backslash, so every real date was rejected and no client could join the
-- waitlist. Character classes avoid escaping entirely.
ALTER TABLE "WaitlistEntry" DROP CONSTRAINT IF EXISTS "WaitlistEntry_date_check";
ALTER TABLE "WaitlistEntry"
  ADD CONSTRAINT "WaitlistEntry_date_check" CHECK (
    "dateFrom" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    AND "dateTo" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    AND "dateFrom" <= "dateTo"
  );
