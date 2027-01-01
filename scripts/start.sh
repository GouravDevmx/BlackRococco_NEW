#!/bin/sh
# Container entrypoint: check settings, apply database migrations, start the
# background job scheduler, then start Next.js. Messages here show in Railway's
# Deploy Logs; they never print secret values.
set -e

fail() {
  echo "" >&2
  echo "start.sh: CANNOT START - $1" >&2
  [ -n "$2" ] && echo "start.sh: what to do: $2" >&2
  echo "" >&2
  exit 1
}

# 1. Required settings ---------------------------------------------------------
missing=""
[ -n "$DATABASE_URL" ] || missing="$missing DATABASE_URL"
for name in SESSION_SECRET RATE_LIMIT_SALT CRON_SECRET ADMIN_BOOTSTRAP_TOKEN; do
  eval "value=\${$name:-}"
  if [ -z "$value" ]; then
    missing="$missing $name"
  elif [ "${#value}" -lt 32 ]; then
    fail "$name is shorter than 32 characters." "Replace it with a long random value (see DEPLOY.md, step 4)."
  fi
done
[ -z "$missing" ] || fail "missing variables:$missing" "Add them in Railway > your service > Variables (see DEPLOY.md, step 4)."

case "$DATABASE_URL" in
  *"[YOUR-PASSWORD]"*|*"[YOUR_PASSWORD]"*|*"<password>"*)
    fail "DATABASE_URL still contains the [YOUR-PASSWORD] placeholder." "Put your Supabase database password in its place (DEPLOY.md, step 3)." ;;
  postgres://*|postgresql://*) ;;
  *) fail "DATABASE_URL does not start with postgresql://" "Copy the Session pooler connection string from Supabase > Connect (DEPLOY.md, step 3)." ;;
esac
case "$DATABASE_URL" in
  *pooler.supabase.com:6543*)
    fail "DATABASE_URL uses Supabase's transaction pooler (port 6543)." "Use the Session pooler string instead: the same address with port 5432 (DEPLOY.md, step 3)." ;;
  *db.*.supabase.co*)
    echo "start.sh: note - DATABASE_URL is Supabase's direct connection, which needs IPv6 or the IPv4 add-on. If migrations cannot connect, use the Session pooler string (port 5432)." ;;
esac

if [ -n "$APP_URL" ]; then
  echo "start.sh: public address from APP_URL"
elif [ -n "$NEXT_PUBLIC_APP_URL" ]; then
  echo "start.sh: public address from NEXT_PUBLIC_APP_URL"
elif [ -n "$RAILWAY_PUBLIC_DOMAIN" ]; then
  echo "start.sh: public address https://$RAILWAY_PUBLIC_DOMAIN (Railway domain)"
else
  echo "start.sh: note - no public address yet. Generate a domain in Railway > Settings > Networking, or set APP_URL. Payment and waitlist links need it."
fi

# The test site must never touch the live database, so this comes before any change to it.
if [ "$APP_STAGE" = "test" ]; then
  case "$DATABASE_URL" in
    *supabase*) fail "this is the test site, but DATABASE_URL points to Supabase, where the live data is." "Point DATABASE_URL to the test database." ;;
  esac
fi

# 2. Database migrations ---------------------------------------------------------
if [ "${MIGRATE_ON_START:-true}" = "true" ]; then
  attempt=1
  until node ./.migrator/node_modules/prisma/build/index.js migrate deploy --schema ./prisma/schema.prisma; do
    if [ "$attempt" -ge 5 ]; then
      fail "could not apply database migrations after 5 attempts." "Check DATABASE_URL (password, Session pooler, port 5432) and that the Supabase project is not paused."
    fi
    echo "start.sh: migrations failed (attempt $attempt of 5); retrying in $((attempt * 5)) seconds"
    sleep $((attempt * 5))
    attempt=$((attempt + 1))
  done
fi

# 2b. Test site only: each new version starts from fresh data (staff logins stay); restarts of the same version keep it.
if [ "$APP_STAGE" = "test" ]; then
  release=$(cat ./test-version.txt 2>/dev/null || echo unknown)
  { echo "BEGIN;"; cat ./test-reset-before.sql ./test-data.sql ./test-reset-after.sql; echo "COMMIT;"; } | sed "s/__VERSION__/$release/g" > /tmp/test-load.sql
  node ./.migrator/node_modules/prisma/build/index.js db execute --file /tmp/test-load.sql --schema ./prisma/schema.prisma \
    && echo "start.sh: test site ready, data of version $release" || echo "start.sh: test data could not be loaded; the site starts with what it had"
fi

# 3. Background jobs, then the web server ------------------------------------------
if [ "${RUN_SCHEDULER:-true}" != "false" ]; then
  node ./scheduler.mjs &
fi
exec node server.js
