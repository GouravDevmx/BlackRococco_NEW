# Black Rococó 2.0 design ("Atelier Noir")

Version 1.3.0 changes how the site looks and reads. Every function, form field, button label and test from 1.2.1 is unchanged: 125 code tests and all 22 browser steps pass on the new design.

## Why it looks this way

What the research says helps a salon site win bookings, and what we did about it:

| Finding | What the site does now |
| --- | --- |
| Prices on the service menu, not hidden behind "contact us" (Boulevard, GlossGenius) | Every service card shows price and duration; the hero says "Servicios desde $X · precio final antes de confirmar" |
| A booking button that is always visible, especially on phones | Sticky "Reservar cita" bar at the bottom of every phone screen, plus a header button on desktop |
| Trust comes from concrete promises and clear policies | Four promises under the hero (sterilised kit, clear prices, cancel online and change by WhatsApp, WhatsApp replies); cancellation window shown on the booking page and in the FAQ, read live from settings |
| Reviews matter, but must be real and recent (BrightLocal 2026: 74% look for reviews from the last 3 months) | A reviews section that stays hidden until you paste real reviews or set a Google reviews link. Nothing invented |
| Premium sites lose people when they look generic (DesignRush) | A distinct look: editorial Bodoni headlines, an arch frame, drawn nail swatches in the studio's shades |
| Original photos beat stock | Real gallery photos replace the drawn art automatically as soon as you upload them |
| People hesitate when they don't know how booking works | "Tu cita en tres pasos" section and an FAQ that answers deposit, cancellation and account questions |

## Design system

- **Type:** Bodoni Moda for headlines (fashion-editorial, high contrast), Inter for everything you read or tap. Both fonts ship with the app, so there's no request to Google Fonts and pages load faster.
- **Colours:** ink `#121110` for action, porcelain `#FBF8F4` page, nude `#F4ECE4` sections, champagne gold `#B8955A` only for hairlines and icons (`#7A5C2E` when gold is used as text), oxblood lacquer `#7B2333` as a rare accent. Gold is still never a fill.
- **Shape:** pill buttons, 14–22px rounded cards, an arch frame for hero images.
- **Contrast:** body text and gold text meet WCAG AA on their backgrounds.

## Before launch, please confirm or fill in

1. The four promises in `lib/brand.ts` (`trust`) describe what the studio really does.
2. The hero headline "Uñas impecables que duran semanas": change it if you prefer not to promise duration.
3. Real reviews in `brand.reviews.items`, or set `SALON_GOOGLE_REVIEWS_URL` to your Google profile. The section stays hidden until one of these is set.
4. The salon address in Configuración. The footer and search-engine data show "Guadalajara, Jalisco" until it is set.
5. Upload 4 to 7 gallery photos. The first becomes the hero image and the next ones fill the portfolio.

## Search engines

The homepage now includes structured data for a nail salon (services with prices, address once set, Instagram) and for the FAQ, which Google can show directly in results.
