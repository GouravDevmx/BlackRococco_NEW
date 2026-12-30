# Putting Black Rococó online

Three services, all used from a web browser:

- **GitHub** keeps the code. Railway builds the app from it.
- **Supabase** keeps the data (clients, appointments, payments).
- **Railway** runs the website and connects to Supabase.

Nothing needs to be installed on your computer. Allow about 45 minutes the first time.

**Costs** (check the pricing pages, they change):
- Railway Hobby is $5 a month and includes $5 of usage. A salon this size usually stays within it or a little above.
- Supabase Free is $0 for up to 500 MB of data. It has no automatic backups, so set up step 7. Supabase Pro ($25 a month) adds daily backups you can restore with one click.
- GitHub is free.

---

## 1. Put the code on GitHub

1. Sign in at github.com and create a **New repository**: name `blackrococo`, **Private**, no README. Leave it empty.
2. Get the code into it, either way:
   - **Easiest:** in Claude, open Settings › Connectors and connect GitHub with access to `blackrococo`. Then tell Claude the repository name, and Claude pushes the code with its full history.
   - **By hand:** unzip the release and use **Add file › Upload files** on the repository page. GitHub takes 100 files per upload, so go folder by folder. Make sure the hidden files go up too (`.github`, `.dockerignore`, `.env.example`, `.gitignore`); on a Mac, press Cmd + Shift + . in Finder to see them.

## 2. Create the database in Supabase

1. Sign in at supabase.com › **New project**.
2. Name: `blackrococo`. Region: **East US (North Virginia)**. It sits next to the Railway region chosen in step 4, which keeps pages fast.
3. **Database password:** press *Generate a password*, then copy it somewhere safe (a password manager). You need it in step 3. If it contains symbols, the helper page (below) handles them.
4. If you are offered "Enable Data API", you can switch it off; the app doesn't use it. Either way, the app locks its tables away from that API when it first starts.
5. Create the project and wait until it says it's ready (one or two minutes).

## 3. Copy the database address

1. In the project, press **Connect** (top of the page).
2. Choose **Session pooler**, *not* Transaction pooler and *not* Direct connection.
3. Copy the URI. It looks like this:
   `postgresql://postgres.abcdefghijklmnop:[YOUR-PASSWORD]@aws-0-us-east-1.pooler.supabase.com:5432/postgres`
4. It must end in `:5432/postgres`, and `[YOUR-PASSWORD]` must be replaced by the password from step 2. The helper page does this for you and gets special characters right.

## 4. Create the app in Railway

1. Sign in at railway.com with your GitHub account.
2. **New Project › Deploy from GitHub repo › blackrococo.** If Railway can't see it, use *Configure GitHub App* and give it access to that repository.
3. The first build starts by itself and will stop with *"CANNOT START - missing variables"*. That is expected; the settings aren't there yet.
4. Open the service › **Variables › Raw Editor**. Paste the block from the helper page and press **Update Variables**. If you fill it in by hand instead, the variables are listed at the end of this guide.
5. Service › **Settings**:
   - **Region:** US East (Virginia).
   - **Networking › Generate Domain.** If it asks for a port, enter `3000`. You get an address like `blackrococo-production.up.railway.app`. The app picks it up by itself, so you don't need to copy it anywhere.
6. Railway shows the changes as pending: press **Deploy**. Then open **Deployments › View logs**. A good start looks like this:
   ```
   start.sh: public address https://blackrococo-production.up.railway.app (Railway domain)
   ... migrations applied ...
   ✓ Ready
   scheduler: /api/cron/notifications ok
   scheduler: /api/cron/maintenance ok
   ```
7. Open `https://<your address>/api/health`. It should say `"ok":true`.

## 5. First sign-in and setup

1. Go to `https://<your address>/admin/setup`. Enter your name, email and a strong password, plus the **setup token** (the `ADMIN_BOOTSTRAP_TOKEN` value). This creates the owner account and only works once.
2. In the staff area:
   - **Configuración:** the categories of your menu (for example *Manos* and *Pies*; subcategories are optional), salon name, address, WhatsApp with +52 (the floating WhatsApp button needs it), Instagram, the deposit rule (none, a percentage or a fixed amount per visit), deposit instructions, cancellation hours, deposit hold time.
   - **Servicios:** each service with name, category, price, time, a short description and up to 6 photos; the whole team does a new service unless you untick someone in Equipo. **Paquetes** are services sold together at their own price (for example *Manos y pies*).
   - **Equipo:** each specialist. She starts with Monday–Saturday 10:00–19:00 and every service ticked; untick days, change hours or add a lunch break with one tap. A service only shows to clients once someone with hours performs it; Servicios warns you otherwise.
   - **Galería:** photos of your work (up to 60). They appear in the Galería tab of the site and on the home page.
3. From your phone, book a visit as a client would. Then confirm the transfer in the agenda and cancel it again.

The site starts with no demo data: what you add here is what clients see.

## 6. Before you tell clients

- **Transfer details:** put them in `MANUAL_PAYMENT_INSTRUCTIONS` (Variables), for example the bank, CLABE and account name. Clients see this text when a deposit is due.
- **Backups:** set up step 7, or upgrade Supabase to Pro.
- **Your own domain** (optional), for example `reservas.blackrococo.mx`:
  1. Railway › Settings › Networking › **Custom Domain**.
  2. Add the record it shows at your domain provider.
  3. Add the variable `APP_URL=https://reservas.blackrococo.mx`.
- **Photos:** connect them with step 6b.

What works from day one without extra accounts: online booking with exact prices, deposits paid by transfer and confirmed by staff, the client's appointment page and cancellation, the staff area, and client messages (confirmations, reminders) waiting in **Agenda › Mensajes por enviar**, each sent from the studio's WhatsApp with one tap.

What needs its own setup first:
- **Service photos:** step 6b.
- **Automatic WhatsApp messages and "Mi cuenta"** (login codes by WhatsApp): once Meta's WhatsApp Business API is approved. See `NOTIFICATIONS.md` and `CLIENT_ACCOUNTS.md`. Until then "Mi cuenta" stays hidden and clients use "Mi cita".

## 6b. Service photos

Photos are kept in Supabase Storage, in a public folder (a "bucket") called `service-photos`.

1. Supabase › **SQL Editor** › run:
   ```sql
   insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
   values ('service-photos', 'service-photos', true, 3145728, '{image/jpeg,image/png,image/webp}')
   on conflict (id) do nothing;
   ```
2. Supabase › **Project Settings › API Keys › Secret keys**: create or reveal a secret key and copy it.
3. Railway › Variables: add `SUPABASE_URL` (`https://<project-ref>.supabase.co`) and `SUPABASE_SECRET_KEY` (the key). Paste the key only there: never in a chat, an email or the code.
4. After the deploy, Servicios › **Editar** a service › **Agregar fotos**, and **Galería › Agregar fotos**. Photos taken with the phone are made smaller before they upload.

## 6c. Google Calendar (optional)

Confirmed citas can appear in the salon's Google Calendar by themselves: added when confirmed, moved when they move, removed when cancelled (within about a minute). One-time setup, about 10 minutes, all in the browser:

1. Open [console.cloud.google.com](https://console.cloud.google.com) with the salon's Google account and create a project (for example "Black Rococo Reservas").
2. **APIs & Services → Library**, search **Google Calendar API**, open it and press **Enable**.
3. **IAM & Admin → Service accounts → Create service account**. Name it `reservas`, skip the optional steps, press **Done**.
4. Open the new account → **Keys → Add key → Create new key → JSON**. A file downloads.
5. In Railway → your service → **Variables**, add `GOOGLE_SERVICE_ACCOUNT_JSON` and paste everything in that file. Railway redeploys.
6. In [calendar.google.com](https://calendar.google.com) → **Settings** → your calendar → **Share with specific people** → add the service account's e-mail (Admin › Configuración shows it) with **Make changes to events**.
7. In Admin › Configuración › **Google Calendar del salón**, type the calendar's e-mail (your Gmail address for your main calendar, or the calendar ID from "Integrate calendar"), press **Guardar configuración**, then **Probar conexión**.

The key is a password: keep it only in Railway. To stop, delete the variable or remove the share.

## 7. Backups (free option)

1. In GitHub, open the repository › **Settings › Secrets and variables › Actions › New repository secret**, and add two secrets:
   - `BACKUP_DATABASE_URL`: the same Session pooler address the app uses.
   - `BACKUP_PASSPHRASE`: a long phrase you will not forget. **Without it a backup cannot be opened.** Keep it in your password manager.
2. **Actions › Database backup › Run workflow** to try it. After that it runs every night at 3:17 (Mexico City).
3. Each run keeps an encrypted copy for 30 days, downloadable from that run's page.

**Restoring** needs someone technical:
1. Decrypt the copy: `gpg --decrypt blackrococo-DATE.dump.gpg > data.dump`.
2. In the target Supabase project, run `create extension if not exists btree_gist;`.
3. Restore: `pg_restore --no-owner --no-privileges -d "<session pooler address>" data.dump`.
4. In the Supabase SQL editor, run the contents of `prisma/migrations/202612160001_supabase_api_lockdown/migration.sql` again.

## Updating the app later

Push the new code to GitHub. Railway builds and deploys it, and database changes are applied at start-up. If a deploy fails, Railway keeps the previous version running.

## When something goes wrong

Look at Railway › Deployments › **View logs**. The app explains most problems itself:

| The log says | What to do |
| --- | --- |
| `CANNOT START - missing variables: …` | Add those variables (step 4). |
| `… shorter than 32 characters` | Use the helper page to make new random values. |
| `still contains the [YOUR-PASSWORD] placeholder` | Put the Supabase password into DATABASE_URL (step 3). |
| `uses Supabase's transaction pooler (port 6543)` | Copy the **Session pooler** address instead (port 5432). |
| `could not apply database migrations after 5 attempts` | Wrong password, wrong address, or the Supabase project is paused. Supabase › Project › *Resume* if paused, then **Redeploy** in Railway. |
| `Max client connections reached` | Add `DB_POOL_SIZE=3`. |
| Booking shows "Solicitud rechazada" | `APP_URL` doesn't match the address in the browser. Fix it, or delete it to use the Railway address. |
| `scheduler: … failed` | Usually the database was briefly unreachable. It keeps retrying and logs when it's working again. |

A free Supabase project is paused after a week without database activity. The app's background jobs query the database every few minutes, so this only happens if the Railway service is stopped.

## Test site: try changes before they go live

| | Live site | Test site |
| --- | --- | --- |
| Git branch | `main` | `testing` |
| Railway service | BlackRococco_NEW | BlackRococco-TEST |
| Database | Supabase | Railway Postgres (`Postgres`) |

1. Every change goes to `testing` first. Railway publishes it on the test site by itself.
2. Check it there. A red strip at the top says it is the test site, and its citas are not real.
3. When it is right, merge `testing` into `main` (a pull request on GitHub). Railway then publishes the live site, and database changes run at start-up on each side.
4. An urgent fix made on `main` is merged back into `testing` straight away, so the two never drift apart.

The test site is marked by `APP_STAGE=test`; the live site must not have that variable. With it, Google is told not to list the site, an empty database starts with `scripts/test-data.sql` (menu, prices and hours, no clients), and the app refuses to start on a Supabase address. Test logins are separate: create yours at `/admin/setup` with the test service's own `ADMIN_BOOTSTRAP_TOKEN`.

## Variables

The helper page builds these for you. By hand:

| Name | Value |
| --- | --- |
| `DATABASE_URL` | Session pooler address with your password (step 3). |
| `SESSION_SECRET`, `RATE_LIMIT_SALT`, `CRON_SECRET` | Each a different random string of 32+ letters and numbers. |
| `ADMIN_BOOTSTRAP_TOKEN` | Random 32+ characters. You type it once at /admin/setup. |
| `PORT` | `3000` |
| `SALON_NAME`, `SALON_ADDRESS`, `SALON_PHONE`, `SALON_WHATSAPP`, `SALON_INSTAGRAM` | Starting values; editable later in Configuración. |
| `SALON_TIMEZONE`, `SALON_CURRENCY`, `SALON_LOCALE` | `America/Mexico_City`, `MXN`, `es-MX` |
| `MANUAL_PAYMENT_INSTRUCTIONS` | Your transfer details. |
| `NOTIFICATION_PROVIDER` | `app` (staff send messages from the agenda) until the WhatsApp API is set up, then `whatsapp`. |
| `SUPABASE_URL`, `SUPABASE_SECRET_KEY` | For service photos (step 6b). |
| `GOOGLE_SITE_VERIFICATION` | Optional: the code from Google Search Console's "HTML tag" check (paste the tag or just its content value). |
| `GOOGLE_SERVICE_ACCOUNT_JSON` | Optional: the JSON key that lets the app add confirmed citas to your Google Calendar (step 6c). |
| `APP_URL` | Only with your own domain, for example `https://reservas.blackrococo.mx`. |
| `DB_POOL_SIZE` | Optional; default 5. |

Optional switches:
- `RUN_SCHEDULER=false` stops the built-in background jobs.
- `MIGRATE_ON_START=false` stops database changes from being applied at start-up.

Leave both as they are unless someone technical asks you to change them.
