-- Supabase publishes every table in the "public" schema through its Data API, readable
-- with the project's anon key unless row level security says otherwise. This app never
-- uses that API: it connects as the database owner through Prisma. So on Supabase we
-- take the API roles' access away and switch row level security on (with no policies,
-- which means "no rows" for anyone who is not the owner).
--
-- The table owner (the role Prisma connects with) is not affected by row level security.
-- On any other PostgreSQL (Railway, local, CI) the API roles do not exist and this does nothing.
DO $$
DECLARE
  api_roles text;
  table_name text;
  fn text;
BEGIN
  SELECT string_agg(quote_ident(rolname), ', ')
    INTO api_roles
    FROM pg_roles
   WHERE rolname IN ('anon', 'authenticated');

  IF api_roles IS NULL THEN
    RETURN;
  END IF;

  EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA public FROM %s', api_roles);
  EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM %s', api_roles);
  -- Only functions this role owns (extension functions belong to the platform and would only produce warnings).
  FOR fn IN
    SELECT p.oid::regprocedure::text
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND pg_get_userbyid(p.proowner) = current_user
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM %s', fn, api_roles);
  END LOOP;
  -- Tables created later by the same role (future migrations) start without API access too.
  EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM %s', api_roles);
  EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM %s', api_roles);
  EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM %s', api_roles);

  FOR table_name IN
    SELECT c.relname
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public'
       AND c.relkind IN ('r', 'p')
       AND pg_get_userbyid(c.relowner) = current_user
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
  END LOOP;
END
$$;
