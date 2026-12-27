# Black Rococó

Booking site and staff panel for a nail studio in Guadalajara, in Spanish. Next.js, TypeScript, Prisma and PostgreSQL.

**Clients** pick one or more services, or a bundle, from a menu with a tab per category (tap a photo to see it full screen), then a specialist (or no preference), a day and a time, and see the exact total and deposit before confirming. Only times where the whole visit fits are shown, each with its end time. Services of different main categories (Manos and Pies) are done at the same time by two specialists, so the visit lasts as long as its longest part; services of the same category follow one another. Each booking has a private link to check or cancel it. The **Galería** shows the studio's work and links to Instagram, and a floating WhatsApp button offers ready-made messages. **Mi cuenta** (history, profile, rebooking) appears once WhatsApp login codes are connected.

**Staff** use seven sections: Agenda (visits, deposits, statuses, and the WhatsApp messages to send), Servicios (services with name, category, optional subcategory, price, time, a short description and up to six photos; bundles with their own price), Galería (up to 60 photos of their work), Equipo (specialists, their services and a weekly calendar of hours), Clientes, Configuración (a list of categories and a separate list of subcategories, contact, WhatsApp, Instagram, the deposit rule and booking rules) and Personal (accounts and roles).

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

ESLint reports 13 warnings, all `@next/next/no-img-element`: service, bundle and gallery photos are served straight from Supabase Storage after being resized on the phone, so `next/image` would only add a second optimizer.

## Background jobs

The container runs them itself (`scripts/scheduler.mjs`, started by `scripts/start.sh`): messages and reminders every 2 minutes, releasing unpaid bookings every 5. With `RUN_SCHEDULER=false`, call `POST /api/cron/notifications` and `POST /api/cron/maintenance` with `Authorization: Bearer <CRON_SECRET>` instead.

## Upgrading to 1.8.0

One migration, `202612290001_flat_categories`, applied at start-up:
- **Categories and subcategories become two separate lists.** A service picks one category (required) and one subcategory (optional), and any subcategory can be used in any category.
- Each old nested subcategory becomes a row of the new list. Its services move to the parent category and keep the subcategory. Subcategories with the same name and the same visibility become one.
- Clients see the same menu as before. `ServiceCategory.parentId` stays in the table, always empty, so a rollback to 1.7 still works.
- **Deleting a service** that has booking history now archives it: it disappears from the admin and the menu, and its appointments keep showing it. Deleting a category with services asks where to move them.

## Upgrading to 1.7.0

One migration, `202612280001_smart_visits`, applied at start-up:
- **Deposit:** the deposit becomes one rule for the whole salon (none, a percentage of the visit total, or a fixed amount). If services asked a deposit before, the rule starts as the average share they asked, rounded to 5 % (for example 30 %). Change it in Configuración. Booked visits keep their amounts.
- **Bundles:** new tables for bundles (several services at their own price). None exist until you create them in Servicios.
- **Categories:** a service can now sit directly in a main category; subcategories are optional and are managed in Configuración.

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
/servicios             Menu with prices, and /servicios/<name> per service (for search engines)
/sitemap.xml           Public pages for search engines
/appointment           Find a booking by reference and phone
/appointment/manage    Private booking page
/customer              Mi cuenta
/admin                 Staff panel
/api/health            Health check with version
```
