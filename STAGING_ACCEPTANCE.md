# Staging acceptance — Black Rococó 1.4.1

This is the go-live record for BR-07. Every check below must be done on staging, with the real configuration clients will rely on, before bookings open.

**Status: not started.** Nothing here has been run yet. The local and CI results in `TEST_REPORT.md` use synthetic data with console messages and manual payments. They do not count as staging evidence.

## How to fill this in

- One row per check. Write the environment (for example `staging.blackrococo…`), the commit SHA, the date, who did it, the outcome and any blocker.
- **Outcome** is one of: `Passed`, `Failed`, `Blocked` (credentials or access missing), `N/A` (the integration is switched off on purpose).
- Keep the evidence named in each row: a screenshot, the message as it arrived, the payment or refund ID, the calendar entry. Put the files in the shared release folder and give the file name in the row.
- Use only staging accounts, a test WhatsApp number or inbox, a test calendar and Mercado Pago sandbox credentials. No real client data.
- A check marked `Blocked` stops go-live until it is done. `N/A` does not, as long as the integration really is off in production too.

Release details:

| Field | Value |
| --- | --- |
| Environment | |
| Commit | |
| Payment mode in production (`manual` or `mercadopago`) | |
| Message channel in production (WhatsApp, email or both) | |
| Calendar sync on? | |
| Gallery uploads (Cloudinary) on? | |
| Signed off by | |

## 1. Studio configuration

| # | Check | Evidence to keep | Date | Actor | Outcome | Blocker / notes |
| --- | --- | --- | --- | --- | --- | --- |
| 1.1 | WhatsApp, phone, Instagram and address shown on the site are the studio's real ones, and "Cambiar horario" opens a chat with the studio | Screenshot of footer and appointment page | | | Not run | |
| 1.2 | Cancellation cutoff is the agreed one and the wording on the home page, booking form and appointment page matches it | Screenshots | | | Not run | |
| 1.3 | Every published service has the approved price, deposit and duration | Export or screenshot of Catálogo | | | Not run | |
| 1.4 | Technician schedules and days off match the real roster for the next two weeks | Screenshot of Equipo | | | Not run | |
| 1.5 | Home page copy, FAQ and gallery images are approved by the owner | Owner's written OK | | | Not run | |

## 2. Booking on a phone

| # | Check | Evidence to keep | Date | Actor | Outcome | Blocker / notes |
| --- | --- | --- | --- | --- | --- | --- |
| 2.1 | Guest books a service with a deposit: the total, deposit and balance shown before confirming are the ones saved | Screenshots before and after confirming; reference | | | Not run | |
| 2.2 | The same booking shows "Reserva recibida" with the amount and deadline, then "Cita confirmada" once the deposit is validated | Screenshots of both states | | | Not run | |
| 2.3 | Registered client books and the profile shows the next appointment | Screenshots | | | Not run | |
| 2.4 | A service with no deposit confirms straight away | Screenshot; reference | | | Not run | |
| 2.5 | A discount that brings the total below the listed deposit lowers the deposit to the total | Screenshot of the summary; reference | | | Not run | |
| 2.6 | On a real iPhone (Safari): choose a time, change it quickly to another, book. The summary, the appointment page and the agenda all show the second time | Screenshots of the summary and appointment page | | | Not run | |
| 2.7 | Same as 2.6 on a real Android phone (Chrome), with the keyboard open while filling in your details: nothing covers the policy text, checkbox or button | Screenshots | | | Not run | |

## 3. Messages (the channel actually enabled)

Mark the rows for a channel that is switched off as `N/A`.

| # | Check | Evidence to keep | Date | Actor | Outcome | Blocker / notes |
| --- | --- | --- | --- | --- | --- | --- |
| 3.1 | Login code arrives on the test number or inbox within a minute | Screenshot of the message (code may be blurred) | | | Not run | |
| 3.2 | "Reserva recibida" and "Cita confirmada" messages arrive with the right time and reference | Screenshots | | | Not run | |
| 3.3 | Reminder arrives at the configured time before the visit | Screenshot with timestamp | | | Not run | |
| 3.4 | Cancellation message arrives | Screenshot | | | Not run | |
| 3.5 | With the provider token deliberately wrong, staff see the failure in **Mensajes**, can read the reason, fix the token and retry, and the client gets one message | Screenshots of Mensajes before and after; the message received | | | Not run | |
| 3.6 | Railway database session time zone checked (`SHOW timezone;`) and recorded; reminders still go out on time either way | Query output | | | Not run | |

## 4. Payments (the mode actually enabled)

| # | Check | Evidence to keep | Date | Actor | Outcome | Blocker / notes |
| --- | --- | --- | --- | --- | --- | --- |
| 4.1 | Manual mode: front desk confirms a transfer and the client's page changes to confirmed | Screenshots; audit entry | | | Not run | |
| 4.2 | Manual mode: cancelling a paid visit shows "reembolso pendiente"; front desk records the refund and the client sees it as refunded | Screenshots; refund reference | | | Not run | |
| 4.3 | Mercado Pago: sandbox payment approved, webhook received, visit confirmed once | Sandbox payment ID; screenshot | | | Not run | |
| 4.4 | Mercado Pago: payment rejected or abandoned, client can retry before the deadline | Sandbox payment ID; screenshot | | | Not run | |
| 4.5 | Mercado Pago: cancelling a paid visit issues or records the refund | Sandbox refund ID | | | Not run | |

## 5. Calendar and gallery (if enabled)

| # | Check | Evidence to keep | Date | Actor | Outcome | Blocker / notes |
| --- | --- | --- | --- | --- | --- | --- |
| 5.1 | A confirmed visit creates an entry on the test calendar; a staff reschedule moves it; a cancellation removes it | Screenshots of the calendar | | | Not run | |
| 5.2 | An approved gallery image uploads and appears on the home page | Screenshot | | | Not run | |
| 5.3 | With uploads switched off, staff see a clear message instead of an error | Screenshot | | | Not run | |

## 6. Expiry and changes

| # | Check | Evidence to keep | Date | Actor | Outcome | Blocker / notes |
| --- | --- | --- | --- | --- | --- | --- |
| 6.1 | A booking left unpaid past its deadline expires: the time becomes bookable again and the client's page says so | Screenshots; reference | | | Not run | |
| 6.2 | A coupon, points or package credit used on that expired booking comes back exactly once | Screenshot of the client's benefits before and after | | | Not run | |
| 6.3 | Client cancels online before the cutoff; after the cutoff she is told to contact the studio | Screenshots | | | Not run | |
| 6.4 | Staff reschedule a visit; the client receives the change and her link shows the new time | Screenshots; message | | | Not run | |

## Sign-off

Go-live needs every row `Passed` or `N/A`. Record any accepted exception here with the owner's name and the date.

| Exception | Accepted by | Date |
| --- | --- | --- |
| | | |
