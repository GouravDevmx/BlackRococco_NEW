"""
End-to-end journeys for Black Rococó, run in a real browser against a running app.

    BASE_URL=http://localhost:3100 DB_URL=postgresql://... ADMIN_BOOTSTRAP_TOKEN=... \
    python3 e2e/journeys.py --shots ./e2e-shots

The app must run with CUSTOMER_AUTH_CHANNEL=console (ALLOW_CONSOLE_CUSTOMER_AUTH=true in
production mode). Login codes are read from the notification outbox, the same text the
client would receive by WhatsApp. Use a disposable, freshly seeded database.
"""
import datetime as dt
import argparse
import os
import re
import subprocess
import sys
from datetime import date, timedelta

from playwright.sync_api import Page, expect, sync_playwright

BASE = os.environ.get("BASE_URL", "http://localhost:3100")
DB_URL = os.environ["DB_URL"]
TOKEN = os.environ["ADMIN_BOOTSTRAP_TOKEN"]
OWNER = {"name": "Rebeca Dueña", "email": "owner@blackrococo.test", "password": "Rococo-Segura-2026!"}
CLIENT = {"name": "Valeria Gómez", "phone": "33 1111 2222", "e164": "+523311112222"}
GUEST = {"name": "Mariana López", "phone": "33 3333 4444"}

results: list[tuple[str, bool, str]] = []


def sql(query: str) -> str:
    return subprocess.run(["psql", DB_URL, "-At", "-c", query], check=True, capture_output=True, text=True).stdout.strip()


def latest_code(phone_e164: str) -> str:
    message = sql(
        "select message from \"NotificationOutbox\" where type='CUSTOMER_LOGIN_CODE' "
        f"and recipient='{phone_e164}' order by \"createdAt\" desc limit 1"
    )
    match = re.search(r"\b(\d{6})\b", message)
    assert match, f"no login code found for {phone_e164}"
    return match.group(1)


def next_weekday(weekday: int, after: int = 2) -> str:
    day = date.today() + timedelta(days=after)
    while day.weekday() != weekday:
        day += timedelta(days=1)
    return day.isoformat()


def step(name: str):
    def wrap(fn):
        def run(*args, **kwargs):
            try:
                fn(*args, **kwargs)
                results.append((name, True, ""))
                print(f"  PASS  {name}")
            except Exception as error:  # noqa: BLE001 - report every failure and keep going
                results.append((name, False, str(error).splitlines()[0][:220]))
                print(f"  FAIL  {name}\n        {str(error).splitlines()[0][:220]}")
        return run
    return wrap


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--shots", default="e2e-shots")
    args = parser.parse_args()
    os.makedirs(args.shots, exist_ok=True)
    # Reruns must start clean: an existing owner, client or rate-limit bucket would change the journeys.
    leftovers = sql('SELECT (SELECT count(*) FROM "StaffUser") + (SELECT count(*) FROM "Customer") + (SELECT count(*) FROM "RateLimitBucket")')
    if leftovers != "0":
        sys.exit(f"The database already holds {leftovers} staff, client or rate-limit rows. Reset and seed it before running the journeys.")
    shot = lambda page, name: page.screenshot(path=f"{args.shots}/{name}.png", full_page=True)  # noqa: E731

    tuesday = next_weekday(1)
    wednesday = next_weekday(2)
    thursday = next_weekday(3)
    friday = next_weekday(4)
    saturday = next_weekday(5)
    sunday = next_weekday(6)
    state: dict[str, str] = {}

    with sync_playwright() as p:
        # CHROME=bundled forces Playwright's pinned Chromium (used in CI for reproducible runs).
        chrome = os.environ.get("CHROME") or ("/usr/bin/google-chrome" if os.path.exists("/usr/bin/google-chrome") else None)
        if chrome == "bundled":
            chrome = None
        browser = p.chromium.launch(executable_path=chrome, args=["--no-sandbox"])
        owner_ctx = browser.new_context(viewport={"width": 1366, "height": 900}, locale="es-MX", timezone_id="America/Mexico_City")
        phone = dict(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, locale="es-MX", timezone_id="America/Mexico_City")
        owner = owner_ctx.new_page()
        owner.on("dialog", lambda dialog: dialog.accept())

        # ---------------- Journey 1: owner sets up the salon ----------------
        print("Journey 1 · Owner setup")

        @step("Owner creates the first account with the bootstrap token")
        def _():
            owner.goto(f"{BASE}/admin/setup")
            owner.locator('input[name="name"]').fill(OWNER["name"])
            owner.locator('input[name="email"]').fill(OWNER["email"])
            owner.locator('input[name="password"]').fill(OWNER["password"])
            owner.locator('input[name="confirmPassword"]').fill(OWNER["password"])
            owner.locator('input[name="bootstrapToken"]').fill(TOKEN)
            owner.locator("form button").last.click()
            owner.wait_for_url(re.compile(r"/admin(/login)?$|/admin\?"), timeout=15000)
        _()

        @step("Owner logs in and sees the agenda")
        def _():
            if "/admin/login" in owner.url or owner.locator('input[type="password"]').count():
                owner.goto(f"{BASE}/admin/login")
                owner.get_by_label("Correo electrónico").fill(OWNER["email"])
                owner.get_by_label("Contraseña").fill(OWNER["password"])
                owner.get_by_role("button", name="Entrar").click()
            expect(owner.locator(".admin-tabs")).to_be_visible(timeout=15000)
            shot(owner, "01-admin-agenda")
        _()

        @step("Owner creates a 10% welcome coupon")
        def _():
            owner.locator(".admin-tabs").get_by_role("button", name="Cupones y bebidas").click()
            owner.locator(".coupon-purpose label", has_text="Bienvenida").click()
            owner.get_by_label("Nombre que verá la clienta").fill("Regalo de bienvenida")
            owner.get_by_label("Porcentaje (%)").fill("10")
            owner.get_by_label("Días para usarlo").fill("60")
            owner.get_by_role("button", name="Crear cupón").click()
            expect(owner.locator("table")).to_contain_text("Regalo de bienvenida")
        _()

        @step("Owner creates promo code NAVIDAD15 limited to 50 uses")
        def _():
            owner.locator(".coupon-purpose label", has_text="Código promocional").click()
            owner.get_by_label("Nombre que verá la clienta").fill("Navidad")
            owner.get_by_label("Código", exact=True).fill("navidad15")
            owner.get_by_label("Porcentaje (%)").fill("15")
            owner.get_by_label("Usos totales (opcional)").fill("50")
            owner.get_by_role("button", name="Crear cupón").click()
            expect(owner.locator("table")).to_contain_text("Código NAVIDAD15")
        _()

        @step("Owner creates a $200 studio gift coupon")
        def _():
            owner.locator(".coupon-purpose label", has_text="Regalo del estudio").click()
            owner.get_by_label("Nombre que verá la clienta").fill("Un detalle del estudio")
            owner.locator("form", has_text="Nuevo cupón").locator("select").first.select_option("FIXED")
            owner.get_by_label("Monto (MXN)", exact=True).fill("200")
            owner.get_by_role("button", name="Crear cupón").click()
            expect(owner.locator("table")).to_contain_text("Un detalle del estudio")
        _()

        @step("Owner adds two drinks to the menu")
        def _():
            for drink in ["Café americano", "Prosecco"]:
                owner.get_by_label("Nueva bebida").fill(drink)
                owner.get_by_role("button", name="Agregar").click()
                expect(owner.locator(".panel-list")).to_contain_text(drink)
            shot(owner, "02-admin-coupons-drinks")
        _()

        # ---------------- Journey 2: a new client on her phone ----------------
        print("Journey 2 · New client (phone)")
        client_ctx = browser.new_context(**phone)
        client = client_ctx.new_page()
        client.on("dialog", lambda dialog: dialog.accept())

        @step("Client signs up with WhatsApp; no account exists before the code")
        def _():
            client.goto(f"{BASE}/customer")
            expect(client.get_by_role("tab", name="Crear cuenta")).to_be_visible()
            client.get_by_label("Nombre y apellido").fill(CLIENT["name"])
            client.locator('.auth-shell input[autocomplete="tel"]').fill(CLIENT["phone"])
            client.locator('.auth-shell select[aria-label="Día"]').select_option("14")
            client.locator('.auth-shell select[aria-label="Mes"]').select_option("3")
            client.locator(".checkbox-line input").check()
            shot(client, "03-client-signup")
            client.get_by_role("button", name="Recibir código por WhatsApp").click()
            expect(client.get_by_text("Revisa tu WhatsApp")).to_be_visible()
            expect(client.get_by_text("•••• 2222")).to_be_visible()
            assert sql(f"select count(*) from \"Customer\" where \"phoneE164\"='{CLIENT['e164']}'") == "0", "customer existed before verification"
        _()

        @step("A wrong code is rejected")
        def _():
            client.locator(".code-input").fill("000000" if latest_code(CLIENT["e164"]) != "000000" else "111111")
            client.get_by_role("button", name="Crear mi cuenta").click()
            expect(client.locator(".alert.error")).to_contain_text("no es válido")
        _()

        @step("The right code creates the account with the welcome gift")
        def _():
            client.locator(".code-input").fill(latest_code(CLIENT["e164"]))
            client.get_by_role("button", name="Crear mi cuenta").click()
            expect(client.get_by_text("Hola, Valeria")).to_be_visible(timeout=15000)
            expect(client.get_by_text("Tu cuenta está lista")).to_be_visible()
            expect(client.locator(".pf-stats")).to_contain_text("1")
            expect(client.locator(".pf-coupon")).to_contain_text("Regalo de bienvenida")
            shot(client, "04-client-profile-new")
        _()

        @step("Client saves allergies and her drink")
        def _():
            client.locator(".pf-tabs").get_by_role("button", name="Mi perfil").click()
            client.get_by_label("Alergias o sensibilidades").fill("Sensible a los acrilatos")
            client.get_by_label("Tu bebida durante la cita").select_option(label="Prosecco")
            client.get_by_role("button", name="Guardar cambios").click()
            expect(client.get_by_text("Guardamos tus preferencias")).to_be_visible()
            expect(client.get_by_text("Tu bebida: Prosecco")).to_be_visible()
            expect(client.get_by_text("14 de marzo")).to_be_visible()
        _()

        @step("Client books with her welcome coupon from the Benefits tab")
        def _():
            client.locator(".pf-tabs").get_by_role("button", name=re.compile("Beneficios")).click()
            client.locator(".pf-coupon", has_text="Regalo de bienvenida").get_by_role("link", name="Usar").click()
            client.wait_for_url(re.compile(r"/booking\?coupon="))
            client.locator("button.service-option", has_text="Manicure gel").click()
            client.locator('input[type="date"]').first.fill(tuesday)
            client.locator(".visit-plan-option").first.click(timeout=20000)
            expect(client.locator(".hold-banner")).to_be_visible(timeout=15000)
            expect(client.get_by_label("Nombre completo")).to_have_value(CLIENT["name"])
            expect(client.locator(".coupon-applied")).to_contain_text("Regalo de bienvenida")
            # The exact final price and the deposit are visible before confirming.
            expect(client.locator(".coupon-applied")).to_contain_text("−$45")
            # Wait for the server's exact quote, not the on-screen estimate.
            expect(client.locator(".price-summary")).not_to_contain_text("Calculando", timeout=15000)
            expect(client.get_by_test_id("final-total")).to_have_text("$405")
            expect(client.get_by_test_id("deposit-due")).to_have_text("$150")
            expect(client.get_by_test_id("balance-due")).to_have_text("$255")
            expect(client.locator(".price-summary")).to_contain_text("Anticipo para apartar tu horario")
            expect(client.locator(".price-summary")).to_contain_text("Saldo en el salón")
            expect(client.locator(".price-summary .deposit-line")).to_contain_text("se confirma cuando validamos el anticipo")
            client.locator(".policy-check input").check()
            shot(client, "05-booking-with-coupon")
            # A deposit booking says so on the button.
            client.get_by_role("button", name="Reservar y pagar anticipo").click()
            client.wait_for_url(re.compile(r"/appointment/manage"), timeout=20000)
            # The stored total matches what she accepted.
            expect(client.locator(".appointment-price")).to_contain_text("$405", timeout=15000)
            # Received is not the same as confirmed: amount, deadline and next step are shown.
            expect(client.locator(".success-banner")).to_contain_text("Reserva recibida · aún no confirmada", timeout=15000)
            expect(client.locator(".payment-due")).to_contain_text("paga el anticipo de $150")
            expect(client.locator(".payment-due")).to_contain_text("Tienes hasta el")
            expect(client.get_by_role("link", name="Cambiar horario")).to_have_attribute("href", re.compile(r"(wa\.me|tel:)"))
            expect(client.locator(".change-policy")).to_contain_text("Cancela en línea. Para cambiar tu horario, comunícate con el estudio.")
            row = sql(
                "select \"couponDiscountCents\", \"discountCents\", status from \"Appointment\" a join \"Customer\" c on c.id=a.\"customerId\" "
                f"where c.\"phoneE164\"='{CLIENT['e164']}' order by a.\"createdAt\" desc limit 1"
            )
            assert row.startswith("4500|4500|"), f"unexpected appointment discount row: {row}"
            state["reference"] = sql(
                "select reference from \"Appointment\" a join \"Customer\" c on c.id=a.\"customerId\" "
                f"where c.\"phoneE164\"='{CLIENT['e164']}' order by a.\"createdAt\" desc limit 1"
            )
            shot(client, "06-booking-confirmed")
        _()

        @step("Profile shows the next appointment and the coupon as used")
        def _():
            client.goto(f"{BASE}/customer")
            expect(client.locator(".pf-next")).to_contain_text("Manicure gel")
            expect(client.locator(".pf-next")).to_contain_text("Agregar al calendario")
            # Same deposit facts and the same change policy as the private appointment page.
            expect(client.locator(".pf-deposit")).to_contain_text("$150")
            expect(client.locator(".pf-next-help")).to_contain_text("Cancela en línea. Para cambiar tu horario, comunícate con el estudio.")
            expect(client.locator(".pf-next").get_by_role("link", name="Cambiar horario")).to_have_attribute("href", re.compile(r"wa\.me/.*BR-"))
            client.locator(".pf-tabs").get_by_role("button", name=re.compile("Beneficios")).click()
            expect(client.locator(".pf-coupon.is-spent")).to_contain_text("Regalo de bienvenida")
            client.locator(".pf-tabs").get_by_role("button", name="Resumen").click()
            shot(client, "07-profile-next-appointment")
        _()

        # ---------------- Journey 3: owner serves the client ----------------
        print("Journey 3 · Owner serves the client")

        @step("Agenda shows the client's allergy and drink before the service")
        def _():
            owner.locator(".admin-tabs").get_by_role("button", name="Agenda").click()
            dates = owner.locator(".filter-bar input[type=date]")
            dates.nth(0).fill(tuesday)
            dates.nth(1).fill(tuesday)
            owner.locator(".agenda-item", has_text=CLIENT["name"]).first.click(timeout=15000)
            expect(owner.locator(".client-care-alert")).to_contain_text("Sensible a los acrilatos")
            expect(owner.locator(".client-care-row")).to_contain_text("Prosecco")
            expect(owner.locator(".client-care-row")).to_contain_text("14 de marzo")
            shot(owner, "08-admin-agenda-client-care")
        _()

        @step("Photo upload without Cloudinary shows a clear message, not a crash")
        def _():
            owner.locator(".visit-photo-form input[type=file]").set_input_files(
                {"name": "resultado.jpg", "mimeType": "image/jpeg", "buffer": bytes([0xFF, 0xD8, 0xFF, 0xE0]) + b"\x00" * 64}
            )
            owner.get_by_role("button", name="Subir foto").click()
            expect(owner.locator(".visit-photos .alert.error")).to_contain_text("CLOUDINARY")
        _()

        @step("Owner gives the client a studio gift from Clientes")
        def _():
            owner.locator(".admin-tabs").get_by_role("button", name="Clientes").click()
            owner.locator(".list-row", has_text=CLIENT["name"]).click()
            expect(owner.locator(".detail-panel")).to_contain_text("Registrada")
            gift_select = owner.get_by_label("Regalar un cupón")
            gift_value = gift_select.locator("option", has_text="Un detalle del estudio").get_attribute("value")
            gift_select.select_option(gift_value)
            owner.get_by_role("button", name="Regalar").click()
            expect(owner.locator(".detail-panel .alert.success")).to_contain_text("Cupón entregado")
            shot(owner, "09-admin-gift-coupon")
        _()

        @step("A finished-work photo appears in the client's album")
        def _():
            appointment_id = sql(f"select id from \"Appointment\" where reference='{state['reference']}'")
            sql(
                "insert into \"AppointmentPhoto\" (id, \"appointmentId\", \"imageUrl\", caption) values "
                f"('e2e-photo-1', '{appointment_id}', 'https://res.cloudinary.com/demo/image/upload/sample.jpg', 'Nude con brillo')"
            )
            client.goto(f"{BASE}/customer")
            client.locator(".pf-tabs").get_by_role("button", name=re.compile("Fotos")).click()
            expect(client.locator(".pf-photos figcaption")).to_contain_text("Nude con brillo")
        _()

        @step("Client cancels and her welcome coupon comes back")
        def _():
            client.locator(".pf-tabs").get_by_role("button", name="Resumen").click()
            client.locator(".pf-next").get_by_role("button", name="Cancelar cita").click()
            expect(client.get_by_text("ya están de vuelta en tu cuenta")).to_be_visible(timeout=15000)
            client.locator(".pf-tabs").get_by_role("button", name=re.compile("Beneficios")).click()
            available = client.locator(".pf-coupon:not(.is-spent)")
            expect(available.filter(has_text="Regalo de bienvenida")).to_have_count(1)
            expect(available.filter(has_text="Un detalle del estudio")).to_have_count(1)
            shot(client, "10-coupon-restored")
        _()

        # ---------------- Journey 4: a guest with a promo code ----------------
        print("Journey 4 · Guest with promo code and waitlist")
        guest_ctx = browser.new_context(**phone)
        # Lets a step hold back quote answers for an older selection, to prove a
        # late answer can never replace the current total.
        guest_ctx.add_init_script("""
          (() => {
            const realFetch = window.fetch;
            window.fetch = async (input, init) => {
              const url = typeof input === "string" ? input : input.url;
              if (window.__delayPlainQuotes && url.includes("/api/public/booking-quote") && init && String(init.body).includes('"promoCode":null')) {
                await new Promise((resolve) => setTimeout(resolve, 2500));
                return realFetch(input, { ...init, signal: undefined });
              }
              return realFetch(input, init);
            };
          })();
        """)
        guest = guest_ctx.new_page()

        def guest_book(minute_index: int, expect_total: str | None = None, delay_plain_quote: bool = False):
            guest.goto(f"{BASE}/booking")
            if delay_plain_quote:
                guest.evaluate("window.__delayPlainQuotes = true")
            guest.locator("button.service-option", has_text="Retiro de gel").click()
            guest.locator('input[type="date"]').first.fill(tuesday)
            guest.locator(".visit-plan-option").nth(minute_index).click(timeout=20000)
            expect(guest.locator(".hold-banner")).to_be_visible(timeout=15000)
            guest.get_by_label("Nombre completo").fill(GUEST["name"])
            guest.get_by_label("Teléfono", exact=True).fill(GUEST["phone"])
            if delay_plain_quote:
                guest.wait_for_timeout(700)  # the quote without promo is now in flight (held back)
            guest.get_by_label("Código promocional").fill("navidad15")
            guest.get_by_role("button", name="Aplicar").click()
            expect(guest.locator(".coupon-applied")).to_contain_text("15% de descuento")
            guest.locator(".policy-check input").check()
            if expect_total is None:
                return
            expect(guest.locator(".price-summary")).not_to_contain_text("Calculando", timeout=15000)
            expect(guest.get_by_test_id("final-total")).to_have_text(expect_total)
            if delay_plain_quote:
                guest.wait_for_timeout(3000)  # the older answer arrives now and must be ignored
                expect(guest.get_by_test_id("final-total")).to_have_text(expect_total)
            guest.get_by_role("button", name=re.compile("Confirmar reserva|Reservar y pagar anticipo")).click()

        @step("Guest books with promo code NAVIDAD15 (no account needed)")
        def _():
            guest_book(0, expect_total="$153", delay_plain_quote=True)
            guest.wait_for_url(re.compile(r"/appointment/manage"), timeout=20000)
            discount = sql("select \"couponDiscountCents\" from \"Appointment\" a join \"Customer\" c on c.id=a.\"customerId\" where c.\"phoneE164\"='+523333334444'")
            assert discount == "2700", f"expected 15% of 180.00 = 27.00, got {discount}"
        _()

        @step("The same guest cannot use NAVIDAD15 twice")
        def _():
            guest_book(3)
            # Caught before confirming, not after.
            expect(guest.locator(".quote-error")).to_contain_text("Ya usaste este código", timeout=15000)
            expect(guest.get_by_role("button", name=re.compile("Confirmar reserva|Reservar y pagar anticipo"))).to_be_disabled()
            shot(guest, "11-promo-used-twice")
        _()

        @step("If times or the total cannot load, the guest sees Spanish guidance and a retry, and nothing is booked")
        def _():
            appointments_before = sql('select count(*) from "Appointment"')
            down = lambda route: route.fulfill(status=503, content_type="text/html", body="<html>Bad gateway</html>")  # noqa: E731
            offline = lambda route: route.abort("internetdisconnected")  # noqa: E731
            guest.route("**/api/public/availability", down)
            guest.goto(f"{BASE}/booking")
            guest.locator("button.service-option", has_text="Retiro de gel").click()
            guest.locator('input[type="date"]').first.fill(tuesday)
            outage = guest.locator(".availability-error")
            expect(outage).to_contain_text("No pudimos consultar los horarios", timeout=15000)
            guest.unroute("**/api/public/availability")
            guest.route("**/api/public/availability", offline)
            outage.get_by_role("button", name="Reintentar").click()
            expect(outage).to_contain_text("Revisa tu conexión", timeout=15000)
            expect(outage).not_to_contain_text("Failed to fetch")
            guest.unroute("**/api/public/availability")
            outage.get_by_role("button", name="Reintentar").click()
            guest.locator(".visit-plan-option").nth(5).click(timeout=20000)
            expect(guest.locator(".hold-banner")).to_be_visible(timeout=15000)

            guest.route("**/api/public/booking-quote", offline)
            guest.get_by_label("Nombre completo").fill(GUEST["name"])
            guest.get_by_label("Teléfono", exact=True).fill(GUEST["phone"])
            guest.locator(".policy-check input").check()
            quote_error = guest.locator(".quote-error")
            expect(quote_error).to_contain_text("No pudimos calcular tu total", timeout=15000)
            confirm = guest.get_by_role("button", name=re.compile("Confirmar reserva|Reservar y pagar anticipo"))
            expect(confirm).to_be_disabled()
            shot(guest, "11b-quote-unavailable")
            guest.unroute("**/api/public/booking-quote")
            quote_error.get_by_role("button", name="Reintentar").click()
            expect(guest.get_by_test_id("final-total")).to_have_text("$180", timeout=15000)
            expect(confirm).to_be_enabled()
            assert sql('select count(*) from "Appointment"') == appointments_before, "an outage must not create a booking"
        _()

        @step("On a closed day the guest can join the waitlist (previously broken)")
        def _():
            guest.goto(f"{BASE}/booking")
            guest.locator("button.service-option", has_text="Manicure gel").click()
            guest.locator('input[type="date"]').first.fill(sunday)
            guest.get_by_role("button", name="Avisarme cuando se abra un horario").click(timeout=20000)
            guest.get_by_label("Nombre completo").fill(GUEST["name"])
            guest.get_by_label("Teléfono", exact=True).fill(GUEST["phone"])
            guest.get_by_role("button", name="Unirme a la lista").click()
            expect(guest.get_by_text("Te avisaremos cuando se abra un horario")).to_be_visible(timeout=15000)
            assert sql("select count(*) from \"WaitlistEntry\"") == "1"
            shot(guest, "12-waitlist-joined")
        _()

        # ---------------- Journey 5: login, logout, mobile menu ----------------
        print("Journey 5 · Returning client and navigation")

        @step("Client logs out and back in with a new code")
        def _():
            client.goto(f"{BASE}/customer")
            client.get_by_role("button", name="Cerrar sesión").click()
            client.get_by_role("tab", name="Ya tengo cuenta").click()
            client.locator('.auth-shell input[autocomplete="tel"]').fill(CLIENT["phone"])
            client.get_by_role("button", name="Recibir código por WhatsApp").click()
            client.locator(".code-input").fill(latest_code(CLIENT["e164"]))
            client.get_by_role("button", name="Entrar").click()
            expect(client.get_by_text("Hola, Valeria")).to_be_visible(timeout=15000)
            expect(client.get_by_text("Tu cuenta está lista")).to_have_count(0)
            assert sql(f"select count(*) from \"CustomerCoupon\" cc join \"Customer\" c on c.id=cc.\"customerId\" where c.\"phoneE164\"='{CLIENT['e164']}' and cc.source='WELCOME'") == "1"
        _()

        @step("Mobile menu keeps keyboard focus inside and reaches Galería")
        def _():
            client.goto(f"{BASE}/")
            client.get_by_role("button", name="Abrir menú").click()
            inside = "el => !!el.closest('#mobile-menu, .menu-toggle')"
            for _ in range(12):
                client.keyboard.press("Tab")
                assert client.evaluate(f"({inside})(document.activeElement)"), "Tab left the open menu"
            for _ in range(4):
                client.keyboard.press("Shift+Tab")
                assert client.evaluate(f"({inside})(document.activeElement)"), "Shift+Tab left the open menu"
            client.keyboard.press("Escape")
            assert client.evaluate("document.activeElement.classList.contains('menu-toggle')"), "focus did not return to the menu button"
            client.get_by_role("button", name="Abrir menú").click()
            client.locator("#mobile-menu").get_by_role("link", name="Galería").click()
            client.wait_for_url(re.compile(r"/gallery"))
        _()

        @step("A price with cents is shown exactly on the homepage ($450.50, not $451)")
        def _():
            sql("update \"Service\" set \"priceCents\"=45050 where name='Manicure gel'")
            try:
                client.goto(f"{BASE}/")
                expect(client.locator(".hx-service", has_text="Manicure gel")).to_contain_text("$450.50")
            finally:
                sql("update \"Service\" set \"priceCents\"=45000 where name='Manicure gel'")
        _()

        @step("“Servicios desde” covers the whole catalogue, skips inactive services and disappears when empty")
        def _():
            sql(
                "insert into \"Service\" (id, name, category, \"priceCents\", \"durationMinutes\", \"depositCents\", \"sortOrder\", active, \"updatedAt\") values "
                "('e2e-top-1','Arte premium 1','Arte',50000,60,0,-3,true,now()),"
                "('e2e-top-2','Arte premium 2','Arte',50000,60,0,-2,true,now()),"
                "('e2e-top-3','Arte premium 3','Arte',50000,60,0,-1,true,now()),"
                "('e2e-cheap','Retoque express','Manos',9950,30,0,99,true,now()),"
                "('e2e-off','Servicio retirado','Manos',5000,30,0,0,false,now())"
            )
            try:
                client.goto(f"{BASE}/")
                expect(client.locator(".hx-price-note")).to_contain_text("Servicios desde $99.50")
                expect(client.locator(".hx-service", has_text="Retoque express")).to_have_count(0)  # not a featured card
                sql("update \"Service\" set active=false where active")
                client.goto(f"{BASE}/")
                expect(client.locator(".hx-price-note")).to_have_count(0)
                expect(client.get_by_role("link", name=re.compile("Reservar mi cita"))).to_be_visible()
            finally:
                sql("delete from \"Service\" where id like 'e2e-%'")
                sql("update \"Service\" set active=true")
        _()

        @step("Mobile menu at 320 px: focus stays inside, Escape, same-page anchor, navigation, resize to desktop, short screen")
        def _():
            ctx = browser.new_context(viewport={"width": 320, "height": 640}, locale="es-MX", has_touch=True)
            page = ctx.new_page()
            inside = "el => !!el.closest('#mobile-menu, .menu-toggle')"
            page.goto(f"{BASE}/")
            page.get_by_role("button", name="Abrir menú").click()
            for _ in range(14):
                page.keyboard.press("Tab")
                assert page.evaluate(f"({inside})(document.activeElement)"), "Tab left the open menu at 320 px"
            for _ in range(14):
                page.keyboard.press("Shift+Tab")
                assert page.evaluate(f"({inside})(document.activeElement)"), "Shift+Tab left the open menu at 320 px"
            page.keyboard.press("Escape")
            assert page.evaluate("document.activeElement.classList.contains('menu-toggle')")
            # Same-page anchor: menu closes and focus lands on the section.
            page.get_by_role("button", name="Abrir menú").click()
            page.locator("#mobile-menu").get_by_role("link", name="Servicios").click()
            expect(page.locator("#mobile-menu")).to_be_hidden()
            page.wait_for_function("document.activeElement && document.activeElement.id === 'servicios'")
            # Another page: focus moves into the new page's content.
            page.get_by_role("button", name="Abrir menú").click()
            page.locator("#mobile-menu").get_by_role("link", name="Galería").click()
            page.wait_for_url(re.compile(r"/gallery"))
            page.wait_for_function("document.activeElement && !!document.activeElement.closest('main')")
            # Resize to desktop with the menu open: no overlay, no scroll lock, nothing inert.
            page.get_by_role("button", name="Abrir menú").click()
            page.set_viewport_size({"width": 1280, "height": 800})
            expect(page.locator("#mobile-menu")).to_be_hidden()
            assert page.evaluate("!document.querySelector('.page-content').inert && document.body.style.overflow === ''")
            page.set_viewport_size({"width": 390, "height": 420})
            page.get_by_role("button", name="Abrir menú").click()
            last = page.locator("#mobile-menu a").last
            last.focus()
            box = last.bounding_box()
            assert box and box["y"] + box["height"] <= 420 + 1, "last menu item not reachable on a short screen"
            ctx.close()
        _()

        # ---------------- Journey 6: the booked time is always the time on screen ----------------
        print("Journey 6 · Slot selection with late, reordered and failed hold replies")
        slots_ctx = browser.new_context(**phone)
        # Scripts what happens to each "hold this time" request, in order:
        #   pass    - normal
        #   delay   - the server really holds it, but the reply reaches the page only when released
        #   release - normal, then releases the delayed reply 800 ms after its own reply arrived
        #   offline - the request never leaves the phone (connection dropped)
        slots_ctx.add_init_script("""
          (() => {
            const realFetch = window.fetch;
            window.fetch = async (input, init) => {
              const url = typeof input === "string" ? input : input.url;
              const script = window.__holdScript;
              if (script && script.length && url.includes("/api/public/holds") && init && init.method === "POST") {
                const action = script.shift();
                if (action === "offline") throw new TypeError("Failed to fetch");
                const response = await realFetch(input, init);
                if (action === "delay") {
                  window.__delayedServed = true;
                  await new Promise((resolve) => { window.__releaseDelayed = resolve; });
                }
                if (action === "release") setTimeout(() => window.__releaseDelayed && window.__releaseDelayed(), 800);
                return response;
              }
              return realFetch(input, init);
            };
          })();
        """)
        slots = slots_ctx.new_page()

        def held_at(start_iso: str) -> str:
            return sql(f"select count(*) from \"BookingHoldItem\" where \"startAt\" = ('{start_iso}'::timestamptz at time zone 'UTC')")

        def open_day(day: str, service: str = "Retiro de gel"):
            slots.goto(f"{BASE}/booking")
            slots.locator("button.service-option", has_text=service).click()
            slots.locator('input[type="date"]').first.fill(day)
            expect(slots.locator(".visit-plan-option").first).to_be_visible(timeout=20000)

        def two_times():
            options = slots.locator(".visit-plan-option")
            first = options.nth(0)
            first_start = first.get_attribute("data-start")
            for index in range(1, options.count()):
                if options.nth(index).get_attribute("data-start") != first_start:
                    return first, first_start, options.nth(index), options.nth(index).get_attribute("data-start")
            raise AssertionError("need two different times")

        def clock(text: str) -> str:
            match = re.search(r"(\d{1,2}):(\d{2})", text)
            assert match, f"no time in {text!r}"
            return f"{int(match.group(1))}:{match.group(2)}"

        @step("A late reply for an earlier time never replaces the newer choice; quote, booking and appointment page all show the newer time")
        def _():
            open_day(wednesday)
            first, first_start, second, second_start = two_times()
            second_clock = clock(second.inner_text())
            slots.evaluate("window.__holdScript = ['delay', 'release']")
            first.click()
            slots.wait_for_function("window.__delayedServed === true", timeout=15000)
            second.click()
            expect(second).to_have_attribute("aria-pressed", "true", timeout=15000)
            slots.wait_for_function("window.__holdScript.length === 0")
            slots.wait_for_timeout(1500)  # the earlier reply has now arrived
            selected = slots.locator(".visit-plan-option.selected")
            expect(selected).to_have_count(1)
            assert selected.get_attribute("data-start") == second_start, "the selection jumped back to the earlier time"
            expect(slots.locator(".hold-banner")).to_be_visible()
            assert held_at(first_start) == "0", "the hold for the abandoned time was not released"
            assert held_at(second_start) == "1"
            slots.get_by_label("Nombre completo").fill("Daniela Ruiz")
            slots.get_by_label("Teléfono", exact=True).fill("33 5555 6601")
            slots.locator(".policy-check input").check()
            expect(slots.get_by_test_id("summary-when")).to_have_attribute("data-start", second_start, timeout=15000)
            assert second_clock in slots.get_by_test_id("summary-when").inner_text()
            expect(slots.get_by_test_id("final-total")).to_have_text("$180")
            shot(slots, "15-slot-race-summary")
            slots.get_by_role("button", name=re.compile("Confirmar reserva|Reservar y pagar anticipo")).click()
            slots.wait_for_url(re.compile(r"/appointment/manage"), timeout=20000)
            saved = sql("select to_char(a.\"startAt\", 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') from \"Appointment\" a join \"Customer\" c on c.id=a.\"customerId\" where c.\"phoneE164\"='+523355556601'")
            assert saved == second_start, f"saved {saved}, chose {second_start}"
            start_row = slots.locator("dt", has_text="Inicio").locator("xpath=following-sibling::dd")
            expect(start_row).to_contain_text(second_clock, timeout=15000)
        _()

        @step("As staff mark arrival, service and completion, the client's banner and status chip agree at each step")
        def _():
            manage_url = slots.url
            owner.locator(".admin-tabs").get_by_role("button", name="Agenda").click()
            dates = owner.locator(".filter-bar input[type=date]")
            dates.nth(0).fill(wednesday)
            dates.nth(1).fill(wednesday)
            owner.get_by_role("button", name="Aplicar").click()
            owner.locator(".agenda-item", has_text="Daniela Ruiz").first.click(timeout=15000)
            banner = slots.locator('[data-testid="status-banner"]')
            chip = slots.locator(".appointment-heading .status")
            expect(banner).to_contain_text("Cita confirmada", timeout=15000)
            for button, title, label in [
                ("Llegó", "Ya estás en el salón", "Llegó al salón"),
                ("En servicio", "Tu servicio está en curso", "Servicio en curso"),
                ("Completada", "Servicio completado", "Completada"),
            ]:
                owner.locator(".detail-actions").get_by_role("button", name=button, exact=True).click()
                # The staff panel uses the short staff label, which is the button's own text.
                expect(owner.locator(".detail-panel .status").first).to_have_text(button, timeout=15000)
                slots.goto(manage_url)
                expect(banner).to_contain_text(title, timeout=15000)
                expect(chip).to_have_text(label)
                expect(banner).not_to_contain_text("no confirmada")
                if button == "Llegó":
                    shot(slots, "16-banner-checked-in")
        _()

        @step("A late reply after changing the date is ignored and its hold released")
        def _():
            open_day(wednesday)
            first, first_start, _second, _ = two_times()
            slots.evaluate("window.__delayedServed = false; window.__holdScript = ['delay']")
            first.click()
            slots.wait_for_function("window.__delayedServed === true", timeout=15000)
            slots.locator('input[type="date"]').first.fill(thursday)
            expect(slots.locator(".visit-plan-option").first).to_be_visible(timeout=20000)
            slots.evaluate("window.__releaseDelayed()")
            slots.wait_for_timeout(1500)
            expect(slots.locator(".visit-plan-option.selected")).to_have_count(0)
            expect(slots.locator(".hold-banner")).to_have_count(0)
            expect(slots.locator(".price-summary")).to_have_count(0)
            assert held_at(first_start) == "0", "the late hold for the old date was not released"
        _()

        @step("If holding the newer time fails, nothing stays selected, the old time is let go, and the client can choose again")
        def _():
            open_day(wednesday)
            first, first_start, second, second_start = two_times()
            first.click()
            expect(first).to_have_attribute("aria-pressed", "true", timeout=15000)
            assert held_at(first_start) == "1"
            slots.evaluate("window.__holdScript = ['offline']")
            second.click()
            expect(slots.get_by_role("alert").filter(has_text="No pudimos apartar ese horario")).to_be_visible(timeout=15000)
            expect(slots.get_by_text("Failed to fetch")).to_have_count(0)
            expect(slots.locator(".visit-plan-option.selected")).to_have_count(0)
            expect(slots.locator(".hold-banner")).to_have_count(0)
            expect(slots.get_by_role("button", name="Elige un horario para continuar")).to_be_disabled()
            expect(slots.locator(f'.visit-plan-option[data-start="{second_start}"]').first).to_be_visible()  # a dropped connection does not remove the time
            slots.wait_for_timeout(800)
            assert held_at(first_start) == "0", "the earlier hold was kept after the client chose another time"
            second.click()
            expect(second).to_have_attribute("aria-pressed", "true", timeout=15000)
            expect(slots.locator(".hold-banner")).to_be_visible()
            assert held_at(second_start) == "1"
        _()
        def same_specialist_half_hour_apart():
            """Two options with the same specialist, the second 30 minutes after the first (they overlap on a 60-minute service)."""
            options = slots.locator(".visit-plan-option")
            seen = {}
            for index in range(options.count()):
                option = options.nth(index)
                key = (option.get_attribute("data-technicians"), option.get_attribute("data-start"))
                seen[key] = option
            for (tech, start), option in seen.items():
                later = (dt.datetime.fromisoformat(start.replace("Z", "+00:00")) + dt.timedelta(minutes=30)).isoformat().replace("+00:00", ".000Z")
                if (tech, later) in seen:
                    return option, start, seen[(tech, later)], later
            raise AssertionError("need two times 30 minutes apart with the same specialist")

        @step("Switching from 10:00 to 10:30 with the same specialist before the first reply arrives: her own hold never blocks her, and 10:30 is booked")
        def _():
            open_day(saturday, "Manicure gel")
            first, first_start, second, second_start = same_specialist_half_hour_apart()
            second_clock = clock(second.inner_text())
            slots.evaluate("window.__delayedServed = false; window.__holdScript = ['delay', 'pass']")
            first.click()
            slots.wait_for_function("window.__delayedServed === true", timeout=15000)  # the server holds 10:00; the page doesn't know yet
            second.click()
            expect(second).to_have_attribute("aria-pressed", "true", timeout=15000)
            expect(slots.locator(".alert.error")).to_have_count(0)
            expect(slots.get_by_text("Otra persona está terminando su reserva")).to_have_count(0)
            assert held_at(first_start) == "0", "the client's own 10:00 hold was not replaced"
            assert held_at(second_start) == "1"
            slots.evaluate("window.__releaseDelayed()")  # the old 10:00 reply finally arrives
            slots.wait_for_timeout(1200)
            selected = slots.locator(".visit-plan-option.selected")
            expect(selected).to_have_count(1)
            assert selected.get_attribute("data-start") == second_start
            expect(slots.locator(f'.visit-plan-option[data-start="{first_start}"]').first).to_be_visible()  # nothing hidden
            assert held_at(first_start) == "0" and held_at(second_start) == "1"
            slots.get_by_label("Nombre completo").fill("Lucía Méndez")
            slots.get_by_label("Teléfono", exact=True).fill("33 5555 6612")
            slots.locator(".policy-check input").check()
            expect(slots.get_by_test_id("summary-when")).to_have_attribute("data-start", second_start, timeout=15000)
            shot(slots, "18-quick-switch-same-specialist")
            slots.get_by_role("button", name=re.compile("Confirmar reserva|Reservar y pagar anticipo")).click()
            slots.wait_for_url(re.compile(r"/appointment/manage"), timeout=20000)
            saved = sql("select to_char(a.\"startAt\", 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') from \"Appointment\" a join \"Customer\" c on c.id=a.\"customerId\" where c.\"phoneE164\"='+523355556612'")
            assert saved == second_start, f"saved {saved}, chose {second_start}"
            expect(slots.locator("dt", has_text="Inicio").locator("xpath=following-sibling::dd")).to_contain_text(second_clock, timeout=15000)
        _()

        @step("Quick back-and-forth between 10:00 and 10:30 with normal replies ends on the last choice, with one hold and no error")
        def _():
            open_day(saturday, "Manicure gel")
            first, first_start, second, second_start = same_specialist_half_hour_apart()
            for option in (first, second, first, second):
                option.click()
            expect(second).to_have_attribute("aria-pressed", "true", timeout=15000)
            slots.wait_for_timeout(1500)
            expect(slots.locator(".visit-plan-option.selected")).to_have_count(1)
            expect(slots.locator(".alert.error")).to_have_count(0)
            expect(slots.locator(f'.visit-plan-option[data-start="{first_start}"]').first).to_be_visible()
            assert held_at(first_start) == "0", "a hold for 10:00 was left behind"
            assert held_at(second_start) == "1"
            expect(slots.locator(".hold-banner")).to_be_visible()
        _()

        @step("At 320 and 390 px nothing fixed covers the summary, policy, checkbox or button, also with the keyboard open")
        def _():
            covered_js = """
              (el) => {
                el.scrollIntoView({ block: "center" });
                const r = el.getBoundingClientRect();
                const points = [[r.left + 4, r.top + r.height / 2], [r.left + r.width / 2, r.top + r.height / 2], [r.right - 4, r.top + r.height / 2]];
                return points.filter(([x, y]) => {
                  if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) return false;
                  const hit = document.elementFromPoint(x, y);
                  return hit && hit !== el && !el.contains(hit);
                }).map(([x, y]) => (document.elementFromPoint(x, y).className || document.elementFromPoint(x, y).tagName).toString());
              }
            """
            for width, height in [(320, 640), (390, 844)]:
                ctx = browser.new_context(viewport={"width": width, "height": height}, is_mobile=True, has_touch=True, locale="es-MX", timezone_id="America/Mexico_City")
                page = ctx.new_page()
                page.goto(f"{BASE}/booking")
                expect(page.locator(".whatsapp-fab")).to_have_count(0)
                expect(page.locator(".booking-help a")).to_have_attribute("href", re.compile(r"^https://wa\.me/"))
                page.locator("button.service-option", has_text="Retiro de gel").click()
                page.locator('input[type="date"]').first.fill(friday)
                page.locator(".visit-plan-option").nth(2).click(timeout=20000)
                expect(page.locator(".hold-banner")).to_be_visible(timeout=15000)
                page.get_by_label("Nombre completo").fill("Paula Ortiz")
                page.get_by_label("Teléfono", exact=True).fill(f"33 5555 66{width % 100:02d}")
                expect(page.get_by_test_id("final-total")).to_be_visible(timeout=15000)
                for keyboard_open in (False, True):
                    if keyboard_open:
                        page.set_viewport_size({"width": width, "height": 360})  # roughly what is left with the keyboard up
                        page.get_by_label("Teléfono", exact=True).focus()
                    targets = {
                        "summary": page.locator(".price-summary"),
                        "total": page.get_by_test_id("final-total"),
                        "policy text": page.locator(".policy-check span"),
                        "checkbox": page.locator(".policy-check input"),
                        "submit": page.locator("form button.button.large"),
                    }
                    for name, locator in targets.items():
                        hits = locator.first.evaluate(covered_js)
                        assert not hits, f"{width}px{' keyboard' if keyboard_open else ''}: {name} covered by {hits}"
                    no_overflow = page.evaluate("document.documentElement.scrollWidth <= innerWidth")
                    assert no_overflow, f"{width}px: horizontal scrolling"
                page.locator(".policy-check input").check()
                expect(page.get_by_role("button", name=re.compile("Confirmar reserva|Reservar y pagar anticipo"))).to_be_enabled()
                if width == 390:
                    page.set_viewport_size({"width": 390, "height": 844})
                    page.locator(".policy-check").scroll_into_view_if_needed()
                    shot(page, "17-booking-policy-390")
                ctx.close()
        _()

        slots_ctx.close()

        browser.close()

    passed = sum(1 for _, ok, _ in results if ok)
    print(f"\n{passed}/{len(results)} steps passed")
    for name, ok, detail in results:
        if not ok:
            print(f"FAILED: {name} — {detail}")
    sys.exit(0 if passed == len(results) else 1)


if __name__ == "__main__":
    main()
