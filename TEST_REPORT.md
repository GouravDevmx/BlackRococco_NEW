# Test report — Black Rococó 1.5.0 "simple"

## What changed

- **Menu:** categories → subcategories → services (for example Manos → Gelish → Gelish con diseño). Up to 6 photos per service, uploaded from the phone, resized there and kept in Supabase Storage. Clients see them in a swipe gallery with a full-screen view.
- **Booking:** three steps (Servicio, Horario, Tus datos). Category menu with counts and lowest price, subcategory tabs, a visit bar that adds services, specialist chips, a 3-week day strip, times grouped by morning, afternoon and evening with each time shown once, next open days on a closed day, and the exact total and deposit as soon as a time is held.
- **Why "no disponible" happened on the live site:** the specialist had no hours and one service had no specialist. New specialists now start with Monday–Saturday hours and every service, Servicios warns about any service nobody with hours performs, and clients only see services they can actually book.
- **Messages:** with `NOTIFICATION_PROVIDER=app`, each confirmation, reminder or cancellation waits in **Agenda › Mensajes por enviar** and opens WhatsApp with the text and the client's private link ready. Ready for the WhatsApp Business API later (`whatsapp`).
- **Mi cuenta:** shown only once login codes can reach clients by WhatsApp; simple upcoming visits, history with "Reservar de nuevo", and name, birthday and allergies.
- **Removed:** waitlist, gallery, coupons and promo codes, points, packages and memberships, drinks, inventory, reports, activity log, Mercado Pago, Google Calendar, email, parallel visits and image links. Staff panel: six sections instead of fourteen.
- Client cancellation on the booking page is now an in-page "¿Cancelar tu visita?" instead of browser pop-ups.

## Results

| Check | Result |
| --- | --- |
| Code tests (unit and PostgreSQL), database session in UTC and in Mexico City time | 33 files, 175 tests: 175 passed, 0 skipped, each |
| New tests | categories (two levels only, roles), services (specialists must exist, deposit ≤ price), photos with Supabase Storage stood in (6 maximum, real image types only, order, deletion of files, clear message without the key), messages panel (roles, relevance, "Ya lo envié", login codes never shown), app mode never sends automatically, totals from the hold |
| Upgrade check: a 1.4 database with every removed feature filled in → 1.5 | 6/6: services under "Servicios" with one subcategory per old category, payments kept (pending without method, online → card), removed features' data and messages gone, new tables closed to Supabase's public API, schema matches with no extra columns |
| Browser journeys (production build, phone and desktop) | 27/27 |
| Page sweep: every page and staff section at 320, 390 and 1366 px | 0 problems |
| Security probe | 41/41 |
| First-day acceptance on an empty production-like database with the live settings | 33/33 |
| TypeScript / ESLint / unused code (knip) | 0 errors / 0 errors, 9 deliberate `<img>` warnings / nothing unused |

## Not tested here

- A real upload to Supabase Storage (this workspace cannot reach it): the storage calls are tested with a stand-in that checks the address, headers and file paths.
- Real WhatsApp sending through Meta: not set up yet; the "app" mode needs no account.
