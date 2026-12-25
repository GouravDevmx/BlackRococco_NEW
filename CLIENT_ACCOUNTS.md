# Client accounts, coupons and visit photos (1.2.0, hardened in 1.2.1)

## What clients get

A client opens **Mi cuenta**, chooses **Crear cuenta**, and types her name, WhatsApp number and (optionally) her birthday. She receives a 6-digit code by WhatsApp, types it, and her account is ready. No password.

- Nothing is saved until the code is confirmed, so nobody can register someone else's number.
- If that number already booked as a guest, the existing history is linked to the new account.
- Logging in later works the same way: number, then code.

Her profile has five tabs:

- **Resumen**: next appointment (add to calendar, cancel), gifts waiting, latest photos, and a nudge to finish her profile.
- **Citas**: upcoming visits and history, with "Repetir" on completed visits.
- **Fotos**: the finished-work photos the team uploaded after each visit.
- **Beneficios**: coupons, points, packages and memberships.
- **Mi perfil**: name, birthday, allergies, and her drink for the visit.

The birthday can be set once by the client. After that only the salon can change it, so the yearly gift can't be claimed repeatedly.

## What the team does

**Admin → Cupones y bebidas**
- Create a **Bienvenida** coupon. Every new account receives it automatically.
- Create a **Cumpleaños** coupon. Each client receives it at the start of her birthday month, with a WhatsApp message.
- Create **Regalo del estudio** coupons to hand out personally.
- Create **Código promocional** coupons (for example NAVIDAD15). Anyone can type the code when booking, once per client, with an optional total limit.
- Pausing a coupon stops new ones from being given; coupons already in clients' accounts stay valid.
- Add the **drinks menu** clients choose from.

**Admin → Clientes**: each client shows her birthday, drink, allergies, account status and coupons. "Regalar" gives her a coupon and sends a WhatsApp notice; "Retirar" takes back an unused one.

**Admin → Agenda**: the visit panel shows allergies in red, plus the drink and birthday, before the service starts. "Fotos del resultado" uploads photos from the phone camera; they appear in the client's album right away.

## How discounts combine

Package or membership first, then the coupon, then loyalty points. One coupon per visit. If a visit is cancelled, or expires without its deposit, the coupon goes back to the client's account along with any points and package credits.

## Setup before launch

1. **Deploy** this version. The database update runs automatically when the container starts.
2. **WhatsApp Cloud API** (Meta Business account, verified number). Set `WHATSAPP_ACCESS_TOKEN` and `WHATSAPP_PHONE_NUMBER_ID`.
3. **Login code template**: in Meta, create an *Authentication* template with a "Copy code" button, Spanish (Mexico). Put its name in `WHATSAPP_TEMPLATE_CUSTOMER_LOGIN_CODE`. Keep `WHATSAPP_LOGIN_CODE_BUTTON="true"`.
4. **Coupon template**: create a *Marketing* or *Utility* template with four variables, for example:
   "Hola {{1}}, tienes un regalo en Black Rococó: {{2}}. Válido hasta: {{3}}. Ve tus cupones en {{4}}"
   Put its name in `WHATSAPP_TEMPLATE_COUPON_AVAILABLE`.
5. Set `CUSTOMER_AUTH_CHANNEL="whatsapp"` and `NOTIFICATION_PROVIDER="whatsapp"`.
6. Make sure the **maintenance job** (`/api/cron/maintenance`) runs at least once a day; it sends birthday coupons.
7. **Cloudinary** must be configured for visit photo uploads (same settings as the gallery).
8. In the admin, create the welcome and birthday coupons and the drinks menu.

Until step 3 is approved by Meta, new clients cannot receive codes in production. For testing on a computer, leave `CUSTOMER_AUTH_CHANNEL="console"`: the code then appears in the server logs.

## Tested

See `TEST_REPORT.md`: 72 code tests and a 22-step browser journey pass against a real PostgreSQL database and the production build.

## Security behaviour (1.2.1)

- A login code locks after 6 wrong tries; the client asks for a new one.
- At most 5 codes per phone number every 15 minutes, whatever device or network they come from.
- "Cerrar sesión" ends the session on every device. Changing or resetting a staff password, deactivating a staff account or changing a role does the same for that person.
- Gifts from "Regalar" are sent once even if the button is clicked twice.
