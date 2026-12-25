# Blackrococcov1

Blackrococcov1 is a Spanish-first salon booking and operations platform built with Next.js, TypeScript, Prisma, and PostgreSQL.

It supports multi-service visits, sequential or parallel technicians, online booking, appointment management, customer accounts, staff roles, deposits, notifications, waitlists, reporting, gallery content, packages, loyalty, and inventory.

**To put it online** (GitHub + Supabase + Railway, all from a browser), follow [`DEPLOY.md`](DEPLOY.md). The container checks its settings on start, applies database migrations, and runs the background jobs itself, so no separate cron service is needed.

## Repository contents

The repository intentionally includes:

- `app/` — pages and API routes.
- `components/` — customer and staff interface components.
- `lib/` — booking, availability, payments, authentication, reporting, inventory, and integration logic.
- `prisma/` — database schema, migrations, and starter-data seed.
- `tests/` — unit, hook and PostgreSQL integration tests, plus the 1.3.x upgrade check in `tests/upgrade/`.
- `e2e/` — browser journeys (`journeys.py`) and the HTTP security probe (`security_probe.py`), run against a production build.
- `scripts/` — container start script, source-contract check, upgrade check and the skipped-test guard.
- `.github/workflows/` — continuous integration and controlled database-release workflows.
- `Dockerfile`, `docker-compose.yml`, and `.dockerignore` — container deployment files.
- `.env.example` — environment-variable names with safe placeholders only.
- TypeScript, Next.js, Prisma, ESLint, and Vitest configuration files.

Do not commit local secrets, generated build output, dependencies, logs, or deployment archives. The supplied `.gitignore` excludes them.

## Requirements

- Node.js 22
- npm 10
- PostgreSQL 16 or newer
- PostgreSQL `btree_gist` extension privileges

## First local setup

```bash
cp .env.example .env
# Replace every placeholder secret in .env.

docker compose up -d db
npm ci --no-audit --no-fund
npm run db:deploy
npm run db:seed
npm run dev
```

Open:

```text
http://localhost:3000/admin/setup
```

Use `ADMIN_BOOTSTRAP_TOKEN` from your local `.env` to create the first owner. Rotate or remove that token after setup.

## Required environment variables

At minimum, configure:

```text
DATABASE_URL
SESSION_SECRET
ADMIN_BOOTSTRAP_TOKEN
RATE_LIMIT_SALT
CRON_SECRET
NEXT_PUBLIC_APP_URL
SALON_TIMEZONE
SALON_CURRENCY
```

Use `.env.example` as the complete reference. Never upload the real `.env` file to Git.

For production, configure a real notification provider before enabling passwordless customer login. Start payments in `manual` mode until Mercado Pago and its webhook have been verified in staging.

## Common commands

```bash
npm run dev                 # Local development server
npm run build               # Prisma Client generation and production build
npm run start               # Start a production build
npm run lint                # ESLint
npm run typecheck           # TypeScript validation
npm test                    # Unit tests plus guarded integration suites
npm run test:unit           # Unit and hook tests only
npm run test:integration    # Integration test files
npm run test:ci             # Full suite; fails if any test was skipped (CI uses this)
npm run test:upgrade        # 1.3.x database -> this release (needs UPGRADE_DATABASE_URL)
npm run check               # Lint, typecheck, tests, and build
npm run db:migrate          # Create/apply a development migration
npm run db:deploy           # Apply committed migrations
npm run db:seed             # Load starter catalogue data
npm run db:studio           # Open Prisma Studio
```

## Integration-test safety

Integration tests modify their configured database. They run only when both conditions are met:

1. `RUN_DATABASE_TESTS=true`
2. The database name contains `test`

Example:

```bash
export DATABASE_URL='postgresql://postgres:postgres@127.0.0.1:5432/blackrococcov1_test?schema=public'
export RUN_DATABASE_TESTS=true
npm run db:deploy
npm run db:seed
npm test
```

Never point the test suite at production or staging data.

Database suites skip themselves when `RUN_DATABASE_TESTS` or `DATABASE_URL` is missing. `npm run test:ci` turns any skip into a failure, so a run without a database can never look green.

## Checks that run on every push

`.github/workflows/ci.yml` has two jobs, both on Node 22 and PostgreSQL 16 with dependencies installed from `package-lock.json`:

1. **Tests, lint, types, build, upgrade** — a schema drift check on the freshly migrated database (`npm run db:drift`), the full test suite twice (database session in UTC, then in `America/Mexico_City`), the upgrade check, ESLint, TypeScript and the production build.
2. **Browser journeys and security probe** — builds the production app, starts it on a freshly seeded database and runs `e2e/journeys.py` in Playwright's pinned Chromium (es-MX, Mexico City time), then `e2e/sweep.py` (every public page and staff section at 320, 390 and 1366 px: console errors, failed requests, horizontal scrolling, unlabeled controls, raw or English text), then resets the database and runs `e2e/security_probe.py`. Screenshots and logs are kept as a build artifact when a step fails.

CI uses only synthetic data and local providers (console messages, manual payments). It proves nothing about WhatsApp, email, Mercado Pago, Cloudinary or Google Calendar; those are checked in staging (see `STAGING_ACCEPTANCE.md`).

To run the journeys locally against a production build:

```bash
npm run build
DATABASE_URL=... NODE_ENV=production CUSTOMER_AUTH_CHANNEL=console ALLOW_CONSOLE_CUSTOMER_AUTH=true \
  NOTIFICATION_PROVIDER=console PAYMENT_PROVIDER=manual SALON_WHATSAPP="+52 33 1234 5678" npx next start -p 3100
BASE_URL=http://localhost:3100 DB_URL=postgresql://... ADMIN_BOOTSTRAP_TOKEN=... python3 e2e/journeys.py --shots ./e2e-shots
```

Use a disposable, freshly seeded database for each run; the journeys and the probe both create the first owner account.

ESLint currently reports 12 warnings, all `@next/next/no-img-element`. They are deliberate: gallery and visit photos are uploaded images served by Cloudinary at fixed sizes, so `next/image` would only add a second optimizer. Any new warning of another kind should be fixed.

## Docker deployment

Create `.env`, then run:

```bash
docker compose up -d db migrate app
```

For a new installation, load the starter catalogue once:

```bash
docker compose --profile setup run --rm seed
```

Check application health:

```text
GET /api/health
```

The application container listens on port `3000` by default.

## Git-based deployment

Before pushing a release branch:

```bash
npm install --no-audit --no-fund
npm run check
git add package-lock.json
git commit -m "Add dependency lockfile"
```

A reviewed `package-lock.json` should be committed after the first connected install. Once it exists, CI and Docker automatically use the locked dependency graph.

The application build must not run database migrations. Apply migrations separately with:

```bash
npm run db:deploy
```

The included `Database Release` GitHub Actions workflow is intended for a manually approved production environment.

## Scheduled jobs

The container runs them itself (`scripts/scheduler.mjs`, started by `scripts/start.sh`): notifications every 2 minutes, maintenance every 5. Set `RUN_SCHEDULER=false` to use an outside scheduler instead, calling these endpoints with the bearer token in `CRON_SECRET`:

```text
POST /api/cron/maintenance
POST /api/cron/notifications
Authorization: Bearer <CRON_SECRET>
```

A 5–15 minute interval is appropriate for most installations.

## Existing database upgrades

Fresh installations do not need the preflight script. Before upgrading a database created by an older project version:

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/database/upgrade-preflight.sql
npm run db:deploy
```

Back up the database first. Resolve every reported violation before applying migrations.

### Upgrading from 1.3.x to 1.4.0

Release 1.4.0 adds one migration, `202612140001_notification_operations`. It adds two nullable columns to `NotificationOutbox` (`lastAttemptAt`, `failureKind` with a check on its values). No backfill is needed and existing rows keep their status; details are in `NOTIFICATIONS.md`.

Order:

1. Back up the database.
2. Apply migrations: `npm run db:deploy` (on Railway, `MIGRATE_ON_START=true` does this before the server starts).
3. Deploy the application. 1.3.x code keeps working against the migrated database, so the migration can go first; 1.4.0 code needs the new columns, so it must not go first.
4. Check `GET /api/health` reports `1.4.0`, then open **Mensajes** in the staff area.

`npm run test:upgrade` rehearses this on a disposable database: it builds a 1.3.x database, fills it with 1.3.x-style appointments, payments and queued messages, applies the new migration, checks for schema drift, and confirms the old rows render and the queued messages are delivered.

Clients using the public booking API directly must now send the `acceptedQuoteVersion` returned by `POST /api/public/booking-quote`; the booking form does this already.

### 1.4.1

No migration. `prisma/schema.prisma` now declares the defaults the migrations already created (`updatedAt` defaults on 16 tables, and "Black Rococó" as the salon name default), so `npm run db:drift` passes on a fresh and on an upgraded database. Nothing changes in the database or its data.

`POST /api/public/booking-quote` and `POST /api/public/appointments` now also require `expectedVisit` (the layout and, per service, the specialist and start time the client chose). If the held visit is different, both answer `409 HOLD_MISMATCH` and nothing is booked.

## Main routes

```text
/                       Public home and featured work
/gallery                Portfolio
/booking                Multi-service booking and waitlist
/appointment            Appointment recovery
/appointment/manage     Private appointment management
/customer               Customer account and history
/admin/login            Staff login
/admin                   Staff operations
/api/health             Database-aware health check
```

## Production checklist

Before opening public traffic:

1. Confirm CI is green on the exact commit being deployed, and complete `STAGING_ACCEPTANCE.md` for it.
2. Back up the production database and verify restoration.
3. Apply migrations separately from the application build.
4. Configure HTTPS and set the final `NEXT_PUBLIC_APP_URL`.
5. Replace all placeholder secrets with independent random values.
6. Configure email or WhatsApp for customer login codes and notifications.
7. Verify payment, webhook, refund, image-upload, and calendar behavior in staging.
8. Configure both cron endpoints and confirm failed-job visibility.
9. Create individual staff accounts and verify role restrictions.
10. Complete a real booking, reschedule, cancellation, payment, and appointment-completion smoke test.

## Dependency lockfile

`package-lock.json` is committed and CI installs with `npm ci`. Change dependencies with `npm install <package>` on a trusted machine and commit the lockfile with the change. Do not hand-edit integrity values.
