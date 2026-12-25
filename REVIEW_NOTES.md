# Black Rococó 1.1.0 — code and design review

## Why the app felt like a "collage"

The luxury design language from Story 1.1 only ever existed in a separate React prototype. The real Next.js app still shipped a generic rose-and-purple booking theme: rounded pill buttons, a purple gradient "orb" in the hero, Inter for headings, and marketing copy written from the developer's point of view ("protección contra reservas simultáneas", "se valida dentro de una transacción"). On top of that, a database migration renamed the salon to the internal codename "Blackrococcov1", so the header, browser tab and every message carried the codename instead of the brand.

## What changed

### Deployment and reliability
- **Migrations now run when the container starts** (`scripts/start.sh`). The Railway image previously never ran `prisma migrate deploy`, so on a fresh database most pages and every booking or login failed. Set `MIGRATE_ON_START=false` if another pipeline applies migrations.
- **`railway.json`** sets the Dockerfile builder and a `/api/health` health check.
- **Same-origin check accepts the proxied public host** (`x-forwarded-host`). A mismatched `NEXT_PUBLIC_APP_URL` previously turned every form submission into "Solicitud rechazada". Attacker origins are still rejected (new `tests/same-origin.test.ts`).
- **The layout and homepage survive a database hiccup**: the shell falls back to configured settings and the homepage still shows the brand and the booking button.
- Fixed two real TypeScript errors that would surface after the reschedule fix (`lib/http.ts` UUID typing, the email test's fetch mock).

### Brand identity
- New migration `202612110001_black_rococo_brand` restores "Black Rococó" where the codename was written. A name the owner already changed in the admin is left alone.
- Booking references are now `BR-YYYYMMDD-XXXXXXXXXX`. Existing `BRV1-` references still look up normally.
- Theme colour, page titles and social metadata use the brand.

### Design system (app/globals.css)
- Story 1.1 palette: black, off-white, warm ivory, beige, charcoal. Champagne gold appears only as hairlines, markers and on-black text. On light backgrounds, gold text uses a deeper bronze (`#7A5C2E`, 5.4:1+) to meet WCAG AA.
- Cormorant Garamond for display, Inter for body. Square, tracked buttons. Flat hairline cards. Same tokens drive the admin, so staff screens match.

### Homepage, header, footer
- Story 1.1 flow: hero with trust points, signature services, why Black Rococó, portfolio, the ritual, Instagram, booking call to action, footer.
- All homepage copy lives in `lib/brand.ts` so wording can change without touching layout.
- **Mobile menu added.** Below 860px the old header hid every link with no menu, so phone visitors could not reach Gallery, My appointment or My account.
- Floating WhatsApp button with a prefilled message (shown when `SALON_WHATSAPP` is set). Instagram link via `SALON_INSTAGRAM`.

### Booking flow
- No longer pre-selects the first service; the last service can be removed.
- Timezone shown as "Hora de Guadalajara" instead of `America/Mexico_City`.
- Waitlist checks name and phone before submitting.
- Loyalty points are clamped to the client's balance and the redemption minimum.
- Copy rewritten for clients; developer language removed across public pages.

## Before launch — needs the owner

1. **Confirm every claim in `lib/brand.ts`** (sterilisation, single-use files, imported products, certified specialists). Nothing was invented as a number: no ratings, client counts or years. Add Google reviews only from a real profile.
2. **Upload real photography** in Admin → Gallery (mark the best as featured). The first featured image becomes the hero; the second illustrates "Why Black Rococó". Until then an elegant monogram is shown.
3. Set `SALON_WHATSAPP`, `SALON_INSTAGRAM`, `SALON_ADDRESS`, `SALON_PHONE` in Railway, and set the salon name and address in Admin → Settings.
4. Create services in Admin → Catalog (there is no automatic seed on Railway).

## Known remaining items

- `components/BookingForm.tsx` has two pre-existing ESLint errors (`react-hooks/set-state-in-effect`) in the availability loader. They do not affect the build or behaviour; fixing them means restructuring the booking state and should be done with the integration tests running against a database.
- Before/after comparisons from the story need a paired-image field in the gallery model; today the portfolio shows single images.
- Full `npm run build` and the database integration tests could not run in the review sandbox (Prisma engine downloads were blocked). Run the CI workflow or a Railway deploy to confirm.
