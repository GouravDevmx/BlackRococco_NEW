#!/usr/bin/env bash
# Upgrade check: a database created and filled by 1.3.x is upgraded to this release.
#
#   UPGRADE_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5432/blackrococcov1_upgrade scripts/upgrade-check.sh
#
# The database in the URL is DROPPED and recreated, so its name must contain "upgrade".
# Steps: 1.3.x migrations -> seed -> 1.3.x-style rows (tests/upgrade/legacy-1.3.sql)
#        -> this release's migrations -> drift check -> tests/upgrade (rendering + dispatch).
# UPGRADE_MIGRATOR=prisma (default, as in production) or psql (when Prisma engines are unavailable).
set -euo pipefail

URL="${UPGRADE_DATABASE_URL:?Set UPGRADE_DATABASE_URL to a disposable database}"
FIRST_NEW="${UPGRADE_FIRST_NEW_MIGRATION:-202612140001_notification_operations}"
MIGRATOR="${UPGRADE_MIGRATOR:-prisma}"
PSQL_URL="${URL%%\?*}"
DB="${PSQL_URL##*/}"
ADMIN_URL="${PSQL_URL%/*}/postgres"
case "$DB" in *upgrade*) ;; *) echo "Refusing to run: the database name must contain 'upgrade' (got '$DB')." >&2; exit 2 ;; esac

psql "$ADMIN_URL" -v ON_ERROR_STOP=1 -q -c "DROP DATABASE IF EXISTS \"$DB\"" -c "CREATE DATABASE \"$DB\""

old_dirs=(); new_dirs=()
for dir in prisma/migrations/*/; do
  name="$(basename "$dir")"
  if [[ "$name" < "$FIRST_NEW" ]]; then old_dirs+=("$name"); else new_dirs+=("$name"); fi
done
[ ${#new_dirs[@]} -gt 0 ] || { echo "No migration at or after $FIRST_NEW." >&2; exit 2; }
echo "1.3.x migrations: ${#old_dirs[@]}; new in this release: ${new_dirs[*]}"

migrate() { # $1 = directory holding schema.prisma and the migrations to deploy
  if [ "$MIGRATOR" = prisma ]; then
    # prisma.config.ts pins prisma/migrations, so the subset gets a config of its own.
    printf 'import { defineConfig } from "prisma/config";\nexport default defineConfig({ schema: "%s/schema.prisma", migrations: { path: "%s/migrations" } });\n' "$1" "$1" > "$1/prisma.config.ts"
    DATABASE_URL="$URL" npx prisma migrate deploy --config "$1/prisma.config.ts"
  else
    for dir in $(ls -d "$1"/migrations/*/ | sort); do psql "$PSQL_URL" -v ON_ERROR_STOP=1 -q -f "$dir/migration.sql"; done
  fi
}

# Inside the project so the temporary prisma.config.ts can resolve "prisma/config".
work="$PWD/.upgrade-check"; rm -rf "$work"; trap 'rm -rf "$work"' EXIT
mkdir -p "$work/old/migrations" "$work/all"
cp prisma/schema.prisma "$work/old/"; cp prisma/migrations/migration_lock.toml "$work/old/migrations/"
for name in "${old_dirs[@]}"; do cp -r "prisma/migrations/$name" "$work/old/migrations/"; done

echo "== 1. Build the database as 1.3.x left it"
migrate "$work/old"
DATABASE_URL="$URL" npm run --silent db:seed
psql "$PSQL_URL" -v ON_ERROR_STOP=1 -q -f tests/upgrade/legacy-1.3.sql

echo "== 2. Apply this release's migrations"
if [ "$MIGRATOR" = prisma ]; then
  DATABASE_URL="$URL" npx prisma migrate deploy
else
  mkdir -p "$work/all/migrations"
  for name in "${new_dirs[@]}"; do cp -r "prisma/migrations/$name" "$work/all/migrations/"; done
  migrate "$work/all"
fi

echo "== 3. Drift check: the upgraded database matches prisma/schema.prisma"
if [ "$MIGRATOR" = prisma ]; then
  if DATABASE_URL="$URL" npx prisma migrate diff --from-url "$URL" --to-schema-datamodel prisma/schema.prisma --exit-code; then
    echo "No drift."
  else
    echo "Drift found: the migrations do not produce prisma/schema.prisma." >&2; exit 1
  fi
else
  echo "Skipped here (needs Prisma's schema engine); CI runs it with UPGRADE_MIGRATOR=prisma."
fi

echo "== 4. Existing rows render and queued messages dispatch"
UPGRADE_CHECK=true RUN_DATABASE_TESTS=true DATABASE_URL="$URL" npx vitest run tests/upgrade
