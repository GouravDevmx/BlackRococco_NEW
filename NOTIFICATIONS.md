# Client messages

Every booking event queues one WhatsApp message for the client: booking received, confirmed, deposit received, rescheduled, cancelled, and a reminder the day before. `NOTIFICATION_PROVIDER` decides how it leaves the studio.

## `app` (today)

Nothing is sent automatically. Each message waits in **Agenda › Mensajes por enviar**, visible to the owner, managers and front desk (not specialists):

- **Enviar por WhatsApp** opens WhatsApp (phone or WhatsApp Web) with the client's number and the text ready. Send it there.
- **Ya lo envié** (appears after opening WhatsApp) takes it off the list.
- **Descartar** removes a message that is not needed.

A message leaves the list by itself when it no longer applies: for example "Reserva recibida" once the deposit is confirmed, or any message once the visit has passed. Only the last 14 days are shown.

The first message of each booking carries the client's private link, so she can always open, check or cancel her visit without an account.

"Mi cuenta" stays hidden in this mode: it needs login codes that arrive on their own.

## `whatsapp` (after Meta approves the WhatsApp Business API)

Messages go out automatically through the WhatsApp Cloud API, and "Mi cuenta" appears once the login template is set. Set `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_GRAPH_VERSION` and one approved template per message (Spanish, `WHATSAPP_TEMPLATE_LANGUAGE=es_MX`). The body parameters, in order:

| Variable | Message | Parameters |
| --- | --- | --- |
| `WHATSAPP_TEMPLATE_BOOKING_RECEIVED` | Reserva recibida | {{1}} first name, {{2}} reference, {{3}} services, {{4}} date and time, {{5}} link to the booking |
| `WHATSAPP_TEMPLATE_BOOKING_CONFIRMED` | Cita confirmada | {{1}} first name, {{2}} reference, {{3}} services, {{4}} specialist, {{5}} date and time, {{6}} link to the booking |
| `WHATSAPP_TEMPLATE_PAYMENT_RECEIVED` | Anticipo recibido | {{1}} first name, {{2}} reference, {{3}} services, {{4}} date and time |
| `WHATSAPP_TEMPLATE_BOOKING_RESCHEDULED` | Cita cambiada | {{1}} first name, {{2}} reference, {{3}} services, {{4}} specialist, {{5}} date and time |
| `WHATSAPP_TEMPLATE_REMINDER` | Recordatorio (asks to reply «Sí»; 1.14) | {{1}} first name, {{2}} services, {{3}} specialist, {{4}} date and time, {{5}} link to the booking |
| `WHATSAPP_TEMPLATE_REBOOK_REMINDER` | Invitar a volver (1.14) | {{1}} first name, {{2}} time since the visit ("3 semanas"), {{3}} service, {{4}} booking link with the service chosen |
| `WHATSAPP_TEMPLATE_WAITLIST_OPENING` | Se liberó un horario (1.14) | {{1}} first name, {{2}} day, {{3}} time, {{4}} services, {{5}} booking link for that day |
| `WHATSAPP_TEMPLATE_BOOKING_CANCELLED` | Cita cancelada | {{1}} first name, {{2}} reference, {{3}} services, {{4}} date and time |
| `WHATSAPP_TEMPLATE_CUSTOMER_LOGIN_CODE` | Código de acceso | Meta "authentication" template: {{1}} the code, plus the copy-code button (`WHATSAPP_LOGIN_CODE_BUTTON=true`) |

If an automatic message cannot be delivered and needs a person (rejected, or unknown whether it arrived), it also appears in **Mensajes por enviar**, marked "No salió automáticamente", so staff can send it by hand.

## Retries

| What happened | What the worker does |
| --- | --- |
| Provider error 5xx, network error, or "too many requests" | Retries after 2, 4, 8 … minutes, capped at 6 hours; at most 8 attempts |
| Channel not fully configured | Retries the same way, so messages go out once it is |
| Provider rejects the message (other 4xx) | Stops; shown to staff |
| Timeout or a send cut off mid-way | Stops: the message may have arrived. Shown to staff |
| Login code older than its validity | Never sent late; the client asks for a new one |

Claims are atomic (`FOR UPDATE SKIP LOCKED`), so overlapping runs never send a message twice. Rows keep only a safe reason; message text, codes, phone numbers and credentials never go into the server log.

## `console`

Prints messages in the server log. For development and tests only.

## Time

Message times are stored as UTC and compared with `utcTimestamp()` (`lib/sql-time.ts`), so they are due at the right moment whatever the database session time zone. Reminders are chosen in the salon's time zone.
