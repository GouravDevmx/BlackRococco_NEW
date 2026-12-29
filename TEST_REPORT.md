# Test report — Black Rococó 1.20.0

1.20.0 (GS, 28 Dec 18:21: an English version with a language choice; a home button on both sides; the admin logo must not open the public site; a better home page where tapping a service shows its information instead of adding it; "4,000+ clientas satisfechas", "destino de turistas y profesionales" instead of the Google rating; most things configurable from Admin).
- English: every client page at /en (home, services, each service, gallery, guides, booking, Mi cita, the visit page, reviews, 404), with the switch in the header (EN/ES on phones), the mobile menu and the footer; html lang, hreflang pairs, English canonical links, English titles and descriptions, FAQ and Article data marked by language, and both languages in the sitemap. A dictionary of 379 interface texts (a test fails if any text the code shows has no English, or if a {placeholder} differs). The three guides written in English. Server errors a client can see come back in English on English pages. Menu names: Admin › Servicios › Menú en inglés (every category, subcategory, service, package and extra next to its Spanish; untranslated ones marked). A client who books in English is saved with language "en": her confirmation, reminder, re-book and freed-time messages are written in English with /en links (the Spanish ones are unchanged).
- Navigation: "Inicio" in the header, the mobile menu and the footer; "Servicios" opens the services page. In Admin the logo (and the name on phones) goes back to today's agenda, the section is kept in the address (#mensajes…, so reload and Back keep it), "Ver sitio público" opens in a new tab, and the password page has "Volver al panel".
- Home: the velvet hero with the arch (the drawn nails until a main photo), "Reservar cita" and "Servicios desde $350"; the salon's highlights under the buttons (default "4,000+ clientas satisfechas", "El estudio favorito de turistas y profesionales", "Una clienta a la vez, solo con cita"; the Google rating only when ticked); the menu as cards with description, time, "Lo más pedido", "Ver detalles" and a separate "Reservar", one tab per category plus packages; the whole card opens the service page. "Tu cita en tres pasos" and "Por qué elegirnos" (story + four reasons) are back; groups and companies as a black card; reviews invite visitors to leave one. Booking: "Ver detalles" opens a long description in place without choosing the service.
- Admin › Página de inicio: folding groups — first screen (title, line, up to 4 highlights with an optional figure, Google rating on/off, up to 4 facts), visible sections (8 switches), services and steps, story and reasons, reviews (title, invitation, Google data, Instagram followers), events and companies, the announcement (Spanish and English, end date); every text in Spanish and English side by side; "Volver a los textos originales".
- Database: SalonSettings.homeContent (read with defaults, so empty means the standard page), Appointment.language and WaitlistEntry.language (es/en, default es), MenuTranslation (closed to Supabase's public API like the other tables).

Checks:
- 313 tests in both time zones (15 new: dictionary completeness and placeholders, English addresses and switch, English policies/deposit/hours/FAQ, guides in English, home content defaults and repair; English menu names, booking language and English messages, visit names in English, saved home content);
- journeys 53/53 (2 new: the English menu in Admin and the admin logo; a visitor switches to English, opens a service from its card, books in English, gets her page and message in English, and switches back; five older steps updated for the new home and admin groups);
- accessibility sweep 0 problems (English home, services, booking, guide and Mi cita added); page sweep 0 (12 English pages added, each checked for Spanish interface words); security probe 43/43; first-day acceptance 36/36; upgrade check 8/8;
- Lighthouse on a phone (local copy of the live data): home 90/100/100/100, /en 92/100/100/100, /en/booking 91/100/100/100, /en/servicios 94/100/100/100, /servicios 99/100/100/100, an English guide 98/100/100/100;
- typecheck clean; lint 0 errors.

# Test report — Black Rococó 1.19.0

1.19.0 (GS, 28 Dec 17:25: improve everything that can be done in code and design: SEO, look, FOMO, contrast, text, usability, clarity, architecture; real data and integrations later).
- Security and architecture: Next.js 16.2.12 → 16.5.3 (published critical advisories fixed; sharp 0.35.6, PostCSS 8.5.35 come with it), Zod 4.1.11 → 4.6.7, eslint-config-next 16.5.3; npm audit for production packages now lists only Prisma's own tooling (needs a major version; planned). A content security policy for scripts, styles, fonts, requests, images, media, workers, frames and forms (only this site; images also https). Fixed search_path on the 3 trigger functions (Supabase warning). "Acceso del equipo" no longer in the public footer.
- SEO: the address split for Google (street, Zapopan, 45010), the phone in international form (+52 33 2655 3522), the Google profile in sameAs and the map link to the Google place; Google Search Console tag from GOOGLE_SITE_VERIFICATION; three guides (/guias: manicura rusa, gelish/acrílico/rubber, cuidados) with Article, FAQ and breadcrumb data, in the sitemap with their dates, linked from the footer, the home FAQ and each matching service page ("Lee también"); guide pages link to the matching services.
- Look, contrast, clarity: secondary text 7:1 or more on paper (#544d47), gold text #664b22, meaningful gold marks (stars, ticks) 3:1+; every page header is the same black band (no capitals, no ornaments); without a main photo the home starts with words only (no drawing); clearer lookup and 404 text; "Reservar cita" everywhere (mobile menu too); service header labels readable on black.
- Honest urgency: an announcement line above every public page with an optional link and an end date after which it hides by itself (Admin › Página de inicio); "Sábado …: quedan N horarios" / "ya está lleno" on the home page from the agenda (only when 6 or fewer, not when "mañana" already says it); "Lo más pedido" on the most-booked services (3+ real bookings in 60 days); "quedan N" on nearly full days in booking (1–3 real start times); the Instagram follower count (typed by the salon) next to the Google rating.

Checks:
- 298 tests in both time zones (6 new: announcement end date, follower count, Google address/phone/sameAs/map, guides; free counts per day and the Saturday line; announcement settings);
- journeys 51/51 (1 new: announcement with end date and the guides; two older steps that evaluate script strings now bypass the new policy in their own test window);
- accessibility sweep 0 problems (guides added); page sweep 0 (guides added); security probe 43/43; first-day acceptance 36/36; upgrade check 8/8;
- Lighthouse on a phone (local copy): home 94/100/100/100, services 94/100/100/100 (SEO was 91), booking 94/100/100/100, a guide 95/100/100/100;
- typecheck clean; lint 0 errors.

# Test report — Black Rococó 1.18.0

1.18.0 (GS, 28 Dec 12:39): more space and calmer type on every client page, an editable home page, client reviews managed from Admin, and confirmed citas in the salon's Google Calendar.
- Home: about 12 phone screens down to under 7. First screen: main photo (Admin › Página de inicio), title, one line, "Reservar cita", the Google rating (4.9, 23 reviews, linked) and real availability. Then three facts, the menu as a price list (Manos, Pies, Paquetes; two columns on computers), real photos (when uploaded), the studio's story (editable), reviews, "Eventos, empresas y regalos" (WhatsApp with a ready message), FAQ, and Visítanos (address with directions to the Google place, hours, phone, WhatsApp, Instagram). Removed: the three-steps section, the numbered pillars, the ritual section, the fade-in on every section.
- Buttons black (ivory on dark) in sentence case; no gold-gradient fills anywhere (header, hero, bottom bar, booking bar, ticks). Phone numbers shown as 33 2655 3522; tel links dial with +52.
- Servicios: a price list with descriptions and a "Reservar" per row; service pages no longer name the specialists; FAQ as an accordion. Mi cita: no empty placeholder card on phones; "Agregar a Google Calendar" plus an .ics file for iPhone and Outlook. Galería: shorter empty state with Instagram.
- Reviews: form at the end of the home page (stars, name, optional service, text); only the first name and the initial of the last name are kept; links and e-mails refused; a hidden field stops robots; 4 per hour per visitor. Nothing shows until published in Admin › Reseñas (publish, hide, reply, delete; count of reviews waiting on the tab). After the visit a client can review from her cita page ("Clienta verificada", once per cita). With 4 or 5 stars she is invited to post on Google too.
- Admin › Página de inicio: main photo and studio photo (upload, replace, remove), title, line, story, Google link, rating and count, reviews on/off.
- Google Calendar: the database raises a cita's calendar version on any change to status, time, services, specialist or notes (triggers); a job every minute adds, updates or removes the event (confirmed, arrived, in service, completed, no-show shown; pending and cancelled not), puts back an event deleted by hand, waits and retries on Google errors and shows the last problem in Configuración. Connecting later adds upcoming citas only. Needs GOOGLE_SERVICE_ACCOUNT_JSON in Railway and the calendar e-mail in Configuración (DEPLOY.md 6c); until then nothing is sent.
- Live data: address and phone set to the Google listing (Calz. de las Palmas 260-A, Granja, 45010 Zapopan, Jal.; 33 2655 3522), Instagram black.rococo.

Checks:
- 292 tests in both time zones (8 new: reviews, verified reviews, home settings, home photos, calendar sync with a Google stand-in);
- journeys 50/50 (2 new: Página de inicio and the review flow);
- accessibility sweep 0 problems on 58 screens (home with the review form open, Página de inicio and Reseñas added);
- page sweep 0; security probe 43/43 (new admin routes closed to specialists, calendar job needs the secret); first-day acceptance 36/36; upgrade check 8/8;
- typecheck clean; lint 0 errors.

# Test report — Black Rococó 1.17.1

1.17.1: a calmer booking on phones (GS, 28 Dec 11:26: "too much text and confusing options").
- Reviewed on a 390 × 844 phone with a copy of the live menu; 15 findings, all changed.
- Servicio: header is the title plus one line ("Anticipo del 30% · cancela hasta 2 días antes"); no big heading, no packages box; services without a subcategory go last under "Más servicios"; one suggestion only, in the bar (the bundle that saves money, else "Agrega pies sin alargar tu visita"); extras stay under the chosen service (descriptions equal to the name are not repeated).
- Horario: extras no longer repeated as chips; days show one dot when there are times and "Lleno"/"Cerrado" in words, no legend; "Más fechas" at the end of the day row (stays in view) replaces the date box; "Manos y Pies a la vez, con dos especialistas." once instead of "Ahorras 1 h" on every card; "Ver N horarios más"; shorter waitlist link; two-line bar with "Cambiar".
- Tus datos: time range in the heading; no policy checkbox (one line under the button says what she accepts); button "Reservar mi cita", always active, a short phone number is pointed out and focused; small timer line; same cancellation words everywhere ("hasta 2 días antes").
- Computers keep the side summary; the same simplifications apply there.

Checks:
- 284 tests in both time zones;
- journeys 48/48 (updated for the new wording and the extras flow);
- accessibility sweep 0 (contrast of full days fixed during the run);
- page sweep 0;
- security probe 41/41;
- acceptance 36/36 (the short-phone step now taps the button and checks nothing is booked);
- source check passed; lint 0 errors.

## 1.17.0

1.17.0: the anticipo as one yes/no per client, and a client profile (GS, 27 Dec 23:40 and 23:49).
- Anticipo: each client has one "Anticipo pagado" box. It ticks itself when staff confirm her payment (with who, when, the amount and "Recibido por transferencia (BR-…)"). While ticked, every new cita of hers, online or in Nueva cita, is confirmed at once with nothing to pay now; citas that were waiting for her transfer are confirmed too, with the usual confirmation message. One anticipo covers any number of citas.
- It is never taken off the bill and never refunded. Booking now shows "Total — lo pagas en el salón" and "Anticipo para confirmar"; the confirmation says "Anticipo recibido: $300 · en el salón pagas $1,000.50"; the FAQ, the booking promises and the service pages say "para confirmar tu cita … tu servicio lo pagas en el estudio". An on-time cancellation keeps the anticipo; "Reembolso en proceso" and "Confirmar reembolso" no longer appear (old REFUND_PENDING rows became PAID in the migration).
- "No asistió" opens with "Quitar su anticipo" ticked and the note written ("No asistió a su cita del 1 ene."); a cancellation inside the 48 h window does the same ("Canceló tarde…"), an on-time one leaves it unticked. A note is required to take it away; specialists cannot. In Clientes staff tick or untick it by hand; the "Historial del anticipo" keeps every change.
- Client profile (all optional): favourite drink, nail shape and length (chips), favourite colours, style notes, allergies, and whether she allows her photos to be used. The cita panel shows the anticipo, drink and style before the service.
- Before/after photos: two columns in the cita panel (phone camera), up to 8 per visit, kept with her history in Clientes. They live in a private Supabase bucket ("client-photos", created on the first upload) and open through links that expire after an hour; a specialist only sees her own visits.
- Migration 202701040001: clients with a paid anticipo keep it (latest amount; not if that cita was a no-show), with a "Sistema" record.
- Accessibility: calendar blocks and week-day headers now take their name from the text they show (axe label-content-name-mismatch on shared, pending visits).

Checks:
- 50 files, 284 tests in both time zones (new: tests/integration/anticipo.integration.test.ts, 8 tests);
- journeys 48/48 (new step: no-show takes the anticipo away with its note; Clientes record, profile and manual tick);
- accessibility sweep 0, plus the cita panel with photos and Clientes detail / edit / untick at computer and phone width: 0;
- page sweep 0;
- security probe 41/41 (21 admin routes; specialists refused on PATCH Clientes);
- acceptance 36/36;
- upgrade check 8/8, with the backfill checked on the legacy data;
- source check passed;
- lint: 0 errors.

## 1.16.0

1.16.0: a lighter booking and a short confirmation (GS, 27 Dec 22:38: "the summary page after confirmation is too much info… we don't need to show who will attend… the calendar is so far down and the extras take that space… make reservation friendlier and easier").
- Confirmation page: a slim "Te esperamos" heading, the status line, then one card: status chip, the day ("Lunes, 28 de diciembre") and time ("10:00 a.m. – 11:30 a.m."), the services and extras with prices, the total, and — only while it applies — the deposit step in four lines with one "Pedir los datos por WhatsApp" button. Then "Cambiar horario", a "Cancelar visita" link, the policy and the reference. Gone: end time as a separate row, payment row, client row, per-service times, and who does each service.
- No specialist names for clients: the "Tus datos" summary, the confirmation page, the account history ("Mi cuenta") and the WhatsApp texts (confirmation, change, reminder) no longer say "con Lucía". The salon assigns specialists in the agenda as before.
- Time step: extras are one row of chips ("✓ Retiro de gel previo +$150, +30 min") instead of a card; the specialist picker opens only with "¿Prefieres a alguien?"; the day legend and "Otra fecha" share one line; on phones the step title (the step list already says "Horario"), the greyed-out bar button and the long notice padding give their room back. On a 390 × 844 phone the first row of times is now on the first screen.
- Booking header on phones is shorter.
- Journeys and acceptance follow the new screens (specialist picker on request, the hidden bar button, the summary card).

Checks:
- 49 files, 276 tests in both time zones;
- journeys 47/47;
- accessibility sweep 0 (plus both booking steps with extras, computer and phone: 0);
- page sweep 0;
- security probe 41/41;
- acceptance 36/36;
- source check passed;
- lint: 0 errors.

## 1.15.2

1.15.2: extras without a separate tab (GS, 27 Dec 21:30: "the extras are in another tab so they can get missed… show them to each client based on her service, without moving to another tab").
- The "Extras" tab and its "¿Algo extra?" link are gone.
- Right under each chosen service: its extras ("Agrega a tu Gelish liso"); the whole-visit extras ("Para toda tu visita": masaje, bebida) sit under the first chosen service. The same inside a chosen bundle.
- At the top of the time step, before any hora: a card with every extra for her services and the whole-visit ones ("¿Agregas algún extra?", or "Tus extras" once she picked some). Ticking or unticking there updates the total and the times offered right away.
- Journey: no Extras tab; ticks under the service; the card on the time step shows them checked; unticking there changes the first time from "hasta +90 min" to "+60 min" and back.

Checks:
- 49 files, 276 tests in both time zones;
- journeys 47/47;
- accessibility sweep 0 (plus both booking steps with extras, computer and phone: 0);
- page sweep 0;
- security probe 41/41;
- acceptance 36/36;
- source check passed;
- lint: 0 errors.

## 1.15.1

1.15.1: round 7 second pass — Lighthouse against round 2, and a visual review of every public page and admin section at 390, 768, 1024 and 1440 px.
- Lighthouse (phone settings, local copy; scores move ±5 between runs): home 91 → 90–95, booking 98 → 93–94, servicios 98 → 93–94, galería 94 → 94–98, a service page 95–98. Accessibility and best practices 100 everywhere. SEO 100 except galería (66 on purpose: kept out of Google until it has photos).
- Service pages sent their title and description at the end of the page to ordinary browsers (Next.js streamed metadata), so tools that read the page without running it (Lighthouse, SEO auditors, AI search crawlers) reported "no meta description". Those crawlers now get them in the head; Google, Bing, WhatsApp and Facebook already did. Sending it to everyone was measured too and cost about 0.7 s of LCP on the home page, so browsers keep the streamed page.
- Home: the headline broke as "Uñas / impecables que / duran semanas." on large screens; its size now follows its column, so it always reads "Uñas impecables / que duran semanas.".
- Home: centered headings ("Tu cita en tres pasos", "Más que un servicio. Un ritual.") sat to the left of center; step 3 sat a little higher than steps 1 and 2.
- Home: a short category (Pies) had bigger cards than a long one (Manos); every category now uses the same columns.
- Home: in the italic face "04" read like "01"; the numbered lists use upright numerals.
- Service pages: the service's photo, or its nail illustration, fills the empty right side of the header on computers.
- Servicios (phone): a bundle's saving line ("Por separado $1,000.50: ahorras $100.50") was cut in half.
- Galería: the empty state keeps its title and text together, with an ornament.
- Admin: toolbar buttons no longer squeeze titles on phones (Servicios, Equipo, Personal); Configuración's long explanations no longer sit in a thin column beside "+ Nueva categoría"; Clientes says "1 cita", not "1 citas".

Checks:
- 49 files, 276 tests in both time zones;
- journeys 47/47;
- accessibility sweep 0;
- page sweep 0;
- security probe 41/41;
- acceptance 36/36;
- source check passed;
- lint: 0 errors.

## 1.15.0

1.15.0: Extras, like the add-ons in a food delivery app (GS, 27 Dec, 18:30). The client ticks them on the booking page before choosing the time, so the time and the price she sees already include them.
- Servicios › "Extras (solo en la reserva)": name, extra price, extra minutes, a note, visible or hidden, the order, and either "Con algunos servicios" (chosen service by service, or "Todos de Manos/Pies" in one tap) or "Para toda la visita, una vez" (a head massage, a drink). Deleting an extra never changes booked visits.
- Booking page only (never the home page or Servicios): checkboxes right under each chosen service ("Agrega a tu Gelish liso") and inside a chosen bundle, plus their own "Extras" tab with "Para toda tu visita". A "¿Algo extra?" note leads there. The visit bar lists each extra with its price; the total, the length, the times offered and the deposit all include them.
- An extra adds its minutes to its own service's block (same specialist, no hand-off); a whole-visit extra rides on the first service. Each extra counts once; quantities are not offered (GS: "first make it simple without quantity").
- The visit keeps each extra as sold (name, price, minutes): moving, dragging or "Llegó tarde" keep it at the price sold, even if the menu price changes later.
- Agenda: blocks read "Gelish liso + Retiro de gel"; the visit panel lists each extra with "Quitar extra" (the service gets shorter, the total and the visit's name follow, the history records "se quitó…"). "Llegó tarde" also offers taking the extras off when that alone makes the visit fit.
- Nueva cita: extras chips for the chosen services and for the whole visit.
- Client page and messages: "Gelish liso con Retiro de gel y Cristales", with each extra and its price.
- New tables ServiceExtra and ServiceExtraLink; visit and hold lines gain extraIds, the saved extras, their price and minutes (migration 202701030001_extras).
- Tests: 5 unit tests (naming, pricing with the deposit, extras inside a bundle, length, what changed), 8 integration tests (admin API, booking page only, availability with extras, refused extras, sold-as booking kept through a menu price change, "Quitar extra", "Llegó tarde" trim, deletion), 3 journeys (owner sets up extras, client books with them, agenda takes one off), and the security probe covers the new admin route.

Checks:
- 49 files, 276 tests in both time zones;
- journeys 47/47;
- accessibility sweep 0 (plus the extras on the booking page at 1366 and 390 px: 0);
- page sweep 0;
- security probe 41/41;
- acceptance 36/36;
- upgrade 1.4 → 1.15.0 8/8;
- lint: 0 errors.

## 1.14.2

1.14.2: no more browser pop-ups (found in the live walkthrough: they look out of place and stop automated testing).
- Agenda: "Cancelar" asks for the reason inside the visit panel (the button stays off until there is one); "No asistió" takes an optional note there; "Confirmar reembolso" asks "Confírmalo solo después de devolver el dinero" with "Ya lo devolví".
- Equipo: removing a time off asks "Eliminar / No" next to it.
- Client lookup ("Consultar o cancelar"): the visit card's own "¿Cancelar tu visita?" is the only question; the two browser boxes after it are gone.
- The journeys now fail on any browser pop-up instead of accepting it; an admin cancel through the panel is part of the agenda journey; acceptance marks a no-show through the panel.

Checks:
- 47 files, 263 tests in both time zones;
- journeys 44/44;
- accessibility sweep 0;
- page sweep 0;
- security probe 41/41;
- acceptance 36/36;
- lint: 0 errors.

## 1.14.1

1.14.1: flaws found while rebuilding the live data through the admin and booking screens (GS, 27 Dec, 17:14: "clean all old data and create new test data through the GUI").
- Booking: with a chosen specialist, look-alike duplicate time cards (two "11:30 a.m. hasta 1:00 p.m.") — each time now shows once, as with "Sin preferencia".
- Booking: "10:00 a.m." wrapped onto two lines in its card on wide screens — it stays on one line.
- Client page and visit panel: a bundle's services showed odd shares ($721.15 + $528.85 for Novia at $1,250) — each says "En el paquete Novia" and the bundle's price shows once.
- Waitlist: "¿No ves la hora que quieres? Avísame…" on a day that still had times would have sent "se liberó un horario" at the next background run — it now remembers the times she already saw (new column WaitlistEntry.seenStarts) and only a newly opened time sends the message.
- "Llegó tarde": after applying a shorter service the box stayed on "Revisando…" with its buttons disabled — fixed.
- Move dialog: "11:00 a.m con Rebeca" lost its period — the period is kept mid-sentence and only dropped at the end.
- Equipo: hours read "08:00–18:00" — now "8 a.m.–6 p.m.", like the rest of the site.
- "Llegó tarde" shorter-service suggestions prefer the same kind of service (subcategory) first.
- Servicios: a new gel service suggests "Invitar a volver: a las 3 semanas" in the form.
- Tests: 1 unit test (bundle line), 1 integration test (waitlist on a day with times: silent until a new time opens), journey checks for unique time cards with a chosen specialist and the new hours text.

Checks:
- 47 files, 263 tests in both time zones;
- journeys 44/44;
- accessibility sweep 0;
- page sweep 0;
- security probe 41/41;
- acceptance 36/36;
- upgrade 1.4 → 1.14.1 8/8;
- lint: 0 errors.

## 1.14.0

1.14.0: the rest of the salon's reservation spec (GS, 27 Dec, 16:35: "run all the pending tasks").
- **NAIL-501 smart deposit** (Configuración → Anticipo, off by default): the deposit rule applies only to visits longer than 1 h 30 min (60–180 to choose) or with two specialists at the same time. The times on screen, the held quote, the booking and Nueva cita agree; the booking page and the FAQ say "solo en citas largas o con dos especialistas".
- **NAIL-502 WhatsApp:** the 24 h reminder asks to reply «Sí» to confirm, to write back to change the time, and links to her own visit (a link valid until the appointment). "Invitar a volver": a service can invite the client back after 2–8 weeks (Servicios → Cómo se agenda); the gel services were set to 3 weeks by the migration, removals and other services to none. The maintenance job queues one message per visit (the booking link has the service chosen), never when she already has another visit. Queued in Mensajes for the team to send, like every message.
- **NAIL-503 waitlist:** "Avísame si se libera un horario" on the booking time step (name and WhatsApp). When a time opens that day (a cancellation, an unpaid booking let go, a removed service, a moved visit, time off removed), a "Se liberó un horario" WhatsApp with a ready booking link waits in Mensajes, for the oldest 3 requests per day; booking that day closes her request. Mensajes → "Lista de espera" shows who is waiting.
- **NAIL-901:** a dot under each day in booking (violet both at once, blue one after the other only, gold open for one area, gray full or closed), read in one request for the 3-week strip and kept for a minute. Near miss: "Este día solo cabe uno después de otro… hay lugar el …" with the next day for both at once, and "Con otra especialista sí hay N horarios" when the chosen specialist has none.
- **NAIL-301:** quarter-hour lines in the day view; "Sillones y mesas" columns when the studio's chairs and tables are set (a manicure during the same client's pedicure stays in her chair; more at once than the studio has shows an "extra" column).
- **NAIL-302:** the spec's exact colors: hands #F43F5E / #FFE4E6, feet #0D9488 / #CCFBF1, the shared-visit badge royal violet with the link icon; status strip green confirmed, cyan arrived, blue in the chair, gray done, red no-show.
- **NAIL-703 trim:** when a late client would run into the next visit, "Llegó tarde" also offers a shorter service of the same category offered by the same specialist that ends in time (for example Gelish → Express); applying it moves the visit, charges the new service's menu price, caps an unpaid deposit and records the change. Not for services in a bundle.
- Safety: message links fall back to text if the public address is missing, and the new jobs can't stop the rest of the maintenance job.
- Tests: 3 unit tests (smart deposit), 6 integration tests through the routes and the database (smart deposit for short, long and two-at-once visits; reminder text and link; invitar a volver once, not when already booked, listed in Mensajes; waitlist join → cancellation → message → booked; day dots duo/full/closed/open; trim offered and applied), 2 journeys (dots and "Avísame" on a phone, then Mensajes → Lista de espera; the smart deposit setting and its booking text).
- Migration 202701010001_growth rehearsed on a copy of the live menu: gel services → 3 weeks, nothing else changes; smart deposit off.

Checks:
- 46 files, 261 tests in both time zones;
- journeys 44/44;
- accessibility sweep 0, plus the booking dots and the waitlist group: 0;
- page sweep 0;
- security probe 41/41;
- acceptance 36/36;
- upgrade 1.4 → 1.14 8/8;
- lint: 0 errors.

## 1.13.0

1.13.0: the agenda part of the salon's reservation spec (GS, 27 Dec), and Round 6 admin polish.
- **NAIL-303 calendar:** a status strip on each visit (pending, confirmed, arrived, in service, no-show); "Por especialista / Por servicio" switch (manos rose, pies teal, other violet), remembered on the device; the other part of a two-specialist visit lights up when one is pointed at or focused; "Ver limpieza" shows each specialist's cleanup as a hatched tail; "X% ocupado" and "N citas con dos especialistas" for the day.
- **Status steps** in the visit panel: Reservada → Llegó → En servicio → Terminada.
- **NAIL-702 "Quitar este servicio":** takes one service out of a visit after a confirm; its specialist is free at once; the visit's price, end, length, main service and name follow; an unpaid deposit never asks for more than the new total; a history line and a "cita cambiada" message for Mensajes. Refused for the last service (cancel instead) and when it would leave the client waiting between the others.
- **NAIL-703 "Llegó tarde" +10/15/20/30:** checks first without saving: "Todo cabe, terminaría a las …" or the next visits it would run into, each with a specialist who offers that service and is free ("Pasar a Mariana"); then moves. A client who already arrived can still be moved.
- **NAIL-902 drag-and-drop** (computer, day view): drag a visit to another time or specialist; the preview turns green ("Se puede mover") or red with the reason, checked with the server as the pointer rests; after the drop a dialog offers "Mover toda la cita" or "Solo este servicio", each checked first. Phones keep "Reprogramar". Escape cancels.
- **NAIL-603 staff moves:** staff book and move in 5-minute steps with no minimum notice (not more than 15 minutes in the past); clients keep the 30-minute grid and the notice.
- **Round 6, phone:** the agenda's options fold into "Vista y colores" on phones, so the appointments start about 200 px higher; on a computer they stay open.
- The page sweep now skips controls inside a closed fold (nobody can see or reach them).
- Tests: 4 integration tests through the routes and the database (remove a service, chain gap refused, deposit cap, late arrival with a collision and reassign, dry run saves nothing, 5-minute staff moves vs the client grid), 1 journey (stepper, color by service, remove, late +15, mouse drag with the green preview and the confirm dialog).

Checks:
- 44 files, 252 tests in both time zones;
- journeys 42/42;
- accessibility sweep 0, plus the visit panel with "Llegó tarde" open and the move dialog: 0;
- page sweep 0;
- security probe 41/41;
- acceptance 36/36;
- lint: 0 errors.

## 1.12.0

1.12.0: the smart engine from the salon's reservation spec (GS, 27 Dec).
- **NAIL-101** hands + feet together: the visit lasts the longest part; the shorter part's specialist is bookable as soon as she finishes.
- **NAIL-102** late join: another area may start while the first part is under way, also when it makes the visit a little longer, as long as it saves time against one after the other (2 h hands at 10:00 + 1.5 h feet joining at 10:45 = 2 h 15 min, saves 1 h 15 min). Joining inside the zero-extension window keeps the visit as long as its longest part.
- **NAIL-103** one after the other: when nobody can join at a time, the parts follow one another with no wait (also with one specialist, which fixes "manos + pies can't be booked when one specialist is away").
- **NAIL-203 / 601** cleanup per service ("Limpieza después", 0–30 min): the specialist is busy until it ends, the client never sees it; no cleanup between two services of the same client by the same specialist; "la limpieza debe caber antes de que termine el turno" (on by default). The database guard against double booking covers the cleanup (blockedUntil = endAt + cleanup, kept by a trigger).
- **NAIL-201** gap scoring: every time is scored (+10 flush against the day's edges or another visit, −15 for a leftover gap of 40 min or less that no menu service fits in). On a day under 75% full, times that leave such a gap wait under "Más horarios (N)", as long as 3 others stay.
- **NAIL-202** stations: optional pedicure chairs and manicure tables in Configuración; manos during pies are done at the chair (portable kit), the rest of manos needs a table; never more at once than the studio has.
- **NAIL-801** each specialist's own time per service ("Tiempo de cada especialista"), and "Se puede hacer al mismo tiempo que otra zona" (off for acrylics: always one after the other).
- **NAIL-802** order inside an area ("Orden en la cita": Primero (retiro) / Servicio principal / Al final (arte)); a removal and the service after it are done by the same specialist. Existing removals were marked "Primero" by the migration.
- **NAIL-401** time cards: "hasta 12:00 p.m." plus "Ahorras 1 h 30 min" with two specialists, "Uno después de otro" otherwise, and the length when it's longer than usual.
- Already in place before 1.12: database double-booking guard and 5-minute hold (701/401), breaks and closing time (601/602), minimum notice (603).
- Migration 202612310001_smart_engine rehearsed on a copy of the live menu (Retiro de gel and Retiro De color → Primero; nothing else changes until set).
- Tests: 11 planner tests (one per story), 9 integration tests through the routes and the database (late join booked with its cleanup, cleanup refusals including a direct database write, one after the other vs a wait, removal with another specialist refused, acrylics never in parallel, a specialist's own time booked, one chair, the menu and settings screens), updated tests for the new rules; the planner takes ~18 ms per day on a hard case.

Checks:
- 43 files, 248 tests in both time zones;
- journeys 41/41 (the manos + pies card shows "Ahorras 1 h");
- accessibility sweep 0;
- page sweep 0;
- security probe 41/41;
- acceptance 36/36;
- upgrade 1.4 → 1.12 8/8.

## 1.11.1

1.11.1: local search content, and the salon's WhatsApp buttons.
- **Bug (live): every WhatsApp button opened the wrong chat.** The salon's WhatsApp is saved as 10 digits without +52 ("33…"), and wa.me read it as a number in France. A 10-digit number is now a Mexican number: the links get 52 in front, and saving settings stores it as "+52 33 1234 5678". Checked on a copy of the live menu: the buttons now open wa.me/5233….
- **Service pages:** the title says what the service is ("gelish" in Pies → "Gelish para pies en Guadalajara"; names get a capital); the description reads as a sentence; the share card on WhatsApp and social networks names the service (it showed the home page's) and keeps the picture; "Agrega pies / manos en la misma visita" lists only services of the other body area; a "Preguntas frecuentes" block answers price and length, appointments, cancelling and manos + pies, all from the real settings, with matching FAQPage data.
- **Menu page:** its summary and description name what the menu really has ("manicura rusa, gelish, uñas acrílicas, pedicura spa y paquetes de manos y pies"), so they never promise a service that's gone; its share card names the page.
- **Salon data:** the phone in the NailSalon data falls back to the WhatsApp number (with +52) when there is no phone.
- **Sitemap:** no "last modified: now" on every page (Google ignores dates that always say now).
- Audited on a copy of the live menu: every page's structured data parses (NailSalon + FAQPage on home; NailSalon + BreadcrumbList on the menu; Service + FAQPage + BreadcrumbList on each service), canonical links point to the live address, robots.txt keeps admin, API and private client pages out and lists the sitemap; the sitemap lists home, menu, booking and the 10 visible services.

Checks:
- 42 files, 228 tests in both time zones;
- journeys 41/41;
- accessibility sweep 0;
- page sweep 0;
- acceptance 36/36.

## 1.11.0

1.11.0: what a visit does at the same time comes from the body area, not the category.
- **Bug (live, 26 Dec 18:20):** "Manicura rusa con gelish" (Paola) and "Retiro de gel" (Rebeca) were booked both at 13:00 on 31 Dec: two people on the same hands. The planner ran any two different categories at the same time, and at that moment the two services sat in different categories. The new "Additional" category (Retiro De color) would have done the same once shown.
- **Fix:** each category has a body area (migration 202612300001_category_area): Manos (HANDS), Pies (FEET) or Otra zona (OTHER: cabello, pestañas…). Existing ones are read from their names: live Manos → HANDS, pies → FEET, Additional → HANDS. Unknown names are HANDS, which never puts two people on the same hands. A new category guesses its area from its name; Configuración → Categorías has a "Zona" selector on each.
- **Planner and server check:** one part per area (Manos and Pies one part each, however many categories); parts run at the same time with different specialists; inside a part services follow one another, a removal (retiro, remoción) first, the same specialist when she can. The server refuses a hand-made visit with a removal and a manicure at the same time.
- **Agenda:** a visit with two specialists says how they fit: "Juntas con Paola" (same time), "Luego con Paola, 12:15" or "Antes con Rebeca, 11:00". Before, every shared visit said "Juntas", even one after the other. The visit panel lists its services in time order.
- Tests: 4 planner tests (removal in an extras category, Manos + Pies across categories, another area alongside, keys and name guesses), 1 integration test (categories API guesses and saves the area; availability puts the removal first; the server refuses both at once; "Otra zona" may run alongside), the categories journey checks the Zona values.

Checks:
- 42 files, 224 tests in both time zones;
- journeys 41/41;
- accessibility sweep 0;
- page sweep 0;
- acceptance 36/36;
- upgrade 1.4 → 1.11 8/8.

## 1.10.2

1.10.2: bug hunt.
- **Back button in booking (phones):** the Back gesture used to leave the booking page from any step, losing the chosen services and time. Each step forward now has its own history entry: Back goes Tus datos → Horario → Servicio → the previous page, and Forward returns. What she typed is kept. Going back to Servicio lets the held time go (as "Cambiar servicios" always did), so Forward then stays on Horario instead of opening an empty "Tus datos". New journey step.
- **Ended staff session:** the live logs showed an open admin tab polling Mensajes with 401 answers after its 12-hour session ended; the panel kept showing old data and every save failed with a small error. Now the first refused call shows one notice above every section, "Tu sesión terminó… Entrar de nuevo", the count stops polling, and returning to the tab checks at once. New journey step.
- **Agenda on phones:** in narrow columns, "Juntas con …" and "Anticipo pendiente" stay on one line and end in "…" instead of wrapping and cutting each other off.
- **Edge days, new integration tests:**
  - manos + pies with one of the two specialists away: no times that day, never one person on both, the next open day offered (and opened directly with "advance"); manos alone still books;
  - a salon holiday (whole team away): no times, the next open day suggested; a morning off keeps the afternoon;
  - a 100-character name books and is kept whole; longer is refused.
- **Checked and fine, no change:** two clients on the same time (existing concurrency tests), bundles plus an extra service, a 100-character name on every admin screen (no sideways scroll at 390 or 1366 px), and a very slow connection (2 s per request): "Buscando horarios…", "Apartando…" and "Reservando…" show, impatient second taps are ignored, and exactly one visit is booked.

Checks:
- 42 files, 219 tests in both time zones;
- journeys 41/41;
- accessibility sweep 0;
- page sweep 0;
- acceptance 36/36.

## 1.10.1

1.10.1: a smoother booking on phones, and agenda tags that fit.
- **Booking funnel measured on a 390 px phone:** home → booked takes 6 taps and 2 typed fields (Reservar, a service, "Elegir horario", a time, the policy box, the final button). Tapping a time already moves on to "Tus datos", so there was no step to remove. What changed is what each step shows first:
  - A step change scrolls the step list to just under the sticky header, not to the page top. Before, the welcome block filled half the phone screen on "Horario" and the times sat below the fold; now the first row of times is on the first screen.
  - On phones, "Con quién" is one sideways row, so the days and times move up.
  - The jump notice ("Hoy ya no quedan horarios…") shows only on "Horario", not on "Tus datos".
  - The bar button reads "Elige un horario" until a time is held, then "Continuar".
  - The booking welcome no longer repeats "precio exacto" (the promises list says it): "Elige tu servicio, el día y la hora. Toma menos de dos minutos."
- **Times read the Mexican way:** "1:00 p.m." instead of "01:00 p.m." in booking, the visit page, the client's account and the agenda list. Opening hours on the home page read "Lun–Vie 10 a.m.–7 p.m." instead of "10:00–19:00".
- **Agenda:** in visits of an hour or less, tags share one row and the least useful line goes first, so "Anticipo pendiente" is never cut off (the stripes and the dashed border still say "shared" and "deposit pending").

Checks:
- 41 files, 216 tests in both time zones (new checks for the hours format);
- journeys 39/39 (the phone step now checks the step list lands under the header);
- accessibility sweep 0;
- page sweep 0;
- acceptance 36/36;
- Lighthouse on phone settings: home 95, booking 92, servicios 94; accessibility, best practices and SEO 100.

## 1.10.0

1.10.0: a luxury client side, and a color per specialist in the Agenda.
- **Headline font fixed.** Since 1.7.3, headings were showing in the body font (Inter). The font fallback list included "Bodoni 72", and the "72" voided the whole list. Headings now render in Bodoni Moda again, and a test guards the fallback names.
- **"Noir rococó" identity:**
  - Noir header and hero, with champagne-gold buttons and the gold italic accent.
  - A blush arch framed by gold rococo corner flourishes, and an original gold flourish under section titles.
  - A noir promises band, gold prices, a noir bundles card with "Ahorras $X", and gold step numbers.
  - The booking page has a noir welcome with real promises from settings: exact price, the cancellation window, the deposit rule, and "solo con cita".
- **Truthful urgency, from real availability only:**
  - The hero chip says "{servicio}: solo quedan N horarios hoy", or "Hoy ya no hay horarios · mañana quedan M". It is cached for one minute.
  - Days with four or fewer free times say "Solo quedan N horarios este día".
- **Agenda:**
  - Each specialist has her own color (column header, dot and blocks).
  - A visit shared by two specialists shows both colors in stripes, plus "Juntas con {nombre}".
  - The legend names each specialist's color. Status is shown by dashed (deposit pending), faded (done) or struck-through (cancelled) blocks.

Checks:
- 41 files, 216 tests in both time zones;
- journeys 39/39;
- accessibility sweep 0 on 50 screens;
- page sweep 0;
- acceptance 36/36;
- Lighthouse on phone settings: home 94, booking 93, servicios 95; accessibility, best practices and SEO 100.

## 1.9.0

1.9.0: faster reservations, a Mensajes section, and a calendar Agenda.
- **Speed:** the database is in another region from the app, so each database round trip costs about 45 ms on the live site. Fewer trips:
  - related rows load in one query (Prisma relationJoins);
  - settings are kept in memory for 15 s and forgotten on save;
  - checking free times only reads (no write per page view);
  - messages go out after the client already has her answer;
  - one database pool per process;
  - when today is full, the next open day comes back in the same request.
  - Measured on a booking (database statements): free times 16 → 5, hold 23 → 19, booking 54 → 34.
- **Mensajes,** its own section with a waiting count on the tab:
  - "Por enviar" grouped as today, tomorrow, upcoming, cancellations; "Enviados" covers 14 days; search by client.
  - Each card has "Enviar por WhatsApp", "Ya lo envié", "Descartar" and "Ver cita", which opens the visit in the Agenda.
  - Each visit's panel lists the same messages and links to the client's WhatsApp chat.
- **Agenda:**
  - The Día view has one column per specialist with her hours, breaks and time off. Each visit is a block colored by status, and a red line marks the current time.
  - Semana shows seven days, and Lista keeps the filters and search.
  - Tapping an empty time opens "Nueva cita" with that specialist and time.
  - Visits open in a side panel.
  - Cancelled visits that still need a refund stay visible.
- **Nueva cita** (for WhatsApp clients):
  - past clients are found by name or number;
  - services are chips by category;
  - free times for the day, with the tapped time preselected;
  - deposit: ask for it, already paid (with method), or none for this visit;
  - afterwards, "Enviar confirmación por WhatsApp".

Checks:
- 40 files, 215 tests in both time zones (new: deposit choice for team bookings, sent and per-visit messages, one-trip next open day);
- journeys 39/39 (agenda opened from the calendar);
- accessibility sweep 0 on 50 screens (including week, list, new visit and Mensajes);
- page sweep 0;
- security probe 41/41;
- acceptance 36/36 (new: Mensajes section, a message opens its visit, booking a WhatsApp client from the calendar);
- upgrade 8/8.

## 1.8.0

1.8.0: simpler categories, and service selection that leads to a fuller visit.
- **Configuración** has two separate lists: Categorías (Manos, Pies…) and Subcategorías (Gelish, Manicura rusa…). Each list can create, rename, reorder, hide and delete. A subcategory belongs to no category.
- **Servicios:** each service picks a category and, if wanted, a subcategory. A "+ Servicio en …" button sits on each category.
- **Deleting asks first:**
  - deleting a subcategory keeps its services in their category;
  - deleting a category with services asks where to move them;
  - deleting a service with booking history archives it.
- **Booking:**
  - Before anything is chosen, a pointer shows the bundles with their real saving ("Paquetes desde $900 · ahorra hasta $100.50").
  - Once a service is chosen, the bundle that saves the most is offered: switch ("Ahorra $100.50 con el paquete…") or complete ("Agrega Pedicure spa por solo $449.50 más"). It never suggests a second service of a category already in the visit.
  - When another specialist can do a service while the longest part runs, the bar offers "+ Agrega pies sin alargar tu visita", and those services are marked "Sin tiempo extra".
  - "Lo más pedido" marks up to two services with at least 3 real visits in the last 60 days.
  - Services without photos show an illustrated swatch instead of a letter.
- **Migration** tested on an exact copy of the live categories. Clients see the same menu.

Checks:
- 38 files, 209 tests in both time zones (new: two-list categories, archive on delete, bundle offers, most booked);
- journeys 39/39 (new: two lists and delete confirmations; bundle offer; no-extra-time suggestion);
- accessibility sweep 0;
- page sweep 0;
- security probe 41/41;
- acceptance 35/35;
- upgrade 1.4 → 1.8 8/8;
- drift: 23 models, 229 columns, 0 problems.

## 1.7.6

1.7.6 is about local search content and accurate copy:
- **Deposit answer in the FAQ** follows the salon's real rule (for example "anticipo del 30% del total"). It used to say "Algunos servicios lo piden", which has not been true since 1.7.0. It also says plainly when there is no deposit.
- **New FAQ question,** shown when two or more specialists have schedules: "¿Puedo hacerme manos y pies en la misma visita?" It explains that the visit lasts the longest service, not the sum. It also goes into the FAQ data for search engines.
- **Empty gallery:** while it has no photos, it stays out of search results and the sitemap, and the intro no longer says "Toca una foto". It is indexed again with the first photo.

Checks: 36 files, 202 tests in both time zones; journeys 37/37 (gallery steps now check noindex and the sitemap); accessibility sweep 0; page sweep 0; acceptance 35/35.

## 1.7.5

1.7.5 is an accessibility pass over every interactive state, not only first loads:
- A new automated sweep (e2e/a11y_sweep.py, axe-core) checks 40 states on phone and desktop: every public page, each booking step through to the confirmation, and every admin section. Result: 0 rule failures (before: 21 day buttons, the phone booking bar, the 404 heading order, admin headings and one empty table header).
- Day buttons are announced as "sáb 26 de diciembre", starting with what is on screen, so voice control works.
- The phone booking bar is a labelled navigation area; footer headings follow the page outline.
- Each admin section has a page heading for screen readers; the staff table's last column is named "Acciones".
- The acceptance test now waits for the saved "No asistió" status instead of the button text.

Checks: 36 files, 200 tests in both time zones; journeys 37/37; accessibility sweep 0; page sweep 0; acceptance 35/35.

## 1.7.4

1.7.4 is about getting more bookings:
- **Next free time on the home page:** the first screen shows the next real free time for the service clients book most (for example "Próximo horario para gelish con diseño: hoy, 5:00 p.m."). One tap opens booking with that service and day. It is read-only and kept for one minute, so it never slows booking.
- **Bundles on the home page,** with the regular price crossed out.
- **Hours from the team's schedules** ("Lun–Sáb 10:00–19:00") and a "Cómo llegar" map link once the address is complete.
- **Shorter cards on phones:** service cards show as compact rows, so the home page is about 10% shorter to scroll.
- **Booking skips full days:** when today has no times left, booking opens on the first day with times and says so. A day the client picks herself is kept.

Checks: 36 files, 200 tests in both time zones; journeys 37/37 (new: the full-day step); sweep 0 problems; acceptance 35/35.

## 1.7.3

1.7.3 is about speed and accessibility on phones. Fonts are preloaded with size-matched fallbacks, and the accent italic loads only when used. Footer text now has enough contrast, and the logo link's spoken name matches its visible text.

Lighthouse on phone settings (production build, before → after):

| Page | Performance | Accessibility | First paint |
| --- | --- | --- | --- |
| Home | 88 → 91 | 96 → 100 | 2.0 s → 1.0 s |
| Booking | 89 → 98 | 96 → 100 | 1.7 s → 0.9 s |
| Servicios | 97 → 98 | 95 → 100 | 1.7 s → 1.0 s |
| Galería | (new) 94 | 100 | 0.9 s |

Best practices and SEO: 100 on every page. Checks: journeys 36/36, sweep 0 problems, acceptance 35/35.

## 1.7.2

1.7.2 adds search engine foundations for Guadalajara: a "Servicios y precios" page and one page per service (title, description, price, time, photos, who does it, bundles, one-tap booking), a sitemap, the sitemap in robots.txt, a canonical address per page, a share image for WhatsApp and social networks, and structured data built from real settings (NailSalon with opening hours from the team's schedules, price range, services with prices, breadcrumbs, Service per page). Checks: 36 files, 199 tests in both time zones; journeys 36/36; sweep 0 problems (now also /servicios, a service page, sitemap and robots); acceptance 35/35.

## 1.7.1

1.7.1 fixes one display detail found on the live site: on computers the two notes under "Tu visita" (parts done at the same time, and the expected deposit) now show. Everything below still applies.

## 1.7.0

## What changed

- **Manos and Pies at the same time.** Services of different main categories are done together by two specialists. The visit lasts as long as its longest part: manos 3 h + pies 2 h is a 3 h visit, not 5 h. If one specialist is finishing another client, her part can start a little later as long as it ends within that time. Services of the same category (retiro + gelish) follow one another with the same specialist when possible. A time is never offered that would need one person for two things at once.
- **Times that fit.** Only start times where the whole visit fits in someone's hours are listed, and each shows its end time ("10:00 a.m. · hasta 11:15 a.m."). The review shows who does each part and when.
- **Bundles.** In Servicios, a bundle has a name, its services, its own price and an optional description. Clients see a Paquetes tab with the regular price crossed out; the bundle price is shared across its services on the booking.
- **Simple service form.** Name, category, price, time (a list in 15-minute steps), a short description and photos. Categories and subcategories are created only in Configuración; Servicios just picks from them. A service can sit directly in a category. The whole team does a new service.
- **One deposit rule.** Configuración: no deposit, a percentage of the visit total (rounded up to $10), or a fixed amount per visit.
- **Shared visits** show both specialists' names in the agenda ("Ana y Bea") instead of "Equipo del salón".
- Long links in "Mensajes por enviar" no longer push the phone screen sideways.

## Results

| Check | Result |
| --- | --- |
| Code tests (unit and PostgreSQL), database session in UTC and in Mexico City time | 35 files, 195 tests: 195 passed, 0 skipped, each |
| New planner tests: 3 h + 2 h = 3 h with two specialists, staggered start, same-category sequence, never one person twice, preference, bundle prices, deposit rule | included above |
| Upgrade check: 1.4 data → 1.5 → 1.6 → 1.7 | 8/8; old deposits become a 35 % rule on that data; schema matches with no extra columns; the new tables are closed to Supabase's public API |
| Browser journeys (production build) | 36/36, including categories in Configuración, the six-field service form, a bundle created and booked at $900, Manos + Pies booked together (one start time, two specialists, 75 min) |
| Page sweep: every page and staff section at 320, 390 and 1366 px | 0 problems |
| Security probe | 41/41 (bundles added to the routes a specialist cannot change) |
| First-day acceptance on an empty production-like database with the live settings | 35/35 |
| TypeScript / ESLint / unused code (knip) | 0 errors / 0 errors, 11 deliberate `<img>` warnings / only `scripts/scheduler.mjs`, which `start.sh` starts |

## Not tested here

- A real upload to Supabase Storage (this workspace cannot reach it).
- Real WhatsApp sending through Meta: not set up yet.

---

# Test report — Black Rococó 1.6.0

## What changed

- **Screens fit every size.** On laptops and landscape tablets the time step stretched the page sideways (a 1.5 bug in the visit bar). Fixed, and checked at 320, 390, 768, 1024, 1366, 1440 and 1920 px. On computers the visit summary now sits beside the menu, and the details step shows the summary beside the form.
- **Simpler service choice.** The menu opens straight on the services, with a tab per category. Each service is one row: photo, name, short description, time, price and a round + that turns into ✓. Tap the photo to see all its photos full screen (swipe, or arrows on a computer). Big photos no longer fill the screen.
- **Booking.** Choosing a time goes straight to her details. Email and note are folded away as optional. "Cambiar horario" sits on the summary. With no specialist preference each time appears once.
- **No leftover booking.** After booking, the browser's Back button no longer brings back the filled-in form with the service already chosen.
- **Team.** A weekly calendar: tick the days she works, set from and to, add a lunch break with one tap, or copy one day's hours to every working day. Services are tap-to-select chips with "Elegir todos".
- **Galería.** A new admin section to upload up to 60 photos from the phone, order and delete them; a public Galería tab with full-screen viewing; the first photos also show on the home page.
- **Instagram and WhatsApp.** Instagram is set in Configuración (pasted as @handle or link) and shown in the Galería and footer. A floating WhatsApp button opens four ready-made messages (book, prices and designs, change or cancel, another question). Configuración now refuses a WhatsApp number without the country code, so the button always works.

## Results

| Check | Result |
| --- | --- |
| Code tests (unit and PostgreSQL), database session in UTC and in Mexico City time | 34 files, 180 tests: 180 passed, 0 skipped, each |
| Upgrade check: 1.4 data → 1.5 → 1.6 | 7/7; schema matches with no extra columns; the new table is closed to Supabase's public API |
| Browser journeys (production build) | 33/33, including Back after booking, laptop and tablet layouts, the WhatsApp menu, the gallery viewer and the team calendar |
| Page sweep: every page and staff section at 320, 390 and 1366 px | 0 problems |
| Security probe | 41/41 |
| First-day acceptance on an empty production-like database with the live settings | 34/34 |
| TypeScript / ESLint / unused code (knip) | 0 errors / 0 errors, 10 deliberate `<img>` warnings / nothing unused |

## Not tested here

- A real upload to Supabase Storage (this workspace cannot reach it): the storage calls are tested with a stand-in that checks the address, headers and file paths.
- Real WhatsApp sending through Meta: not set up yet.

---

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
