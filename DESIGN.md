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
| Original photos beat stock | Service photos replace the drawn art automatically as soon as you upload them |
| People hesitate when they don't know how booking works | "Tu cita en tres pasos" section and an FAQ that answers deposit, cancellation and account questions |

## Design system

- **Type:** Bodoni Moda for headlines (fashion-editorial, high contrast), Inter for everything you read or tap. Both fonts ship with the app, so there's no request to Google Fonts and pages load faster.
- **Colours:** ink `#121110` for action, porcelain `#FBF8F4` page, nude `#F4ECE4` sections, champagne gold `#B8955A` only for hairlines and icons (`#7A5C2E` when gold is used as text), oxblood lacquer `#7B2333` as a rare accent. Gold is still never a fill.
- **Shape:** pill buttons, 14–22px rounded cards, an arch frame for hero images.
- **Contrast:** body text and gold text meet WCAG AA on their backgrounds.

## 1.18: calmer pages, photos and reviews first

The home page went from about 12 phone screens to under 7. One screen says what the studio is and how to book (main photo, title, Google rating); the menu is a printed-style price list; then real photos, the studio's story, reviews, groups and events, FAQ and how to get there. Buttons are black (ivory on dark) and in sentence case; the gold-gradient buttons are gone, so gold is only a thin accent again. The fade-in animation on every section is gone.

## 1.20: two languages, a way home, a richer home page

GS (28 Dec 18:21): the calmer 1.18 home lost room for information, and tapping a service started a booking. 1.20 brings back the velvet hero with the arch (the drawn nails until a main photo is uploaded), puts the salon's own highlights under the buttons ("4,000+ clientas satisfechas", "El estudio favorito de turistas y profesionales"; the Google rating only if she ticks it), and turns the menu into cards with a description, a "Ver detalles" link (the service page) and a separate "Reservar" button, one tab per category plus packages. "Tu cita en tres pasos" and "Por qué elegirnos" (her story with four reasons, on black) are back; groups and companies is a black card. Every section's text, in Spanish and English, and whether it shows, is edited in Admin › Página de inicio.

The whole client side is in English at /en (same pages, same addresses after /en): a language switch in the header (EN/ES on phones), the footer and the mobile menu; hreflang pairs and an English sitemap; menu names in English from Servicios › Menú en inglés; clients who book in English get their confirmation, reminder and freed-time messages in English. "Inicio" is a link in the header and the menu; the admin logo goes back to today's agenda.

## Before launch, please confirm or fill in

1. In Admin › Página de inicio: the main photo, the title and the studio's story, and your Google rating (it shows at the top with a link).
2. The three facts under the hero and the points next to the story (`lib/brand.ts`, `home`) describe what the studio really does.
3. Publish reviews in Admin › Reseñas as clients leave them; reply to each one.
4. Add photos in Galería and to your services in Servicios. They fill "Nuestro trabajo" and the story's photo.

## Search engines

The homepage now includes structured data for a nail salon (services with prices, address once set, Instagram) and for the FAQ, which Google can show directly in results.
