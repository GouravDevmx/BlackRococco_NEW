# Mi cuenta

Every client can book without an account: her confirmation carries a private link, and **Mi cita** finds a booking by reference and phone.

**Mi cuenta** is the optional extra for regular clients. It appears in the menu only once login codes can reach clients by WhatsApp on their own (`NOTIFICATION_PROVIDER=whatsapp` with the login template set; see `NOTIFICATIONS.md`). Until then the page says it is coming soon.

## What she gets

She types her name, WhatsApp number and (optionally) her birthday, receives a 6-digit code by WhatsApp, and her account is ready. No password.

- Nothing is saved until the code is confirmed, so nobody can register someone else's number.
- If that number already booked as a guest, her earlier visits are linked to the account.
- **Próximas citas**, with a two-step cancel.
- **Historial**, with "Reservar de nuevo".
- **Tus datos**: name, birthday and allergies. Allergies show in the agenda before her service.

## Security

- A code locks after 6 wrong tries; at most 5 codes per number every 15 minutes, from any device or network.
- An unknown number gets the same answer as a known one, so the form cannot be used to find clients.
- "Cerrar sesión" ends the session on every device.
