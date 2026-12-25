# Test report — Black Rococó 1.4.3

## Quick switch with the same specialist (1.4.3)

**Reported:** on a 60-minute service, choosing 10:00 and quickly 10:30 with the same specialist failed. The app said someone else was booking, hid 10:30 until the page was reloaded, and nothing was booked.

**Cause:** since 1.4.1 every time choice gets its own hold, so a late reply can never change the selection. The 10:00 hold was released only after its reply arrived. Until then it still covered 10:00–11:00 for that specialist, and the server treated it as another client's hold when 10:30 (10:30–11:30) was requested. The client then removed 10:30 as taken.

**Fix:**
- The booking form keeps the hold tokens it has used that may still hold a time, and sends them with each new choice (`replaces`, at most 10).
- In the same transaction, the server ignores those holds when checking for conflicts and removes them. A token leaves the form's list once the server confirms the hold is gone.
- Only the tokens themselves can do this, so a hold belonging to another client is never touched.
- A request from an earlier click that lands late can't take the time back: it now conflicts with the newer hold and is refused.

| Check | Result |
| --- | --- |
| New server tests (`hold-switch`) | 7/7. Before the fix, the main case failed: "10:00 then 10:30, same specialist" was refused with SLOT_HELD. They cover: the switch done in one step; a late earlier request refused; four quick switches leaving one hold on the last choice; an earlier non-overlapping hold also released; another client's hold safe against made-up tokens; the list bounded and validated; normal release |
| New browser steps | 2 of 2. The first switches 10:00 to 10:30 before the 10:00 reply arrives: 10:30 is selected with no error and nothing hidden, the 10:00 hold is gone at once, and the summary, saved appointment and appointment page all show 10:30. The second goes 10:00, 10:30, 10:00, 10:30 quickly with normal replies: it ends on 10:30 with one hold and no error |
| Same browser steps against the old booking form | Both fail, as reported: 10:30 never selected; a 10:00 hold left behind. The new tests catch the bug |
| Code tests, UTC and Mexico City time | 38 files, 235 tests: 235 passed, 0 skipped, each |
| Hold and quote tests as a Supabase-style owner with row-level security | 36/36 |
| TypeScript / ESLint | 0 errors / 0 errors, 12 deliberate `<img>` warnings |
| Browser journeys, page sweep, security probe | 33/33, 0 problems, 42/42 |

---

# Test report — Black Rococó 1.4.2

## Ready to deploy: Railway + Supabase (1.4.2)

This release makes the app deployable from a browser only: code on GitHub, data on Supabase, website on Railway. `DEPLOY.md` is the step-by-step guide.

**What changed**
- **Public address:** read at run time (`APP_URL`, then `NEXT_PUBLIC_APP_URL`, then Railway's own domain). Before, Next.js baked `NEXT_PUBLIC_APP_URL` into the build. Railway's Docker build never sees service variables, so the live app would have had no address for payment and waitlist links. A fresh Railway deploy now works without setting it.
- **Database connections:** capped at 5 by default (`DB_POOL_SIZE`), so the app stays inside what Supabase's shared pooler allows a small project. One Session pooler address serves both the app and the migrations.
- **Start-up checks:** the container checks its settings before starting. It stops with a plain message and what to do for: missing or short secrets, the `[YOUR-PASSWORD]` placeholder, Supabase's transaction pooler (port 6543), and a non-database address. Migrations are retried up to 5 times.
- **Built-in scheduler:** reminders, retries and expiring unpaid bookings run inside the container (every 2 and 5 minutes), so no separate cron service is needed. This also keeps a free Supabase project from pausing.
- **Supabase lockdown:** migration `202612160001_supabase_api_lockdown` takes Supabase's public Data API roles off every app table, present and future, and turns on row-level security. It does nothing on other PostgreSQL.
- **Client accounts:** with WhatsApp not connected yet, a client asking for a login code is told at once that accounts aren't available and that she can book without one. Before, she was told a code was on its way.
- **Accessibility:** the staff Team form's shift rows (day, start, end) have accessible labels.
- **Backups:** an optional nightly backup in GitHub Actions copies the data, encrypts it and keeps it for 30 days. It is off until two repository secrets are added.

**How it was checked**

| Check | Result |
| --- | --- |
| Code tests, database in UTC and in Mexico City time | 37 files, 228 tests: 228 passed, 0 skipped, each |
| Same tests as a Supabase-like owner (not a superuser, API roles present, row-level security on) | 223 passed, 0 skipped (before the last 5 new tests) |
| Lockdown on a Supabase-like database | Before: the API role could read clients. After: 35 of 35 tables with row-level security, 0 readable or writable by the API roles, a new table also closed, the owner unaffected, safe to run twice |
| Build like Railway's Docker build (no tests or README, no public address, placeholder database) | Compiled; no address baked in |
| Start-up checks | 5 of 5 bad set-ups stop with the right message |
| First day on an empty Supabase-like database, production layout with `start.sh` and the scheduler | 8 of 8 browser steps: owner setup with the token, setup cannot be reused, a real service, a specialist with Monday–Saturday hours, a phone booking with the $150 deposit, the account notice, the booking in the agenda. Both background jobs report ok |
| Railway domain only, no `APP_URL` | Picked up at run time; requests from it are accepted, foreign origins refused (403) |
| Backup commands (dump, encrypt, restore into a new database) | Every row restored; a wrong passphrase cannot open it |
| Upgrade from 1.3.x, schema check (fresh and upgraded) | 4/4; both match Prisma's own SQL for `schema.prisma` apart from the expression index Prisma doesn't model |
| TypeScript / ESLint | 0 errors / 0 errors, 12 deliberate `<img>` warnings |
| Browser journeys, page sweep, security probe | 31/31, 0 problems, 42/42 |

**Not checked here:**
- **The real Docker image:** there is no container engine in this workspace. The Railway build and start were reproduced step by step instead.
- **Prisma's own migration runner:** its engine download is blocked here, so migrations were applied with `psql`.
- **Real Supabase and Railway accounts:** the first real deploy is the test. Its log lines are listed in `DEPLOY.md`.

---

# Test report — Black Rococó 1.4.1

## Review fixes (1.4.1)

This round answers the 1.4.0 end-to-end review. All four findings are fixed, and my own wider pass found and fixed six more problems. Same setup as before: disposable PostgreSQL 16.15 databases seeded fresh, the local production build, Chromium at phone and desktop sizes in Spanish (Mexico) and Mexico City time, synthetic data, console messages, manual payments. **None of it is staging evidence.**

| Check | Result |
| --- | --- |
| Code tests, database session in UTC | 35 files, 218 tests: 218 passed, 0 skipped |
| Same tests, database session in America/Mexico_City | 35 files, 218 tests: 218 passed, 0 skipped |
| Same tests with the app on another origin (port 3100) | 35 files, 218 tests: 218 passed, 0 skipped |
| Schema check, fresh database | Matches the SQL Prisma generates for `schema.prisma` |
| Schema check, database upgraded from 1.3.x | Matches; the 4 legacy-data tests pass; the salon name stays "Black Rococó" |
| TypeScript | 0 errors |
| ESLint | 0 errors, 12 warnings (all `<img>` for uploaded photos, deliberate) |
| Production build | Compiled |
| Browser journeys | 31/31 steps (5 new) |
| Page and staff-section sweep at 320, 390 and 1366 px | 0 problems |
| Security probe (fresh database) | 42/42 checks |

### P1 · The booked time is always the time on screen

**Cause.** Each time choice reused one hold token, so a reply that arrived late could put the old time back on screen while the server held the newer one.

**Fix.**
- Every time choice now gets its own hold.
- A reply for anything but the latest choice is thrown away and its hold released. That includes a choice made before a change of date, service or specialist.
- Nothing shows as selected until the server confirms that exact visit (layout, and for each service the specialist and start time).
- The quote and the booking both carry the visit on screen. The server refuses either one with `HOLD_MISMATCH` if the held visit is different.
- The confirm button only turns on when the quote describes the visit on screen.
- The summary above the button now names the day, time and specialist the server is holding.

**Tests.**
- Database: the quote names the held visit; a different time, specialist or service, or an extra service, is refused; both public routes now require the visit. A hold moved after the client chose is refused at booking with nothing saved, and even naming the moved visit doesn't carry the old price over. A booking through the public route is saved at exactly the chosen time.
- 4 unit tests for the visit comparison.
- Browser, with real server replies delivered out of order:
  - The earlier reply arrives after the newer one. Only the newer time stays selected, the earlier hold is released, and the summary, the saved appointment and the appointment page all show the newer time.
  - A late reply arrives after the date changed. It's ignored and its hold released.
  - The newer request fails (connection dropped). Nothing stays selected, the old hold is let go, the time stays in the list, and choosing again works.

### P1 · Schema drift

**Cause.** The migrations gave 16 tables a database default on `updatedAt` and set the salon name default to "Black Rococó". `schema.prisma` declared neither.

**Fix.** The schema now declares both, so no migration is needed. Nothing changes in the database or its data. Dropping the defaults instead would have broken raw inserts that rely on them, such as the volume test data.

**How I checked.**
- Prisma's own engine generated the SQL that `schema.prisma` implies. I built a database from that SQL and compared its full catalog (column types, nullability, defaults, indexes, keys, foreign keys, enums) with a fresh migrated database and with the upgraded one. Both match.
- One index differs: the anti-double-booking index on `AppointmentItem`, built on an expression. Prisma can't model expression indexes; the review's native diff didn't list it.
- Prisma's native drift command can't run here (its engine download is blocked). CI now runs it twice: on the fresh database (`npm run db:drift`) and inside the upgrade check.

### P2 · Banner while the client is in the salon

**Fix.**
- Arrival and service in progress have their own headlines: "Ya estás en el salón" and "Tu servicio está en curso".
- Only a pending booking says "aún no confirmada".
- The paid deposit or "sin anticipo" note stays visible while she's in the salon.
- Cancelled and closed visits no longer show a green tick.

**Tests.** 3 unit tests. In the browser, the owner marks arrival, service and completion from the agenda, and the client's headline and status chip are checked together after each step.

### P2 · WhatsApp button over the booking policy

**Fix.** The floating button no longer appears on the booking, account or appointment pages. The booking page has an inline "¿Dudas antes de reservar? Escríbenos por WhatsApp" link instead, and the other two already had contact actions.

**Test.** At 320 and 390 px, with the screen at full height and cut to 360 px (keyboard open), the browser checks that nothing covers the summary, total, policy text, checkbox or button. It also checks there's no sideways scrolling.

### Found in my own pass

| Problem | Fix |
| --- | --- |
| The staff agenda only showed changes made elsewhere (an online cancellation, a colleague's update) after pressing Aplicar | It reloads quietly when the tab comes back into view and every minute while open |
| Refusing a status change showed internal codes ("de CONFIRMED a COMPLETED") | It names the states as the agenda does; unit tested |
| The section dropdown in the staff area on phones had no accessible name | Labelled "Sección del panel"; the new sweep catches unlabelled controls |
| The notification test suite failed when the app ran on another origin (the reviewer's first run) | Every test file takes its origin from the configured app URL |
| A failed hold removed the time from the list even when only the connection dropped | Only a time the server rejected is removed |
| Cancelled visits showed the same green banner as confirmed ones | Neutral style and a cross |

New tool: `e2e/sweep.py` visits every public page and every staff section at 320, 390 and 1366 px. It fails on console errors, uncaught exceptions, failed requests, sideways scrolling, unlabelled controls, missing image text, and raw or English text ("undefined", "NaN", "Failed to fetch"…). CI runs it after the journeys.

### Still not covered here

- Real WhatsApp and email delivery, Mercado Pago sandbox payments and refunds, Google Calendar and a successful Cloudinary upload. These need staging (`STAGING_ACCEPTANCE.md`).
- Physical iPhone Safari and Android Chrome. The browser steps emulate phones in Chromium; checklist rows 2.6 and 2.7 cover the real devices.
- Prisma's native drift command (runs in CI; compared catalogs here instead).

### Not changed, worth deciding

Staff can mark a client as arrived, in service, completed or no-show on any day, even before the visit. Limiting these to the day of the visit (and no-show to after the start time) would prevent mistakes at the front desk. I left it as it is because it's a business rule.

---

# Test report — Black Rococó 1.4.0

## Stories BR-01 to BR-07 (1.4.0)

Everything below ran on this machine against a disposable PostgreSQL 16.15 database, seeded fresh for each run, and the local production build (Next.js 16.2.12, Node 22). Browser steps used Playwright 1.63 Chromium with a phone-sized screen, Spanish (Mexico) and Mexico City time. Data was synthetic. Messages went to the console and payments were manual, so **none of this is staging evidence**; that is BR-07, below.

| Check | Result |
| --- | --- |
| Code tests, database session in UTC | 32 files, 205 tests: 205 passed, 0 skipped |
| Same tests, database session in America/Mexico_City | 32 files, 205 tests: 205 passed, 0 skipped |
| Upgrade from a 1.3.x database with existing data | 4/4; upgraded schema identical to a fresh install |
| TypeScript | 0 errors |
| ESLint | 0 errors, 12 warnings (all `<img>` for uploaded photos, deliberate) |
| Production build | Compiled |
| Browser journeys | 26/26 steps |
| Security probe (fresh database) | 42/42 checks, 28 admin routes |
| Clean install from the lockfile (`npm ci`) | 484 packages, exit 0 |

### BR-01 · Final price before booking

The total, deposit and balance now come only from the server, before the client confirms. The server signs each quote; the booking is refused if anything changed since (price, deposit, points, coupon, hold, identity), and the client sees the new total and confirms again. A slow, older quote can never replace the current one on screen.

- 25 database tests: $450 with 15% off and a $150 deposit ($382.50 total, $150 now, $232.50 at the studio), $450.50 rounding, deposit capped at the total, free and zero-total visits, coupon minimum one cent below/at/above, start and end instants (T−1 ms, T, T+1 ms) for coupons, packages and holds, points limits, one coupon per visit, races for the last promo use and the last package credit, double submit, same-key replay.
- Browser: the summary shows the exact total before confirming, and a held-back older quote is ignored.

### BR-02 · Deposit and appointment status

The appointment page and the client profile now say plainly whether the visit is confirmed, how much is due, by when (salon time) and how to pay. The deadline is judged by the server clock, so a wrong phone clock can't show a pay button that no longer works. Paid, expired, refund pending and refunded each have their own wording.

- 8 database tests: manual and online deposits before and at the deadline, failed initialization and retry, a browser return that confirms nothing, duplicate provider events, a late payment after expiry, older appointments with no deadline.

### BR-03 · Clear way to request a change

One policy text everywhere: cancel online up to the cutoff; to change the time, contact the studio. "Cambiar horario" opens WhatsApp with the booking reference, falls back to a phone call, or shows plain guidance if neither is set. Invalid numbers never produce a dead link.

- 8 unit tests (cutoff wording for 0, 1, typical, whole days and 720 hours; contact fallbacks) and 1 database test for the after-cutoff message.

### BR-04 · Notifications on time, failures visible

Messages are due by the app's UTC time, whatever time zone the database session uses. Failures are classified (temporary, rate limited, timeout, permanent, not configured, uncertain, expired) and stored with a safe reason only. Owner, manager and front desk get a **Mensajes** tab with masked contact details and a retry that needs confirmation when a WhatsApp send may already have gone out. Expired login codes are never sent late.

- 17 database tests, all passing with the session in UTC and in Mexico City time, including New Year's Eve midnight, two workers at once, stale claims, WhatsApp 503/429/400 and timeouts, email timeouts with the same idempotency key, and the permissions on the staff log.
- Migration `202612140001_notification_operations` (two nullable columns, no backfill). See `NOTIFICATIONS.md`.

### BR-05 · Exact prices, keyboard-safe menu

"Servicios desde" now uses the cheapest active service in the whole catalogue and disappears when there are none. Currencies without two decimals fall back to MXN. On a 320 px screen the menu keeps focus inside, Escape closes it, same-page links move focus to the section, and resizing to desktop clears the menu state.

- 3 more unit tests for money; 2 browser steps (catalogue-wide "desde", and the 320 px menu with Tab ×14, Shift+Tab, Escape, anchor, navigation, resize and a short screen).

### BR-06 · Green CI, reproducible evidence

- CI now installs from the lockfile, runs the suite twice (UTC and Mexico City), **fails if any test is skipped**, runs the upgrade check, lint, types and build, then a second job builds the production app and runs the browser journeys and the security probe on fresh databases, keeping screenshots and logs when something fails. Without a database the guard fails as intended: 129 of 198 tests skipped → exit 1.
- Upgrade check: a database built with the 1.3.x migrations, seeded, and filled with 1.3.x-style appointments (pending with a deadline, paid, pending without a deadline), payments and queued/failed/sent messages, then upgraded. Old rows keep their status, render with the right payment guidance, the staff log masks them and hides their raw provider text, and the queued messages are delivered by the new worker.
- Hook tests for the shared loaders: first load, rapid changes (only the last runs), unmount, a failing load, state set by the load.
- New regression tests for paths that had none: staff reschedule (moves the visit, frees the old time, queues the message, refuses a busy technician and a cancelled visit), a paid visit cancelled → refund pending → refund recorded once, and a management link from a single-service appointment made before visits had items.
- New browser step: availability down (HTTP 503, then offline) and the quote offline. The client sees Spanish guidance and a retry, the confirm button stays off, and nothing is booked.

Found and fixed while doing this:

- A dropped connection showed the browser's English text ("Failed to fetch") in 65 places. All now show the Spanish message instead.
- The availability error had no retry; it has one now.
- Rows written before 1.4.0 could show raw provider text in the staff log; they now show a neutral line.
- My first version of the Spanish-message helper also hid staff-screen errors (the "Cloudinary not configured" notice). The browser run caught it; fixed before committing.

### BR-07 · Staging evidence

**Not run.** It needs the staging environment, the real messaging channel, Mercado Pago sandbox credentials and a test calendar, none of which are reachable from here. `STAGING_ACCEPTANCE.md` is the checklist to fill in, with every row marked "Not run".

### BR-08 and BR-09

Not implemented, as the stories document asks. They need separate approval.

### Regression matrix

| Scenario | Where it is covered |
| --- | --- |
| Owner setup and agenda | Journey 1 |
| Returning client login | Journey 5; client-accounts and edge-cases tests |
| Guest and client booking (manual and no-deposit modes) | Journeys 2 and 4; booking-quote and payment-status tests |
| Online payment mode | payment-status tests with a simulated checkout record. Real Mercado Pago: staging only |
| Appointment lookup, waitlist | Journey 4; public-api tests |
| Staff reschedule | regression-matrix test |
| Cancellation and refund follow-up | Journey 3; regression-matrix and concurrency tests |
| Hold and payment expiry | booking, booking-quote and payment-status tests |
| Simultaneous booking, promo cap, package credit | concurrency and booking-quote tests |
| Repeated submit, lost response | booking-quote (double submit, same-key replay), edge-cases |
| Concurrent cancellation and retry | concurrency tests; notification retry test |
| Quote or availability unavailable | Journey 4 outage step |
| Provider initialization or notification failure | payment-status and notification-operations tests |
| Empty catalogue | Journey 5 ("desde" disappears); booking-quote empty selection |
| Uploads not configured | Journey 3 |
| Missing studio contact settings | change-policy tests |
| Spanish validation errors | edge-cases and booking-quote tests |
| Customer and role visibility | admin-role, edge-cases, notification-operations tests; security probe |
| Legacy appointment links | regression-matrix test; upgrade check |
| No raw codes or credentials in logs and staff views | notification-operations tests; security probe |
| No production data | Every run uses a disposable database; the test guard refuses database names without "test" |

Only checked by hand or in staging, and why: real message delivery, Mercado Pago sandbox payments and refunds, Google Calendar entries and a successful Cloudinary upload all need accounts this machine can't reach. The browser steps emulate a phone screen in Chromium; Safari on a real iPhone has not been tried.

### Deploying 1.4.0

1. Back up the database.
2. Apply migrations (`npm run db:deploy`; on Railway `MIGRATE_ON_START=true` does it before the server starts). 1.3.x keeps working on the migrated database, so this can go first.
3. Deploy the app. Check `/api/health` reports 1.4.0 and the **Mensajes** tab opens.
4. Set the studio's WhatsApp number (Settings or `SALON_WHATSAPP`) so "Cambiar horario" opens a chat. Without it the button offers a call, or plain guidance.
5. Anything calling `POST /api/public/appointments` directly must now send the `acceptedQuoteVersion` from `POST /api/public/booking-quote`. Sending a wallet coupon and a promo code together is now refused.

---

## Review fixes (1.3.1)

| Feedback | What changed | How it is tested |
| --- | --- | --- |
| Final price only appeared after booking | A "Resumen de pago" appears as soon as a time is held: services, each discount, the exact total, the deposit, and what is left to pay at the studio. The numbers come from the same pricing code the booking uses, run as a preview that saves nothing. A coupon that can't be used (for example, a promo code already used) is flagged before confirming, and the button stays off until it is removed | 5 database tests (15% on $450 shows $382.50, preview saves nothing, preview equals the real charge, deposit split, used code caught early) and 2 browser steps |
| "Reserva recibida" vs "Cita confirmada" | The booking page no longer promises immediate confirmation. With a deposit, the confirmation page says "Reserva recibida · aún no confirmada" and shows the amount, the payment deadline and how to pay. Without one, it says the visit is confirmed | Browser step checks the banner, amount and deadline |
| Rescheduling promise | Homepage and FAQ now say: cancel online, change the time by WhatsApp. The appointment page and the profile have a "Cambiar horario" button that opens WhatsApp with the booking reference (or calls the studio if no WhatsApp is set) | Browser step checks the button |
| 22 lint errors; email test failed with the database in Mexico City time | Lint is clean (0 errors). The time-zone bug was real: raw SQL compared dates in the database's local zone, so notifications that were due looked 6 hours in the future. Raw SQL now uses UTC explicitly. CI runs every test twice, once with the database in Mexico City time | New test reproduces the old bug and checks the fix. All 135 tests pass in both time zones |
| $450.50 shown as $451; Tab escaped the mobile menu | Prices only drop the cents when there are none. The open mobile menu keeps keyboard focus inside, the rest of the page is inert, and Escape returns focus to the menu button | Unit tests for prices; browser steps for $450.50 on the homepage and for Tab, Shift+Tab and Escape |

While rerunning the race tests, two more things came up:

- A database conflict reported through a driver adapter was not retried; it is now treated the same as Prisma's own conflict error.
- The "ten wrong guesses at once" test was stricter than the rule it checks. It now checks that every guess actually evaluated is counted, and that the code locks.

Totals: 135 code tests in UTC and again in Mexico City time, 23/23 browser steps, 42/42 security checks.


Date: 12 December 2026

1.2.1 adds a second round of testing on top of the functional and browser tests below: security, wrong and borderline input, many requests arriving at the same moment, cancellations, duplicate clicks, and speed under load. It found one critical problem and several smaller ones, all fixed in this release.

## Round 2: security, edge cases, concurrency and load (1.2.1)

| Area | What was tried | Result |
| --- | --- | --- |
| Wrong and borderline input | 36 tests: phone and name limits, expired or malformed codes, coupon edge amounts (100%, more than the price, minimum spend exactly met, caps), expired, paused and future promo codes, coupon plus points exactly equal to the price | 36 / 36 pass |
| Simultaneous requests | 12 tests: the same coupon, promo code, slot, login code or cancellation hit by 2 to 20 requests at once | 12 / 12 pass, 3 runs in a row |
| Security over HTTP | 42 checks against the production build: headers, cookies, every admin endpoint without a login, a technician trying owner tools, forged and logged-out sessions, lockout, cron and webhook secrets, broken and oversized requests, hostile text in names and allergies | 42 / 42 pass |
| Speed under load | 5,000 clients, 21,800 visits and 10,000 coupons loaded, then 20 to 100 visitors at once on each main page | No errors, details below |
| Regression | Everything from round 1 rerun after the fixes | 125 code tests and 22 / 22 browser steps pass |

### Problems found and fixed in round 2

1. **Critical: login codes could be guessed.** After a wrong code, the attempt counter was rolled back together with the error, so the 6-attempt limit never kicked in. Someone could try all million codes. Wrong attempts are now saved before the error is returned, and the code locks after 6.
2. **Rate limits could be dodged** by changing the IP header or browser name on every request. Limits now also count per phone number, email or code, so rotating addresses no longer helps.
3. **Double-clicking "Regalar" gave the client two coupons.** Each gift now carries a one-time key; a repeated click returns the first gift.
4. **Two overlapping birthday runs crashed** with a database error when both tried to give the same gift. Giving a coupon is now safe to repeat at the same moment.
5. **Logging out did not really end the session.** A copied cookie kept working for up to 12 hours (staff) or 30 days (clients). Logging out, changing a password, an owner resetting a password, deactivating an account or changing someone's role now ends existing sessions. This needs one small migration (`202612120003_session_revocation`), which runs by itself on deploy.
6. **Parallel wrong passwords could delay the staff lockout,** because the counter was read and written separately. It is now a single database update.
7. **Missing browser protections.** Added HSTS (always HTTPS) and a narrow Content-Security-Policy that blocks framing, plugins and off-site form posts. Browser requests marked as coming from another site are now refused even without an Origin header.
8. **Unconfigured Mercado Pago webhook answered with a server error (500).** It now answers "not configured" (503). Nothing could be marked paid without a valid signature either way.

### What held up without changes

- Two to ten bookings on the same slot at the same moment: exactly one wins, the rest get a clear "slot taken" answer, never a server error.
- One wallet coupon or a single-use promo code sent in parallel bookings: used exactly once.
- The same visit cancelled three times at once: one cancellation, coupon and points returned once.
- Twenty code requests to one number at once: at most five codes sent.
- All 26 admin endpoints refuse anonymous calls; technicians get "no permission" on coupons, staff, reports, audit, drinks, clients and settings changes.
- Names like `<img src=x onerror=...>` and `<script>` in allergies display as plain text in the client profile and the admin; nothing runs.
- Unknown email and wrong password get the same answer, so staff accounts cannot be discovered.

### Speed (production build, 2-CPU test machine, app and database on the same machine)

| Page | Visitors at once | Requests per second | Typical (p50) | Slowest 1% (p99) | Errors |
| --- | --- | --- | --- | --- | --- |
| Homepage | 20 | 124 | 151 ms | 283 ms | 0 |
| Booking page | 20 | 141 | 136 ms | 373 ms | 0 |
| Services list | 20 | 525 | 37 ms | 51 ms | 0 |
| Available times | 20 | 96 | 204 ms | 322 ms | 0 |
| Available times | 100 | 99 | 991 ms | 1,190 ms | 0 |
| Client profile data | 20 | 74 | 264 ms | 422 ms | 0 |
| Client account page | 20 | 246 | 77 ms | 139 ms | 0 |
| Admin agenda (7 days) | 20 | 79 | 245 ms | 337 ms | 0 |
| Admin client search | 20 | 93 | 213 ms | 354 ms | 0 |
| Admin coupons | 20 | 328 | 59 ms | 85 ms | 0 |

A single profile request takes about 15 ms; the higher numbers above are queueing when 20 to 100 requests arrive together. One address sending 400 requests for available times got 120 answers and then "too many requests" for the rest, as intended. Database queries for the profile, wallet, photos, birthday job and coupon totals all use indexes and take 0.1 to 1.5 ms with this data.

For a salon this is a large margin: 100 people checking times in the same second still get an answer in about a second, with no failures.

### Known limits, not fixed in this release

- **Client IP comes from the first `X-Forwarded-For` entry.** Railway sets this header, but a client can add their own value in front. The per-phone and per-email limits added above cover the abuse this would allow.
- **The coupon preview is limited per address only.** It reveals whether a promo code exists, which is by design for public codes.
- **Logging out ends the session on every device,** not just the current one. For a salon team this is the safer choice.
- **Settings are readable by every staff role,** because the agenda needs the salon hours and time zone. Only the owner can change them.


## Round 1: functional and browser tests (1.2.0)

### What was tested and how

| Level | What it proves | Result |
| --- | --- | --- |
| Database migrations | All 7 migrations (8 in 1.2.1) apply in order to an empty PostgreSQL 16 | Pass |
| Schema drift check | 35 tables, 363 columns, 18 enums in the database match the Prisma schema exactly | Pass, 0 differences |
| TypeScript (real database types) | Whole app type-checks | 0 errors |
| Production build | `next build`, the step that failed on Railway | Succeeds |
| Unit tests | Pure logic: coupon math, phone numbers, time zones, visit planning, security checks | 44 / 44 pass |
| Database integration tests | Real PostgreSQL: booking, double-booking protection, holds, payments, packages, loyalty, inventory, reporting, waitlist, email, coupons | 20 / 20 pass |
| Functional API tests | Real PostgreSQL + real session cookies: sign-up, login, profile, coupons, photos, WhatsApp payload | 8 / 8 pass |
| End-to-end browser tests | The production app in Chrome: owner desktop, client and guest on a phone-sized screen | 22 / 22 steps pass |

Total automated checks: 72 code tests plus 22 browser steps.

### Bugs found by this testing and fixed

1. **Every coupon booking would have failed.** A database rule required total discount = package + points. Coupons were not part of it, so PostgreSQL would have rejected every booking that used one. The rule now includes the coupon. Found only by running against a real database.
2. **The waitlist never worked (in the original release).** Its date rule used `'\\d'`, which PostgreSQL reads as a literal backslash, so every real date was rejected and every waitlist request returned a server error. A new migration replaces the rule. Confirmed fixed in the browser.
3. **Booking locks broke under Prisma's newer engine.** Advisory locks were taken with `$queryRaw`, which the engine-free mode (the default in Prisma 7) cannot read. Switched to `$executeRaw`, which works on both.
4. **A pre-existing test was wrong.** The plan-expiry test created a plan that ended before it started; the database correctly refused it. The test now sets a start date.
5. **Admin sidebar buttons were invisible** (black text on black) after the new theme. Fixed.
6. **"Cerrar sesión" was unreachable** on 900px-tall laptop screens because the sidebar did not scroll. Fixed.
7. **The drink field showed text in capitals**, inherited from the promo-code style. Fixed.
8. **The drinks panel stretched** with large empty gaps. Fixed.
9. **On a phone, the booking page was about 14,700 pixels tall**: every 15-minute slot was a large card. Times are now a compact grid (first 12, then "see all"), with details only for the chosen time.
10. **Dates showed "15 De Diciembre De 2026"** in the agenda. Fixed to "15 de diciembre de 2026".

### End-to-end journeys (22 steps)

**Owner (desktop):** first account with the bootstrap token · login · welcome coupon · promo code NAVIDAD15 limited to 50 uses · $200 studio gift · drinks menu.

**New client (phone):** sign-up by WhatsApp code; no account exists before the code · wrong code rejected · right code creates the account with the welcome gift · saves allergies and drink · books with the welcome coupon, discount stored exactly ($45 on $450) · profile shows the next visit and the coupon as used.

**Owner serves the client:** the agenda shows the allergy in red plus drink and birthday · photo upload without Cloudinary shows a clear message · owner gives a studio gift from Clientes · a visit photo appears in the client's album · client cancels and both coupons are available again.

**Guest (phone):** books with NAVIDAD15 without an account, discount stored exactly (15% of $180 = $27) · the same phone cannot use the code twice · on a closed day, joins the waitlist.

**Returning client:** logs out and back in with a new code; no second welcome gift · mobile menu reaches Galería.

## Not covered here, to check on Railway

- **Real WhatsApp delivery.** Tests confirm the exact message sent to Meta (template name, code, copy-code button), but a real send needs your Meta account and approved templates.
- **Real Cloudinary upload.** The upload is tested up to Cloudinary; the call itself needs your Cloudinary keys.
- **Mercado Pago and Google Calendar.** Unchanged in this release and not exercised.
- **Prisma's native engine.** Tests used Prisma's JavaScript driver because the native engine cannot be downloaded in this sandbox. The application code is identical; Railway uses the native engine as before.

## How to run the tests yourself

```bash
# Database tests (needs a disposable PostgreSQL database whose name contains "test")
export DATABASE_URL="postgresql://USER:PASS@HOST:5432/blackrococcov1_test"
export RUN_DATABASE_TESTS=true
npm run db:deploy && npm run db:seed && npm run test:ci   # fails if anything was skipped

# Upgrade rehearsal from 1.3.x (the database is dropped and recreated; name must contain "upgrade")
UPGRADE_DATABASE_URL="postgresql://USER:PASS@HOST:5432/blackrococcov1_upgrade" npm run test:upgrade

# Browser journeys: run the app with CUSTOMER_AUTH_CHANNEL=console and
# ALLOW_CONSOLE_CUSTOMER_AUTH=true against a fresh seeded database, then:
pip install playwright && python -m playwright install chromium
BASE_URL=http://localhost:3000 DB_URL="$DATABASE_URL" ADMIN_BOOTSTRAP_TOKEN=... \
  python3 e2e/journeys.py --shots e2e-shots

# Security checks against a running production build (fresh database):
E2E_DB_URL="$DATABASE_URL" python3 e2e/security_probe.py http://localhost:3000

# Load test on a disposable copy:
psql "$DATABASE_URL" -f e2e/volume_seed.sql
npm i autocannon@7.15.0
OWNER_COOKIE="salon_session=..." CLIENT_COOKIE="salon_customer_session=..." node e2e/load_test.mjs
```

`e2e/journeys.py` and `e2e/security_probe.py` read login codes from the notification outbox, the same text the client would get by WhatsApp. Use them only on a disposable database. `e2e/volume_seed.sql` expects the seeded catalog (`SEED_CATALOG=true`).
