# Black Rococó

Booking site and staff panel for a nail studio in Guadalajara, in Spanish. Next.js, TypeScript, Prisma and PostgreSQL.

**Clients** pick one or more services from a menu with a tab per category (tap a photo to see it full screen), then a specialist (or no preference), a day and a time, and see the exact total and deposit before confirming. Each booking has a private link to check or cancel it. The **Galería** shows the studio's work and links to Instagram, and a floating WhatsApp button offers ready-made messages. **Mi cuenta** (history, profile, rebooking) appears once WhatsApp login codes are connected.

**Staff** use seven sections: Agenda (visits, deposits, statuses, and the WhatsApp messages to send), Servicios (categories, subcategories, services and up to six photos each), Galería (up to 60 photos of their work), Equipo (specialists, their services and a weekly calendar of hours), Clientes, Configuración (contact, WhatsApp, Instagram, booking rules) and Personal (accounts and roles).

**To put it online** (GitHub + Supabase + Railway, all from a browser), follow [`DEPLOY.md`](DEPLOY.md). Messages: [`NOTIFICATIONS.md`](NOTIFICATIONS.md). Client accounts: [`CLIENT_ACCOUNTS.md`](CLIENT_ACCOUNTS.md).

## Roles

| Role | Sees |
| --- | --- |
| Propietaria (owner) | Everything, including Personal |
| Gerencia (manager) | Everything except Personal |
| Recepción (front desk) | Agenda and Clientes: books, confirms deposits, sends messages |
| Especialista | Her own visits in the Agenda; marks arrival, service and completion |

## Local setup

Node.js 22, npm 10, PostgreSQL 16+ with the `btree_gist` extension.

```bash
cp .env.example .env        # replace every placeholder secret
docker compose up -d db
npm ci --no-audit --no-fund
npm run db:deploy
npm run db:seed            # demo menu, team and hours (local only)
npm run dev
```

Open `http://localhost:3000/admin/setup` and create the owner with `ADMIN_BOOTSTRAP_TOKEN` from `.env`. For "Mi cuenta" in development, set `NOTIFICATION_PROVIDER=console` and `EXPOSE_DEV_AUTH_CODE=true`.

## Commands

```bash
npm run dev            # development server
npm run build          # source check, Prisma Client and production build
npm run lint           # ESLint
npm run typecheck      # TypeScript
npm test               # unit tests, plus database suites when enabled (below)
npm run test:ci        # full suite; fails if any suite was skipped
npm run test:upgrade   # 1.4.x database -> this release (needs UPGRADE_DATABASE_URL)
npm run db:deploy      # apply migrations
npm run db:drift       # database matches prisma/schema.prisma
```

Database suites run only with `RUN_DATABASE_TESTS=true` and a database whose name contains `test`. They change that database: never point them at real data.

## Browser checks

`e2e/journeys.py` (owner builds the menu, a client books from her phone, staff confirm, Mi cuenta, time-selection races, small screens), `e2e/sweep.py` (every page and staff section at 320, 390 and 1366 px) and `e2e/security_probe.py` (roles, sessions, rate limits, malformed requests) run in CI against a production build. `e2e/acceptance.py` replays the first day on an empty production-like database with the live settings.

ESLint reports 10 warnings, all `@next/next/no-img-element`: service and gallery photos are served straight from Supabase Storage after being resized on the phone, so `next/image` would only add a second optimizer.

## Background jobs

The container runs them itself (`scripts/scheduler.mjs`, started by `scripts/start.sh`): messages and reminders every 2 minutes, releasing unpaid bookings every 5. With `RUN_SCHEDULER=false`, call `POST /api/cron/notifications` and `POST /api/cron/maintenance` with `Authorization: Bearer <CRON_SECRET>` instead.

## Upgrading to 1.6.0

One migration, `202612270001_gallery_instagram`, applied at start-up: it adds the gallery and the Instagram setting. Nothing else changes in the data. After the deploy, set the studio's WhatsApp (with +52) and Instagram in Configuración: the WhatsApp button appears only with a valid number.

## Upgrading to 1.5.0

One migration, `202612260001_simple_studio`, applied at start-up. It moves existing services under a category "Servicios" with one subcategory per old category name (rename or move them in Servicios), adds service photos, and removes the waitlist, gallery, coupons, points, packages, drinks, inventory, reports, activity log, online payments and calendar sync with their data. Back up the database first.

Set `NOTIFICATION_PROVIDER=app` before or with the deploy (`none` is no longer accepted), and remove `CUSTOMER_AUTH_CHANNEL`, `PAYMENT_PROVIDER` and `CALENDAR_PROVIDER`.

## Main routes

```text
/                      Home and menu
/booking               Booking (?service=<id>&date=YYYY-MM-DD preselect)
/galeria               Gallery of the studio's work
/appointment           Find a booking by reference and phone
/appointment/manage    Private booking page
/customer              Mi cuenta
/admin                 Staff panel
/api/health            Health check with version
```
