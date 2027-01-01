"""
End-to-end journeys for Black Rococó, run in a real browser against a running app.

    BASE_URL=http://localhost:3100 DB_URL=postgresql://... ADMIN_BOOTSTRAP_TOKEN=... \
    python3 e2e/journeys.py --shots ./e2e-shots

The app must run with NOTIFICATION_PROVIDER=console (ALLOW_CONSOLE_CUSTOMER_AUTH=true in
production mode), so "Mi cuenta" works: login codes are read from the notification outbox,
the same text the client would receive by WhatsApp. Use a disposable, freshly seeded database
(npm run db:seed: Manos → Gel, Extensiones, Retiros; Pies → Pedicure; three specialists).
"""
import argparse
import datetime as dt
import os
import re
import subprocess
import sys
from datetime import date, timedelta

from playwright.sync_api import expect, sync_playwright

BASE = os.environ.get("BASE_URL", "http://localhost:3100")
DB_URL = os.environ["DB_URL"]
TOKEN = os.environ["ADMIN_BOOTSTRAP_TOKEN"]
OWNER = {"name": "Rebeca Dueña", "email": "owner@blackrococo.test", "password": "Rococo-Segura-2026!"}
GUEST = {"name": "Mariana López", "phone": "33 3333 4444", "e164": "+523333334444"}
BOOK_BUTTON = re.compile("Reservar mi cita")

results: list[tuple[str, bool, str]] = []


def skip_extras(page):
    """1.30: choosing a service may open the window with its extras; close it and go on."""
    page.wait_for_timeout(250)
    if page.locator(".bk-sheet[open]").count():
        page.locator(".bk-sheet-foot button").click()
        page.wait_for_timeout(250)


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
                results.append((name, False, (str(error).splitlines() or [repr(error)])[0][:220]))
                print(f"  FAIL  {name}\n        {(str(error).splitlines() or [repr(error)])[0][:220]}")
                if os.environ.get("E2E_VERBOSE"): print("\n".join(str(error).splitlines()[1:14]))
        return run
    return wrap


def clock(text: str) -> str:
    match = re.search(r"(\d{1,2}):(\d{2})", text)
    assert match, f"no time in {text!r}"
    return f"{int(match.group(1))}:{match.group(2)}"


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

    tuesday, wednesday, thursday, friday, saturday, sunday = (next_weekday(day) for day in range(1, 7))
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
        # Any browser pop-up is a failure: the app asks inside the page (1.14.1).
        owner.on("dialog", lambda dialog: (dialog.dismiss(), results.append(("browser pop-up: " + dialog.message, False, "the app must ask inside the page"))))

        def tab(name: str):
            if owner.locator(".drawer").count():
                owner.keyboard.press("Escape")
            owner.locator(".admin-tabs").get_by_role("button", name=re.compile(rf"^{name}( \d+ por (enviar|revisar))?$")).click()

        def open_group(name: str):
            """Opens a folding group in Admin › Página de inicio or Servicios (left open if it already is)."""
            group = owner.locator("details", has=owner.locator("summary", has_text=name)).first
            group.wait_for(timeout=15000)
            if group.get_attribute("open") is None:
                group.locator("summary").click()

        # ---------------- Journey 1: the owner builds her menu ----------------
        print("Journey 1 · Owner builds the menu")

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

        @step("Owner logs in and sees ten simple sections, Mensajes, Página de inicio and Reseñas among them")
        def _():
            if "/admin/login" in owner.url or owner.locator('input[type="password"]').count():
                owner.goto(f"{BASE}/admin/login")
                owner.get_by_label("Correo electrónico").fill(OWNER["email"])
                owner.get_by_label("Contraseña", exact=True).fill(OWNER["password"])
                owner.get_by_role("button", name="Entrar").click()
            tabs = owner.locator(".admin-tabs button")
            expect(tabs).to_have_text(["Agenda", re.compile(r"^Mensajes\d*$"), "Servicios", "Galería", "Página de inicio", re.compile(r"^Reseñas\d*$"), "Equipo", "Clientes", "Configuración", "Personal"], timeout=15000)
            shot(owner, "01-admin-agenda")
        _()

        @step("Configuración has two separate lists, Categorías and Subcategorías: she adds the subcategory “Gelish”, usable in any category")
        def _():
            tab("Configuración")
            cats = owner.locator("section[aria-labelledby='category-title']")
            subs = owner.locator("section[aria-labelledby='subcategory-title']")
            expect(cats.locator(".category-row strong")).to_have_text(["Manos", "Pies"], timeout=15000)
            expect(subs.locator(".category-row strong")).to_have_text(["Gel", "Extensiones", "Retiros", "Pedicure"])
            expect(subs.locator(".category-row", has_text="Gel").first).to_contain_text("1 servicio")
            subs.get_by_role("button", name="+ Nueva subcategoría").click()
            subs.get_by_label("Nueva subcategoría").fill("Gelish")
            subs.get_by_role("button", name="Crear").click()
            expect(owner.locator(".alert.success")).to_have_text("Subcategoría creada.", timeout=15000)
            expect(subs.locator(".category-row strong")).to_have_text(["Gel", "Extensiones", "Retiros", "Pedicure", "Gelish"])
            shot(owner, "02a-categories")
        _()

        @step("Renaming and reordering in Configuración are reflected on the public menu")
        def _():
            cats = owner.locator("section[aria-labelledby='category-title']")
            subs = owner.locator("section[aria-labelledby='subcategory-title']")
            subs.locator(".category-list > li", has_text="Retiros").get_by_role("button", name="Renombrar").click()
            editor = subs.locator("form.inline-edit")
            editor.get_by_label("Nombre").fill("Retiro de producto")
            editor.get_by_role("button", name="Guardar").click()
            expect(subs.locator(".category-row strong", has_text="Retiro de producto")).to_be_visible(timeout=15000)
            cats.get_by_role("button", name="Subir Pies").click()
            expect(cats.locator(".category-row strong")).to_have_text(["Pies", "Manos"], timeout=15000)
            page = owner_ctx.new_page()
            page.goto(f"{BASE}/")
            expect(page.locator(".sm-tabs [role=tab]")).to_contain_text(["Pies", "Manos"])
            page.close()
            cats.get_by_role("button", name="Subir Manos").click()
            expect(cats.locator(".category-row strong")).to_have_text(["Manos", "Pies"], timeout=15000)
        _()

        @step("Deleting asks first: an empty subcategory goes at once; a category with services asks where to move them")
        def _():
            cats = owner.locator("section[aria-labelledby='category-title']")
            subs = owner.locator("section[aria-labelledby='subcategory-title']")
            subs.get_by_role("button", name="+ Nueva subcategoría").click()
            subs.get_by_label("Nueva subcategoría").fill("Temporal")
            subs.get_by_role("button", name="Crear").click()
            row = subs.locator(".category-list > li", has_text="Temporal")
            row.get_by_role("button", name="Eliminar").click()
            expect(row.locator(".confirm-row")).to_contain_text("¿Eliminar «Temporal»?")
            row.get_by_role("button", name="Sí, eliminar").click()
            expect(owner.locator(".alert.success")).to_have_text("Subcategoría eliminada.", timeout=15000)
            expect(subs.locator(".category-row strong", has_text="Temporal")).to_have_count(0)
            pies = cats.locator(".category-list > li").filter(has=owner.locator(".category-name strong", has_text=re.compile(r"^Pies$")))
            expect(pies.get_by_label("Zona")).to_have_value("FEET")  # Pies runs alongside Manos
            expect(cats.locator(".category-list > li").filter(has=owner.locator(".category-name strong", has_text=re.compile(r"^Manos$"))).get_by_label("Zona")).to_have_value("HANDS")
            pies.get_by_role("button", name="Eliminar").click()
            confirm = pies.locator(".confirm-row")
            expect(confirm).to_contain_text("Tiene 1 servicio. Muévelos a")
            expect(confirm.get_by_role("combobox")).to_have_value(sql("select id from \"ServiceCategory\" where name='Manos'"))
            confirm.get_by_role("button", name="Cancelar").click()
            expect(pies.locator(".confirm-row")).to_have_count(0)
            assert sql("select count(*) from \"ServiceCategory\"") == "2"
        _()

        @step("A new service takes a few fields: “Gelish con diseño” at $450.50, 1 h, category Manos, subcategory Gelish; the whole team does it")
        def _():
            tab("Servicios")
            owner.get_by_role("button", name="+ Nuevo servicio").click()
            drawer = owner.get_by_role("dialog", name="Nuevo servicio")
            drawer.get_by_label("Nombre").fill("Gelish con diseño")
            drawer.get_by_label(re.compile(r"^Categoría")).select_option(label="Manos")
            drawer.get_by_label(re.compile(r"^Subcategoría")).select_option(label="Gelish")
            drawer.get_by_label("Precio ($)").fill("450.50")
            drawer.get_by_label("Duración").select_option(label="1 h")
            drawer.get_by_label("Descripción (opcional)").fill("Gelish semipermanente con arte a mano alzada.")
            # Nothing else to set: no deposit or specialist boxes here.
            expect(drawer.get_by_label("Anticipo ($)")).to_have_count(0)
            expect(drawer.get_by_role("checkbox", name="Sofía")).to_have_count(0)
            drawer.get_by_role("button", name="Crear servicio").click()
            expect(owner.locator(".alert.success")).to_have_text("Servicio creado. Ahora puedes agregarle fotos.", timeout=15000)
            edit = owner.get_by_role("dialog", name="Editar servicio")
            # Without the Supabase key the photo button is replaced by a clear note, not an error.
            expect(owner.locator(".notice", has_text="Las fotos aún no están conectadas")).to_be_visible()
            expect(edit.locator(".photo-picker")).to_have_count(0)
            expect(edit.get_by_role("heading", name="Fotos (0 de 6)")).to_be_visible()
            shot(owner, "02-new-service")
            edit.get_by_role("button", name="Cerrar").click()
            manos = owner.locator(".catalog-category", has=owner.locator("h3", has_text="Manos"))
            gelish = manos.locator(".catalog-sub", has=owner.locator("h4", has_text="Gelish"))
            expect(gelish.locator(".catalog-services li")).to_contain_text("1 h · $450.50")
            assert sql("select count(*) from \"TechnicianService\" ts join \"Service\" s on s.id=ts.\"serviceId\" where s.name='Gelish con diseño'") == "3"
            page = owner_ctx.new_page()
            page.goto(f"{BASE}/")
            expect(page.locator(".sm-card", has_text="Gelish con diseño")).to_contain_text("$450.50")
            page.close()
        _()

        @step("She creates the bundle “Manos y pies” (Gelish con diseño + Pedicure spa) at $900: 1 h 15 min, done at the same time")
        def _():
            owner.get_by_role("button", name="+ Nuevo paquete").click()
            drawer = owner.get_by_role("dialog", name="Nuevo paquete")
            drawer.get_by_label("Nombre").fill("Manos y pies")
            drawer.locator(".chip", has_text="Gelish con diseño").click()
            drawer.locator(".chip", has_text="Pedicure spa").click()
            drawer.get_by_label("Precio del paquete ($)").fill("900")
            expect(drawer.get_by_role("status")).to_contain_text("Por separado: $1,000.50. Duración: 1 h 15 min, porque se hacen al mismo tiempo")
            shot(owner, "02c-new-bundle")
            drawer.get_by_role("button", name="Crear paquete").click()
            expect(owner.locator(".alert.success")).to_have_text("Paquete guardado.", timeout=15000)
            bundles = owner.locator(".catalog-category", has=owner.get_by_role("heading", name="Paquetes"))
            expect(bundles).to_contain_text("Gelish con diseño + Pedicure spa")
            expect(bundles).to_contain_text("1 h 15 min (al mismo tiempo) · $900.00, por separado $1,000.50")
        _()

        @step("A new specialist starts with Monday–Saturday 10:00–19:00 and every service; a lunch break is one tap")
        def _():
            tab("Equipo")
            owner.get_by_role("button", name="+ Nueva especialista").click()
            owner.get_by_label("Nombre", exact=True).fill("Lucía")
            for day in ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"]:
                expect(owner.get_by_label(day, exact=True)).to_be_checked()
            expect(owner.get_by_label("Domingo", exact=True)).not_to_be_checked()
            expect(owner.get_by_label("Lunes, desde")).to_have_value("10:00")
            expect(owner.get_by_label("Lunes, hasta")).to_have_value("19:00")
            expect(owner.get_by_label("Gelish con diseño")).to_be_checked()
            # Saturday ends early with a break: shorter day, then one tap for the break.
            owner.get_by_label("Sábado, hasta").fill("15:00")
            owner.locator(".week-day", has_text="Sábado").get_by_role("button", name="+ Descanso").click()
            expect(owner.get_by_label("Sábado, después del descanso, desde")).to_be_visible()
            shot(owner, "02b-new-specialist")
            owner.get_by_role("button", name="Guardar especialista").click()
            card = owner.locator(".panel", has=owner.locator("h3", has_text="Lucía"))
            expect(card).to_contain_text("Activa", timeout=15000)
            expect(card.locator(".schedule-summary span")).to_have_text(["Lun–Vie 10 a.m.–7 p.m.", "Sáb 10 a.m.–12 p.m. y 1 p.m.–3 p.m."])
            assert sql("select count(*) from \"WorkSchedule\" w join \"Technician\" t on t.id=w.\"technicianId\" where t.name='Lucía'") == "7"
        _()

        @step("Configuración saves the studio WhatsApp and Instagram; a WhatsApp number without the country code is explained")
        def _():
            tab("Configuración")
            owner.get_by_label("WhatsApp con código de país").fill("1234 5678")
            owner.get_by_role("button", name="Guardar configuración").click()
            expect(owner.locator(".alert.error")).to_contain_text("código de país", timeout=15000)
            owner.get_by_label("WhatsApp con código de país").fill("+52 33 1234 5678")
            owner.get_by_label("Instagram").fill("https://www.instagram.com/blackrococo.gdl/")
            owner.get_by_role("button", name="Guardar configuración").click()
            expect(owner.locator(".alert.success")).to_contain_text("Configuración guardada", timeout=15000)
            expect(owner.get_by_label("Instagram")).to_have_value("blackrococo.gdl")
        _()

        @step("The deposit is one rule in Configuración: a fixed $300 per visit")
        def _():
            owner.get_by_label("Un monto fijo por cita").check()
            owner.get_by_label("Monto ($)").fill("300")
            owner.get_by_role("button", name="Guardar configuración").click()
            expect(owner.locator(".alert.success")).to_contain_text("Configuración guardada", timeout=15000)
            assert sql("select \"depositMode\" || ':' || \"depositFixedCents\" from \"SalonSettings\"") == "FIXED:30000"
        _()

        @step("Galería in the admin explains that photos need the storage key; the public Galería invites to Instagram")
        def _():
            tab("Galería")
            expect(owner.locator(".notice", has_text="Las fotos aún no están conectadas")).to_be_visible(timeout=15000)
            expect(owner.locator(".photo-picker")).to_have_count(0)
            page = owner_ctx.new_page()
            page.goto(f"{BASE}/galeria")
            expect(page.get_by_role("heading", name="Muy pronto verás aquí nuestros trabajos")).to_be_visible()
            expect(page.get_by_role("link", name="Seguir @blackrococo.gdl en Instagram")).to_have_attribute("href", "https://instagram.com/blackrococo.gdl")
            # Empty, it stays out of search results and the sitemap, and does not promise photos to tap.
            expect(page.locator('meta[name="robots"]')).to_have_attribute("content", re.compile("noindex"))
            expect(page.locator(".page-hero")).not_to_contain_text("Toca una foto")
            page.goto(f"{BASE}/sitemap.xml")
            assert "/galeria" not in page.content(), "an empty gallery is in the sitemap"
            page.close()
        _()

        @step("Página de inicio: she changes the title and adds her Google rating; the home page shows them, photos wait for the storage key")
        def _():
            tab("Página de inicio")
            expect(owner.locator(".notice", has_text="Las fotos aún no están conectadas")).to_be_visible(timeout=15000)
            owner.get_by_label("Título (español)").first.fill("Manicura rusa en Zapopan")
            owner.get_by_label("Título (English)").first.fill("Russian manicure in Zapopan")
            # 1.20: the highlights are hers to edit; the Google rating shows unless she unticks it (1.22).
            first_highlight = owner.locator(".hp-highlight").first
            first_highlight.get_by_label("Cifra").fill("4,000+")
            expect(owner.get_by_label("Mostrar también la calificación de Google")).to_be_checked()
            open_group("Reseñas")
            owner.get_by_label("Enlace a tu perfil de Google").fill("https://www.google.com/maps/place/?q=place_id:ChIJTEST1234567890")
            owner.get_by_label("Calificación", exact=True).fill("4.9")
            owner.get_by_label("Número de reseñas").fill("23")
            open_group("Secciones visibles")
            owner.get_by_label("Eventos y empresas").uncheck()
            owner.get_by_role("button", name="Guardar página de inicio").click()
            expect(owner.locator(".alert.success", has_text="Página de inicio guardada")).to_be_visible(timeout=15000)
            page = owner_ctx.new_page()
            page.goto(f"{BASE}/")
            expect(page.get_by_role("heading", level=1)).to_have_text("Manicura rusa en Zapopan")
            highlights = page.locator(".hm20-highlights")
            expect(highlights).to_contain_text("4,000+")
            expect(highlights).to_contain_text("clientas satisfechas")
            expect(highlights).to_contain_text("23 reseñas en Google")
            expect(highlights.locator("a")).to_have_attribute("href", re.compile("place_id:ChIJTEST"))
            expect(page.locator(".hm20-groups")).to_have_count(0)
            # The same page in English, with her English title and the English highlights.
            page.get_by_role("link", name="EN, English").first.click()
            expect(page).to_have_url(re.compile(r"/en$"))
            expect(page.locator("html")).to_have_attribute("lang", "en")
            expect(page.get_by_role("heading", level=1)).to_have_text("Russian manicure in Zapopan")
            expect(page.locator(".hm20-highlights")).to_contain_text("happy clients")
            page.close()
            open_group("Secciones visibles")
            owner.get_by_label("Eventos y empresas").check()
            owner.get_by_role("button", name="Guardar página de inicio").click()
            expect(owner.locator(".alert.success", has_text="Página de inicio guardada")).to_be_visible(timeout=15000)
            tab("Configuración")
            expect(owner.locator(".calendar-settings")).to_contain_text("Falta la clave de Google en Railway", timeout=15000)
        _()

        @step("1.19: an announcement with an end date shows above every public page; the guides answer questions and lead to booking")
        def _():
            tab("Página de inicio")
            open_group("Aviso arriba de la página")
            owner.get_by_label("Texto del aviso (español)").fill("Agenda de enero abierta")
            owner.get_by_label("Texto del aviso (English)").fill("January bookings are open")
            owner.get_by_label("Enlace (opcional)").fill("/booking")
            owner.get_by_label("Mostrar hasta (incluido)").fill("2099-12-31")
            owner.get_by_role("button", name="Guardar página de inicio").click()
            expect(owner.locator(".alert.success", has_text="Página de inicio guardada")).to_be_visible(timeout=15000)
            page = owner_ctx.new_page()
            page.goto(f"{BASE}/servicios")
            expect(page.locator(".site-announcement a")).to_have_text("Agenda de enero abierta")
            expect(page.locator(".site-announcement a")).to_have_attribute("href", "/booking")
            page.goto(f"{BASE}/en/servicios")
            expect(page.locator(".site-announcement a")).to_have_text("January bookings are open")
            page.goto(f"{BASE}/guias")
            expect(page.get_by_role("heading", level=1)).to_have_text("Guías")
            page.get_by_role("link", name="¿Qué es la manicura rusa?").click()
            expect(page).to_have_url(re.compile(r"/guias/que-es-la-manicura-rusa$"))
            expect(page.locator(".crumbs")).to_contain_text("Guías")
            page.get_by_text("¿Cada cuánto me hago la manicura rusa?").click()
            expect(page.locator(".hm-faq details[open] p")).to_contain_text("tres o cuatro semanas")
            expect(page.locator(".gd-more a")).to_have_count(2)
            page.get_by_role("link", name="Reservar cita").last.click()
            expect(page).to_have_url(re.compile(r"/booking"))
            page.close()
            # Past its end date it disappears without anyone remembering to remove it.
            tab("Página de inicio")
            open_group("Aviso arriba de la página")
            owner.get_by_label("Mostrar hasta (incluido)").fill("2020-01-01")
            owner.get_by_role("button", name="Guardar página de inicio").click()
            expect(owner.locator(".alert.success", has_text="Página de inicio guardada")).to_be_visible(timeout=15000)
            page = owner_ctx.new_page()
            page.goto(f"{BASE}/")
            expect(page.locator(".site-announcement")).to_have_count(0)
            page.close()
        _()

        @step("A client leaves a review on the home page; it shows only after the owner publishes it, with her reply")
        def _():
            ctx = browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, locale="es-MX")
            page = ctx.new_page()
            page.goto(f"{BASE}/#resenas")
            page.get_by_role("button", name="Escribir una reseña").click()
            page.get_by_role("button", name="Enviar reseña").click()
            expect(page.locator(".rv-form .alert.error")).to_have_text("Elige de 1 a 5 estrellas.")
            page.locator(".rv-stars label").nth(4).click()
            page.get_by_label("Tu nombre").fill("Lucía Fernández")
            page.get_by_label("Tu reseña").fill("Me encantó la manicura rusa, súper limpia y puntual.")
            page.get_by_role("button", name="Enviar reseña").click()
            expect(page.locator(".rv-done")).to_contain_text("¡Gracias por tu reseña!", timeout=15000)
            expect(page.locator(".rv-done a", has_text="Compártela también en Google")).to_have_attribute("href", re.compile(r"writereview\?placeid=ChIJTEST"))
            page.reload()
            expect(page.locator(".hm-review-list")).to_have_count(0)
            tab("Reseñas")
            item = owner.locator(".review-admin-list li", has_text="Lucía F.")
            expect(item).to_contain_text("Me encantó", timeout=15000)
            item.get_by_role("button", name="Responder").click()
            owner.get_by_label(re.compile("Tu respuesta")).fill("¡Gracias, Lucía!")
            owner.get_by_role("button", name="Guardar respuesta").click()
            expect(owner.locator(".alert.success", has_text="Respuesta guardada")).to_be_visible(timeout=15000)
            owner.locator(".review-admin-list li", has_text="Lucía F.").get_by_role("button", name="Publicar").click()
            expect(owner.locator(".alert.success", has_text="Reseña publicada")).to_be_visible(timeout=15000)
            page.reload()
            review = page.locator(".hm-review-list li", has_text="Lucía F.")
            expect(review).to_contain_text("Respuesta del estudio: ¡Gracias, Lucía!")
            expect(page.locator(".hm-review-summary")).to_contain_text("en este sitio (1)")
            ctx.close()
        _()

        @step("Gallery photos show as a grid, open full screen, move with the arrow keys and close with Escape")
        def _():
            sql("insert into \"GalleryPhoto\" (id, path, width, height, \"sortOrder\") select 'e2e-g' || n, 'gallery/e2e-' || n || '.jpg', 1200, 1600, n from generate_series(1, 5) n")
            page = owner_ctx.new_page()
            page.goto(f"{BASE}/galeria")
            expect(page.locator(".gallery-grid li")).to_have_count(5)
            assert "noindex" not in (page.locator('meta[name="robots"]').first.get_attribute("content") or ""), "the gallery with photos is hidden from search"
            page.get_by_role("button", name="Ver trabajo 2 de 5").click()
            viewer = page.get_by_role("dialog")
            expect(viewer).to_contain_text("2 / 5")
            page.keyboard.press("ArrowRight")
            expect(viewer).to_contain_text("3 / 5", timeout=5000)
            page.keyboard.press("Escape")
            expect(viewer).to_have_count(0)
            page.goto(f"{BASE}/")
            expect(page.get_by_role("link", name="Ver galería")).to_have_attribute("href", "/galeria")
            page.goto(f"{BASE}/sitemap.xml")
            assert "/galeria</loc>" in page.content(), "the gallery with photos is missing from the sitemap"
            page.close()
            sql("delete from \"GalleryPhoto\" where id like 'e2e-g%'")  # their files do not exist here
        _()

        @step("A service nobody with hours performs is flagged in Servicios and hidden from clients")
        def _():
            sql("insert into \"Service\" (id, name, \"categoryId\", \"priceCents\", \"durationMinutes\", \"depositCents\", \"updatedAt\") values ('e2e-orphan','Servicio sin especialista','seed-cat-manos',10000,30,0,now())")
            try:
                tab("Agenda")
                tab("Servicios")
                expect(owner.locator(".notice", has_text="Nadie con horario realiza «Servicio sin especialista»")).to_be_visible(timeout=15000)
                page = owner_ctx.new_page()
                page.goto(f"{BASE}/booking")
                expect(page.locator(".bk-pick").first).to_be_visible()
                assert "Servicio sin especialista" not in page.content()
                page.close()
            finally:
                sql("delete from \"Service\" where id='e2e-orphan'")
        _()

        # ---------------- Journey 2: a guest books from her phone ----------------
        print("Journey 2 · Guest books from her phone")
        guest_ctx = browser.new_context(**phone)
        guest = guest_ctx.new_page()

        @step("The menu opens straight on the services, with a tab per category and nothing to scroll sideways")
        def _():
            guest.goto(f"{BASE}/booking")
            expect(guest.locator(".bk-cats button")).to_have_text(["Manos", "Pies", "Paquetes"])
            expect(guest.locator(".bk-sub h3")).to_have_text(["Gel", "Extensiones", "Retiro de producto", "Gelish"])
            expect(guest.locator(".bk-bar")).to_be_hidden()
            # 1.17.1: no packages box above the menu; "Paquetes" is a tab like the others.
            expect(guest.locator(".bk-promo")).to_have_count(0)
            assert guest.evaluate("document.documentElement.scrollWidth <= innerWidth")
            shot(guest, "03-booking-menu")
        _()

        @step("One tap adds a service: it is ticked and the bar shows it with its price")
        def _():
            item = guest.locator(".bk-item", has_text="Gelish con diseño")
            expect(item).to_contain_text("$450.50")
            expect(item).to_contain_text("1 h")
            item.locator(".bk-pick").click()
            expect(item.locator(".bk-pick")).to_have_attribute("aria-pressed", "true")
            expect(guest.locator(".bk-cats button", has_text="Manos")).to_contain_text("1")
            expect(guest.locator(".bk-bar")).to_contain_text("Gelish con diseño")
            expect(guest.locator(".bk-bar")).to_contain_text("$450.50")
            # The bundle that contains it offers the rest for less ($900 − $450.50 instead of $550),
            # as the one suggestion, in the bar (1.17.1): no card at the top of the list.
            expect(guest.locator(".bk-offer")).to_have_count(0)
            expect(guest.locator(".bk-bar .bk-nudge")).to_have_text("+ Pedicure spa por solo $449.50 (ahorras $100.50)")
            shot(guest, "04-booking-service")
        _()

        @step("Adding Pies to Manos: both are done at the same time, so the visit lasts the longest one (1 h 15 min), and prices add up")
        def _():
            guest.get_by_role("tab", name="Pies").click()
            guest.locator(".bk-item", has_text="Pedicure spa").locator(".bk-pick").click()
            bar = guest.locator(".bk-bar")
            expect(bar).to_contain_text("Gelish con diseño + Pedicure spa")
            expect(guest.get_by_test_id("visit-length")).to_have_text("1 h 15 min, al mismo tiempo")
            expect(bar).to_contain_text("$1,000.50")
            expect(guest.locator(".bk-bar .bk-nudge")).to_have_text("Ahorra $100.50: cambia al paquete Manos y pies")
        _()

        @step("A long Manos service suggests Pies at no extra time: the bar says so and Pies marks what fits")
        def _():
            page = guest_ctx.new_page()
            page.goto(f"{BASE}/booking")
            page.locator(".bk-item", has_text="Uñas acrílicas").locator(".bk-pick").click()
            nudge = page.locator(".bk-bar .bk-nudge")
            expect(nudge).to_have_text("+ Agrega pies sin alargar tu visita")
            nudge.click()
            expect(page.get_by_role("tab", name="Pies")).to_have_attribute("aria-selected", "true")
            spa = page.locator(".bk-item", has_text="Pedicure spa")
            expect(spa.locator(".bk-tag.fits")).to_have_text("Sin tiempo extra")
            spa.locator(".bk-pick").click()
            expect(page.get_by_test_id("visit-length")).to_have_text("2 h, al mismo tiempo")
            expect(page.locator(".bk-nudge")).to_have_count(0)
            expect(spa.locator(".bk-tag.fits")).to_have_count(0)
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
            shot(page, "04b-booking-fits")
            page.close()
        _()

        @step("Times fit the whole visit and show when it ends; she picks who does Manos, another specialist does Pies at the same time")
        def _():
            guest.locator(".bk-bar").get_by_role("button", name="Elegir horario").click()
            expect(guest.get_by_role("heading", name="¿Cuándo te esperamos?")).to_be_visible()
            # 1.16: the salon assigns the specialist; the picker opens only when she asks for it.
            expect(guest.locator(".bk-field", has_text="Con quién")).to_have_count(0)
            guest.get_by_role("button", name="¿Prefieres a alguien?").click()
            field = guest.locator(".bk-field", has_text="Con quién (Manos)")
            expect(field).to_contain_text("Pies lo hace otra especialista al mismo tiempo.")
            expect(field.locator("button")).to_have_text(["Sin preferencia", "Camila", "Lucía", "Mariana", "Sofía"])
            guest.locator(".bk-day-more input").fill(tuesday)
            expect(guest.locator(".visit-plan-option").first).to_be_visible(timeout=20000)
            expect(guest.locator(".bk-period h3").first).to_have_text("Mañana")
            starts = [option.get_attribute("data-start") for option in guest.locator(".visit-plan-option").all()]
            assert len(starts) == len(set(starts)), "with no preference a time is listed more than once"
            assert guest.evaluate("document.documentElement.scrollWidth <= innerWidth"), "horizontal scrolling on the time step"
            first = guest.locator(".visit-plan-option").first
            state["guest_start"] = first.get_attribute("data-start") or ""
            state["guest_clock"] = clock(first.inner_text())
            start = dt.datetime.fromisoformat(state["guest_start"].replace("Z", "+00:00")) - dt.timedelta(hours=6)
            ends = start + dt.timedelta(minutes=75)
            expect(first).to_contain_text(f"hasta {ends:%I:%M}")
            # 1.17.1: "a la vez" is said once above the times, not "Ahorras 1 h" on every card.
            expect(guest.locator(".bk-together-note")).to_have_text("Manos y Pies a la vez, con dos especialistas.")
            expect(first).not_to_contain_text("Ahorras")
            assert len(set((first.get_attribute("data-technicians") or "").split(","))) == 2, "manos and pies need two specialists"
            shot(guest, "05-booking-times")
            first.click()
            # Choosing a time holds it and goes straight to her details.
            expect(guest.get_by_role("heading", name="Tus datos")).to_be_visible(timeout=15000)
            expect(guest.locator(".hold-banner")).to_contain_text("Tu horario sigue apartado")
        _()

        @step("Her details step shows the exact total (paid at the salon) and the anticipo that confirms the cita")
        def _():
            guest.get_by_label("Nombre completo").fill(GUEST["name"])
            guest.get_by_label("Teléfono", exact=True).fill(GUEST["phone"])
            expect(guest.get_by_test_id("summary-when")).to_have_attribute("data-start", state["guest_start"])
            # The time range sits in the heading (1.17.1).
            expect(guest.get_by_test_id("summary-when")).to_contain_text(re.compile(r"\d{1,2}:\d{2} [ap]\.m\. – \d{1,2}:\d{2} [ap]\.m\."))
            expect(guest.get_by_test_id("final-total")).to_have_text("$1,000.50")
            expect(guest.get_by_test_id("deposit-due")).to_have_text("$300")
            # 1.17: the anticipo is not taken off; the whole total is paid at the salon.
            expect(guest.locator(".price-summary .total")).to_contain_text("lo pagas en el salón")
            expect(guest.get_by_test_id("balance-due")).to_have_count(0)
            # 1.17.1: no checkbox; the policy is one line under an always-active button.
            button = guest.get_by_role("button", name="Reservar mi cita")
            expect(button).to_be_enabled()
            expect(guest.locator(".policy-check")).to_have_count(0)
            expect(guest.locator(".bk-policy-line")).to_contain_text("Al reservar aceptas la política del estudio")
            shot(guest, "06-booking-details")
            button.click()
            guest.wait_for_url(re.compile(r"/appointment/manage"), timeout=20000)
            state["manage_url"] = guest.url
            expect(guest.locator('[data-testid="status-banner"]')).to_contain_text("Falta tu anticipo para confirmar", timeout=15000)
            expect(guest.locator(".payment-due")).to_contain_text("anticipo de $300")
            expect(guest.locator(".appointment-price")).to_contain_text("$1,000.50")
            expect(guest.locator(".vs-time")).to_contain_text(state["guest_clock"])
            # 1.16: a short summary; who does each service is decided at the salon.
            for name in ["Camila", "Lucía", "Mariana", "Sofía"]:
                expect(guest.locator(".visit-summary")).not_to_contain_text(name)
            saved = sql(f"select a.\"bookedPriceCents\", a.\"bookedDepositCents\", a.status from \"Appointment\" a join \"Customer\" c on c.id=a.\"customerId\" where c.\"phoneE164\"='{GUEST['e164']}'")
            assert saved == "100050|30000|PENDING", saved
            together = sql(f"select count(distinct i.\"startAt\") || '|' || count(distinct i.\"technicianId\") || '|' || a.\"bookedDurationMinutes\" from \"AppointmentItem\" i join \"Appointment\" a on a.id=i.\"appointmentId\" join \"Customer\" c on c.id=a.\"customerId\" where c.\"phoneE164\"='{GUEST['e164']}' group by a.\"bookedDurationMinutes\"")
            assert together == "1|2|75", together
            shot(guest, "07-booking-received")
        _()

        @step("On Sunday (closed) she is offered the next days with times, and one tap opens them")
        def _():
            guest.goto(f"{BASE}/booking?service=seed-retiro-gel&date={sunday}")
            guest.locator(".bk-bar").get_by_role("button", name="Elegir horario").click()
            expect(guest.locator(".bk-none")).to_contain_text("No quedan horarios este día", timeout=20000)
            suggestions = guest.locator(".bk-none button")
            expect(suggestions).to_have_count(3)
            suggestions.first.click()
            expect(guest.locator(".visit-plan-option").first).to_be_visible(timeout=20000)
        _()

        @step("When today has no times left, the booking opens on the first day with times and says so")
        def _():
            from zoneinfo import ZoneInfo
            weekday = (dt.datetime.now(ZoneInfo("America/Mexico_City")).isoweekday()) % 7  # 0 = Sunday, as stored
            saved = sql(f"select string_agg(id || ',' || \"technicianId\" || ',' || \"startMinutes\" || ',' || \"endMinutes\", ';') from \"WorkSchedule\" where \"dayOfWeek\"={weekday}")
            sql(f"delete from \"WorkSchedule\" where \"dayOfWeek\"={weekday}")
            try:
                page = guest_ctx.new_page()
                page.goto(f"{BASE}/booking?service=seed-retiro-gel")
                page.locator(".bk-bar").get_by_role("button", name="Elegir horario").click()
                expect(page.locator(".notice")).to_contain_text("Hoy ya no quedan horarios: te mostramos el", timeout=20000)
                expect(page.locator(".visit-plan-option").first).to_be_visible(timeout=20000)
                expect(page.locator(".bk-none")).to_have_count(0)
                # A day she taps herself is respected, even when it has nothing.
                page.locator(".bk-day-more input").fill(sunday)
                expect(page.locator(".bk-none")).to_contain_text("No quedan horarios este día", timeout=20000)
                page.close()
            finally:
                for row in filter(None, (saved or "").split(";")):
                    rid, tech, start, end = row.split(",")
                    sql(f"insert into \"WorkSchedule\" (id, \"technicianId\", \"dayOfWeek\", \"startMinutes\", \"endMinutes\") values ('{rid}', '{tech}', {weekday}, {start}, {end})")
        _()

        @step("If times cannot load she reads Spanish guidance with “Reintentar”, and retrying works")
        def _():
            guest.route("**/api/public/availability", lambda route: route.fulfill(status=503, content_type="application/json", body='{"error":"x"}'))
            guest.goto(f"{BASE}/booking?service=seed-retiro-gel&date={wednesday}")
            guest.locator(".bk-bar").get_by_role("button", name="Elegir horario").click()
            alert = guest.locator(".alert.error")
            expect(alert).to_contain_text("x", timeout=15000)
            guest.unroute("**/api/public/availability")
            guest.route("**/api/public/availability", lambda route: route.abort())
            guest.locator(".bk-day-more input").fill(thursday)
            expect(alert).to_contain_text("No pudimos consultar los horarios. Revisa tu conexión", timeout=15000)
            expect(guest.get_by_text("Failed to fetch")).to_have_count(0)
            guest.unroute("**/api/public/availability")
            alert.get_by_role("button", name="Reintentar").click()
            expect(guest.locator(".visit-plan-option").first).to_be_visible(timeout=20000)
            expect(alert).to_have_count(0)
        _()

        @step("A bundle from the Paquetes tab is booked at its own price ($900), with Manos and Pies at the same time")
        def _():
            bundle_id = sql("select id from \"ServiceBundle\" where name='Manos y pies'")
            page = guest_ctx.new_page()
            page.goto(f"{BASE}/booking?paquete={bundle_id}")
            expect(page.get_by_role("tab", name="Paquetes")).to_have_attribute("aria-selected", "true")
            item = page.locator(".bk-item", has_text="Manos y pies")
            expect(item.locator(".bk-pick")).to_have_attribute("aria-pressed", "true")
            expect(item).to_contain_text("Incluye Gelish con diseño + Pedicure spa") if item.locator(".bk-includes").count() else expect(item).to_contain_text("Gelish con diseño + Pedicure spa")
            expect(item.locator("s")).to_have_text("$1,000.50")
            expect(page.get_by_test_id("visit-length")).to_have_text("1 h 15 min, al mismo tiempo")
            expect(page.locator(".bk-bar")).to_contain_text("$900")
            page.locator(".bk-bar").get_by_role("button", name="Elegir horario").click()
            page.locator(".bk-day-more input").fill(wednesday)
            page.locator(".visit-plan-option").first.click(timeout=20000)
            expect(page.get_by_role("heading", name="Tus datos")).to_be_visible(timeout=15000)
            expect(page.locator(".bk-review")).to_contain_text("Paquete Manos y pies")
            expect(page.get_by_test_id("final-total")).to_have_text("$900")
            expect(page.get_by_test_id("deposit-due")).to_have_text("$300")
            page.get_by_label("Nombre completo").fill("Paquete Clienta")
            page.get_by_label("Teléfono", exact=True).fill("33 3333 5555")
            page.get_by_role("button", name="Reservar mi cita").click()
            page.wait_for_url(re.compile(r"/appointment/manage"), timeout=20000)
            saved = sql("select a.\"bookedServiceName\" || '|' || a.\"bookedPriceCents\" || '|' || a.\"bookedDurationMinutes\" || '|' || (select sum(i.\"bookedPriceCents\") from \"AppointmentItem\" i where i.\"appointmentId\"=a.id and i.\"bookedBundleName\"='Manos y pies') from \"Appointment\" a join \"Customer\" c on c.id=a.\"customerId\" where c.\"phoneE164\"='+523333335555'")
            assert saved == "Paquete Manos y pies|90000|75|90000", saved
            page.close()
        _()

        @step("Every “Reservar” link shows what she chose at the top of the booking, on screen without scrolling")
        def _():
            on_screen = """() => { const row = document.querySelector('[data-testid="already-chosen"] .bk-pick[aria-pressed="true"] strong');
                if (!row) return "not shown"; const box = row.getBoundingClientRect();
                const hit = document.elementFromPoint(box.x + 12, box.y + box.height / 2);
                return hit && (hit === row || row.parentElement.contains(hit)) ? "ok" : `hidden at ${Math.round(box.y)} of ${innerHeight}`; }"""
            page = guest_ctx.new_page()
            links = set()
            for start in ("/", "/en", "/servicios"):
                page.goto(f"{BASE}{start}", wait_until="networkidle")
                hrefs = lambda: page.eval_on_selector_all("a[href]", "els => els.map(e => e.getAttribute('href'))")
                found = hrefs()
                if start != "/servicios":  # the other tab of the menu
                    for index in range(page.locator(".sm-tabs [role=tab]").count()):
                        page.locator(".sm-tabs [role=tab]").nth(index).click()
                        found += hrefs()
                links |= {href for href in found if re.search(r"/booking\?(.*&)?(service|paquete)=", href)}
                for detail in {href for href in found if re.search(r"/servicios/[^#?]+$", href)}:
                    html = page.request.get(f"{BASE}{detail}").text()
                    links |= set(re.findall(r'href="((?:/en)?/booking\?(?:service|paquete)=[^"&]+)"', html))
            assert len(links) >= 8, links
            bad = []
            for width, height in ((360, 640), (390, 844), (820, 1180), (1366, 768)):
                page.set_viewport_size({"width": width, "height": height})
                for href in sorted(links):
                    page.goto(f"{BASE}{href}", wait_until="load")
                    page.locator(".bk-bar").wait_for()
                    if (result := page.evaluate(on_screen)) != "ok":
                        bad.append(f"{width}px {href}: {result}")
            assert not bad, f"{len(bad)} of {4 * len(links)}: " + "; ".join(bad[:8])
            # Chosen from the menu, then back from the times: her choice comes first too, and only once.
            page.goto(f"{BASE}/booking", wait_until="networkidle")
            expect(page.get_by_test_id("already-chosen")).to_have_count(0)
            last = page.locator(".bk-pick").last
            name = last.locator("strong").inner_text()
            last.click()
            skip_extras(page)
            page.locator(".bk-bar").get_by_role("button", name="Elegir horario").click()
            page.locator(".bk-bar").get_by_role("button", name="Cambiar").click()
            expect(page.get_by_test_id("already-chosen")).to_contain_text(name)
            expect(page.locator(".bk-pick strong", has_text=re.compile(f"^{re.escape(name)}$"))).to_have_count(1)
            # Taken off, it goes back to its place in the menu.
            page.get_by_test_id("already-chosen").locator(".bk-pick").click()
            expect(page.get_by_test_id("already-chosen")).to_have_count(0)
            expect(page.locator(".bk-pick[aria-pressed=true]")).to_have_count(0)
            page.close()
        _()

        # ---------------- Journey 3: staff work the booking ----------------
        print("Journey 3 · Staff confirm the deposit, the client cancels")

        def open_in_agenda(day: str, name: str):
            """The calendar's day view: go to the day and tap the client's block."""
            if owner.locator(".drawer").count():
                owner.keyboard.press("Escape")
            tab("Agenda")
            owner.get_by_role("tab", name="Día").click()
            owner.locator(".agenda-date input").fill(day)
            owner.locator(".cal-block", has_text=name).first.click(timeout=15000)
            expect(owner.locator(".detail-panel")).to_contain_text(name)

        @step("The visit is in the agenda; confirming the transfer confirms it for the client")
        def _():
            open_in_agenda(tuesday, GUEST["name"])
            # Manos and Pies at the same time: one block in each specialist's column.
            expect(owner.locator(".cal-block", has_text=GUEST["name"])).to_have_count(2)
            shot(owner, "08a-agenda-day")
            panel = owner.locator(".detail-panel")
            expect(panel).to_contain_text("Gelish con diseño")
            panel.locator("summary", has_text="Confirmar depósito").click()
            panel.get_by_role("button", name="Transferencia").click()
            expect(panel.locator("summary", has_text="Confirmar depósito")).to_have_count(0, timeout=15000)
            guest.goto(state["manage_url"])
            expect(guest.locator('[data-testid="status-banner"]')).to_contain_text("Cita confirmada", timeout=15000)
            expect(guest.locator(".payment-due")).to_have_count(0)
            assert sql(f"select method from \"Payment\" p join \"Appointment\" a on a.id=p.\"appointmentId\" join \"Customer\" c on c.id=a.\"customerId\" where c.\"phoneE164\"='{GUEST['e164']}'") == "TRANSFER"
        _()

        @step("She cancels on time from her link: no refund, her anticipo stays for her next cita (1.17)")
        def _():
            guest.get_by_role("button", name="Cancelar visita").click()
            guest.get_by_role("button", name="No, conservarla").click()
            expect(guest.locator('[data-testid="status-banner"]')).to_contain_text("Cita confirmada")
            guest.get_by_role("button", name="Cancelar visita").click()
            guest.get_by_role("button", name="Sí, cancelar").click()
            expect(guest.locator('[data-testid="status-banner"]')).to_contain_text("Cita cancelada", timeout=15000)
            expect(guest.get_by_text("reembolso")).to_have_count(0)
            # A cancelled visit leaves the calendar (nothing waits for a refund any more).
            assert sql(f"select a.\"paymentStatus\" from \"Appointment\" a join \"Customer\" c on c.id=a.\"customerId\" where c.\"phoneE164\"='{GUEST['e164']}'") == "PAID"
            assert sql(f"select \"anticipoPaid\" from \"Customer\" where \"phoneE164\"='{GUEST['e164']}'") == "t"
        _()

        # ---------------- Journey 4: "Mi cuenta" ----------------
        print("Journey 4 · Mi cuenta")

        @step("Signing up with the number she booked with links her history; nothing is stored before the code")
        def _():
            guest.goto(f"{BASE}/customer")
            guest.get_by_role("tab", name="Crear cuenta").click()
            guest.get_by_label("Nombre y apellido").fill(GUEST["name"])
            guest.get_by_label("WhatsApp", exact=True).fill(GUEST["phone"])
            guest.get_by_label("Día", exact=True).select_option("14")
            guest.get_by_label("Mes", exact=True).select_option("3")
            guest.locator(".checkbox-line input").check()
            guest.get_by_role("button", name="Recibir código por WhatsApp").click()
            expect(guest.get_by_role("heading", name="Revisa tu WhatsApp")).to_be_visible(timeout=15000)
            assert sql(f"select count(*) from \"Customer\" where \"phoneE164\"='{GUEST['e164']}' and \"registeredAt\" is not null") == "0"
            guest.get_by_label("Código").fill("000000" if latest_code(GUEST["e164"]) != "000000" else "111111")
            guest.get_by_role("button", name="Crear mi cuenta").click()
            expect(guest.locator(".alert.error")).to_be_visible(timeout=15000)
            guest.get_by_label("Código").fill(latest_code(GUEST["e164"]))
            guest.get_by_role("button", name="Crear mi cuenta").click()
            expect(guest.get_by_role("heading", name="Hola, Mariana")).to_be_visible(timeout=15000)
            expect(guest.locator("section", has=guest.get_by_role("heading", name="Historial"))).to_contain_text("Gelish con diseño")
            shot(guest, "08-mi-cuenta")
        _()

        @step("She saves an allergy note, and the specialist sees it in the agenda before the service")
        def _():
            guest.get_by_label("Alergias o cuidados").fill("Sensible a acrilatos")
            guest.get_by_role("button", name="Guardar", exact=True).click()
            expect(guest.get_by_text("Guardamos tus datos.")).to_be_visible(timeout=15000)
            guest.locator("section", has=guest.get_by_role("heading", name="Historial")).get_by_role("link", name="Reservar de nuevo").first.click()
            guest.wait_for_url(re.compile(r"/booking\?service="))
            expect(guest.locator(".bk-bar")).to_contain_text("Gelish con diseño")
            guest.locator(".bk-bar").get_by_role("button", name="Elegir horario").click()
            guest.locator(".bk-day-more input").fill(friday)
            guest.locator(".visit-plan-option").first.click(timeout=20000)
            expect(guest.locator(".hold-banner")).to_be_visible(timeout=15000)
            guest.get_by_label("Nombre completo").fill(GUEST["name"])
            guest.get_by_label("Teléfono", exact=True).fill(GUEST["phone"])
            guest.get_by_role("button", name=BOOK_BUTTON).click()
            guest.wait_for_url(re.compile(r"/appointment/manage"), timeout=20000)
            # 1.17: she already left her anticipo, so this cita is confirmed at once, with nothing to pay now.
            expect(guest.locator('[data-testid="status-banner"]')).to_contain_text("Cita confirmada", timeout=15000)
            expect(guest.locator(".payment-due")).to_have_count(0)
            open_in_agenda(friday, GUEST["name"])
            expect(owner.locator(".detail-panel")).to_contain_text("Sensible a acrilatos")
            expect(owner.locator(".detail-panel")).to_contain_text("Con su anticipo")
            expect(owner.locator(".detail-panel").get_by_test_id("anticipo-chip")).to_have_text(re.compile(r"^Anticipo pagado · \$300"))
            guest.goto(f"{BASE}/customer")
            expect(guest.locator("section", has=guest.get_by_role("heading", name="Próximas citas"))).to_contain_text("Gelish con diseño", timeout=15000)
        _()

        @step("1.17: “No asistió” comes with “Quitar su anticipo” ticked and its note; Clientes keeps the record, her profile and history")
        def _():
            panel = owner.locator(".detail-panel")
            panel.get_by_role("button", name="No asistió").click()
            ask = panel.get_by_role("group", name="Marcar no asistió")
            expect(ask.get_by_label("Quitar su anticipo")).to_be_checked()
            expect(ask.get_by_label("Por qué se quita")).to_have_value(re.compile(r"^No asistió a su cita del \d+ \w+\.$"))
            shot(owner, "08c-no-show-anticipo")
            ask.get_by_role("button", name="Marcar no asistió").click()
            expect(panel.get_by_test_id("anticipo-chip")).to_have_text("Sin anticipo", timeout=15000)
            assert sql(f"select \"anticipoPaid\" from \"Customer\" where \"phoneE164\"='{GUEST['e164']}'") == "f"
            owner.keyboard.press("Escape")
            tab("Clientes")
            owner.locator(".filter-search input").fill("Mariana")
            owner.locator(".filter-bar").get_by_role("button", name="Buscar").click()
            owner.locator(".list-row", has_text=GUEST["name"]).first.click()
            detail = owner.locator(".customer-detail")
            expect(detail.get_by_label("Anticipo pagado")).not_to_be_checked(timeout=15000)
            detail.locator(".anticipo-history summary").click()
            expect(detail.locator(".anticipo-history")).to_contain_text("Quitado")
            expect(detail.locator(".anticipo-history")).to_contain_text("No asistió a su cita del")
            expect(detail.locator(".anticipo-history")).to_contain_text("Recibido por transferencia")
            detail.get_by_role("button", name="Editar").click()
            detail.get_by_label("Bebida preferida").fill("Capuchino")
            detail.get_by_role("button", name="Almendra").click()
            detail.get_by_role("button", name="Media").click()
            detail.get_by_label("Estilo y gustos").fill("Diseños finos, tonos nude")
            detail.get_by_role("button", name="Guardar perfil").click()
            expect(detail.get_by_text("Perfil guardado.")).to_be_visible(timeout=15000)
            expect(detail.locator(".cp-rows")).to_contain_text("Capuchino")
            expect(detail.locator(".history")).to_contain_text("Gelish con diseño")
            shot(owner, "08d-clientes-perfil")
            # Ticking it by hand (she paid at the salon) asks nothing more than an optional note.
            detail.get_by_label("Anticipo pagado").check()
            detail.get_by_role("group", name="Marcar anticipo pagado").get_by_role("button", name="Marcar como pagado").click()
            expect(detail.get_by_text("Anticipo marcado como pagado.")).to_be_visible(timeout=15000)
            assert sql(f"select \"anticipoPaid\" || ':' || coalesce(\"favoriteDrink\", '') from \"Customer\" where \"phoneE164\"='{GUEST['e164']}'") == "true:Capuchino"
        _()

        @step("Logging out and back in takes a new code; an unknown number gets the same answer")
        def _():
            guest.get_by_role("button", name="Cerrar sesión").click()
            guest.get_by_role("tab", name="Ya tengo cuenta").click()
            guest.get_by_label("WhatsApp", exact=True).fill("33 9999 0000")
            guest.get_by_role("button", name="Recibir código por WhatsApp").click()
            expect(guest.get_by_text("Si tu número tiene una cuenta")).to_be_visible(timeout=15000)
            guest.get_by_role("button", name="Cambiar número").click()
            guest.get_by_label("WhatsApp", exact=True).fill(GUEST["phone"])
            guest.get_by_role("button", name="Recibir código por WhatsApp").click()
            expect(guest.get_by_role("heading", name="Revisa tu WhatsApp")).to_be_visible(timeout=15000)
            guest.get_by_label("Código").fill(latest_code(GUEST["e164"]))
            guest.get_by_role("button", name="Entrar").click()
            expect(guest.get_by_role("heading", name="Hola, Mariana")).to_be_visible(timeout=15000)
        _()

        @step("Mobile menu at 320 px: focus stays inside, Escape, same-page anchor, navigation, resize, short screen")
        def _():
            ctx = browser.new_context(viewport={"width": 320, "height": 640}, locale="es-MX", has_touch=True, bypass_csp=True)  # wait_for_function evaluates strings, which the 1.19 security policy blocks
            page = ctx.new_page()
            inside = "el => !!el.closest('#mobile-menu, .menu-toggle')"
            page.goto(f"{BASE}/")
            page.get_by_role("button", name="Abrir menú").click()
            expect(page.locator("#mobile-menu nav a")).to_have_text(["Inicio", "Servicios", "Galería"])
            expect(page.locator("#mobile-menu .mobile-menu-personal a")).to_have_text(["Mi cita", "Mi cuenta"])
            for key in ("Tab", "Shift+Tab"):
                for _ in range(12):
                    page.keyboard.press(key)
                    assert page.evaluate(f"({inside})(document.activeElement)"), f"{key} left the open menu at 320 px"
            page.keyboard.press("Escape")
            assert page.evaluate("document.activeElement.classList.contains('menu-toggle')")
            page.get_by_role("button", name="Abrir menú").click()
            page.locator("#mobile-menu").get_by_role("link", name="Servicios").click()
            expect(page.locator("#mobile-menu")).to_be_hidden()
            page.wait_for_url(re.compile(r"/servicios$"))
            page.wait_for_function("document.activeElement && !!document.activeElement.closest('main')")
            # 1.20: "Inicio" is always there to go home.
            page.get_by_role("button", name="Abrir menú").click()
            page.locator("#mobile-menu").get_by_role("link", name="Inicio").click()
            page.wait_for_url(re.compile(r"/$"))
            page.get_by_role("button", name="Abrir menú").click()
            page.locator("#mobile-menu").get_by_role("link", name="Mi cita").click()
            page.wait_for_url(re.compile(r"/appointment"))
            page.wait_for_function("document.activeElement && !!document.activeElement.closest('main')")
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

        guest_ctx.close()

        # ---------------- Journey 5: the booked time is always the time on screen ----------------
        print("Journey 5 · Time selection with late, reordered and failed hold replies")
        slots_ctx = browser.new_context(**phone, bypass_csp=True)  # wait_for_function evaluates strings, which the 1.19 security policy blocks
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

        def open_day(day: str, service: str = "seed-retiro-gel"):
            slots.goto(f"{BASE}/booking?service={service}&date={day}")
            slots.locator(".bk-bar").get_by_role("button", name="Elegir horario").click()
            expect(slots.locator(".visit-plan-option").first).to_be_visible(timeout=20000)

        def back_to_times():
            slots.locator(".bk-steps").get_by_role("button", name="Horario").click()
            expect(slots.locator(".visit-plan-option").first).to_be_visible(timeout=15000)

        def option(start: str):
            return slots.locator(f'.visit-plan-option[data-start="{start}"]').first

        def two_times():
            options = slots.locator(".visit-plan-option")
            first = options.nth(0)
            first_start = first.get_attribute("data-start")
            for index in range(1, options.count()):
                if options.nth(index).get_attribute("data-start") != first_start:
                    return first, first_start, options.nth(index), options.nth(index).get_attribute("data-start")
            raise AssertionError("need two different times")

        def finish(name: str, phone_number: str):
            expect(slots.get_by_role("heading", name="Tus datos")).to_be_visible(timeout=15000)
            slots.get_by_label("Nombre completo").fill(name)
            slots.get_by_label("Teléfono", exact=True).fill(phone_number)

        def saved_start(e164: str) -> str:
            return sql(f"select to_char(a.\"startAt\", 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') from \"Appointment\" a join \"Customer\" c on c.id=a.\"customerId\" where c.\"phoneE164\"='{e164}'")

        @step("A late reply for an earlier time never replaces the newer choice; summary, booking and appointment page all show the newer time")
        def _():
            open_day(wednesday)
            first, first_start, second, second_start = two_times()
            second_clock = clock(second.inner_text())
            slots.evaluate("window.__holdScript = ['delay', 'release']")
            first.click()
            slots.wait_for_function("window.__delayedServed === true", timeout=15000)
            second.click()
            expect(slots.get_by_test_id("summary-when")).to_have_attribute("data-start", second_start, timeout=15000)
            slots.wait_for_function("window.__holdScript.length === 0")
            slots.wait_for_timeout(1500)  # the earlier reply has now arrived
            expect(slots.get_by_test_id("summary-when")).to_have_attribute("data-start", second_start)
            assert held_at(first_start) == "0", "the hold for the abandoned time was not released"
            assert held_at(second_start) == "1"
            back_to_times()
            selected = slots.locator(".visit-plan-option.selected")
            expect(selected).to_have_count(1)
            assert selected.get_attribute("data-start") == second_start, "the selection jumped back to the earlier time"
            slots.locator(".bk-bar").get_by_role("button", name="Continuar").click()
            finish("Daniela Ruiz", "33 5555 6601")
            expect(slots.get_by_test_id("summary-when")).to_have_attribute("data-start", second_start, timeout=15000)
            assert second_clock in slots.get_by_test_id("summary-when").inner_text()
            expect(slots.get_by_test_id("final-total")).to_have_text("$180")
            shot(slots, "09-slot-race-summary")
            slots.get_by_role("button", name=BOOK_BUTTON).click()
            slots.wait_for_url(re.compile(r"/appointment/manage"), timeout=20000)
            assert saved_start("+523355556601") == second_start
            expect(slots.locator(".vs-time")).to_contain_text(second_clock, timeout=15000)
        _()

        @step("As staff mark arrival, service and completion, the client's banner and status chip agree at each step")
        def _():
            manage_url = slots.url
            open_in_agenda(wednesday, "Daniela Ruiz")
            # Every visit asks for the salon's deposit: staff record the transfer first.
            panel = owner.locator(".detail-panel")
            panel.locator("summary", has_text="Confirmar depósito").click()
            panel.get_by_role("button", name="Transferencia").click()
            expect(panel.locator("summary", has_text="Confirmar depósito")).to_have_count(0, timeout=15000)
            slots.goto(manage_url)
            banner = slots.locator('[data-testid="status-banner"]')
            chip = slots.locator(".vs-when .status")
            expect(banner).to_contain_text("Cita confirmada", timeout=15000)
            for button, title, label in [
                ("Llegó", "Ya estás en el salón", "Llegó al salón"),
                ("En servicio", "Tu servicio está en curso", "Servicio en curso"),
                ("Completada", "Servicio completado", "Completada"),
            ]:
                owner.locator(".detail-actions").get_by_role("button", name=button, exact=True).click()
                expect(owner.locator(".detail-panel .status").first).to_have_text(button, timeout=15000)
                slots.goto(manage_url)
                expect(banner).to_contain_text(title, timeout=15000)
                expect(chip).to_have_text(label)
                expect(banner).not_to_contain_text("no confirmada")
        _()

        @step("A late reply after changing the date is ignored and its hold released")
        def _():
            open_day(wednesday)
            first, first_start, _second, _ = two_times()
            slots.evaluate("window.__delayedServed = false; window.__holdScript = ['delay']")
            first.click()
            slots.wait_for_function("window.__delayedServed === true", timeout=15000)
            slots.locator(".bk-day-more input").fill(thursday)
            expect(slots.locator(".visit-plan-option").first).to_be_visible(timeout=20000)
            slots.evaluate("window.__releaseDelayed()")
            slots.wait_for_timeout(1500)
            expect(slots.locator(".visit-plan-option.selected")).to_have_count(0)
            expect(slots.locator(".hold-banner")).to_have_count(0)
            assert held_at(first_start) == "0", "the late hold for the old date was not released"
        _()

        @step("If holding the newer time fails, nothing stays selected, the old time is let go, and she can choose again")
        def _():
            open_day(wednesday)
            first, first_start, second, second_start = two_times()
            first.click()
            expect(slots.get_by_test_id("summary-when")).to_have_attribute("data-start", first_start, timeout=15000)
            assert held_at(first_start) == "1"
            back_to_times()
            slots.evaluate("window.__holdScript = ['offline']")
            option(second_start).click()
            expect(slots.locator(".alert.error").filter(has_text="No pudimos apartar ese horario")).to_be_visible(timeout=15000)
            expect(slots.get_by_text("Failed to fetch")).to_have_count(0)
            expect(slots.locator(".visit-plan-option.selected")).to_have_count(0)
            expect(slots.locator(".hold-banner")).to_have_count(0)
            # On phones the greyed-out bar button is hidden (1.16); it stays disabled until a time is held.
            expect(slots.locator(".bk-bar .bk-bar-actions button.button")).to_be_disabled()
            expect(slots.locator(f'.visit-plan-option[data-start="{second_start}"]').first).to_be_visible()  # a dropped connection does not remove the time
            slots.wait_for_timeout(800)
            assert held_at(first_start) == "0", "the earlier hold was kept after the client chose another time"
            option(second_start).click()
            expect(slots.get_by_test_id("summary-when")).to_have_attribute("data-start", second_start, timeout=15000)
            expect(slots.locator(".hold-banner")).to_be_visible()
            assert held_at(second_start) == "1"
        _()

        def same_specialist_half_hour_apart():
            """Two options with the same specialist, the second 30 minutes after the first (they overlap on a 60-minute service)."""
            options = slots.locator(".visit-plan-option")
            seen = {}
            for index in range(options.count()):
                option = options.nth(index)
                seen[(option.get_attribute("data-technicians"), option.get_attribute("data-start"))] = option
            for (tech, start), option in seen.items():
                later = (dt.datetime.fromisoformat(start.replace("Z", "+00:00")) + dt.timedelta(minutes=30)).isoformat().replace("+00:00", ".000Z")
                if (tech, later) in seen:
                    return option, start, seen[(tech, later)], later
            raise AssertionError("need two times 30 minutes apart with the same specialist")

        @step("Switching from 10:00 to 10:30 with the same specialist before the first reply arrives: her own hold never blocks her, and 10:30 is booked")
        def _():
            open_day(saturday, "seed-manicure-gel")
            first, first_start, second, second_start = same_specialist_half_hour_apart()
            second_clock = clock(second.inner_text())
            slots.evaluate("window.__delayedServed = false; window.__holdScript = ['delay', 'pass']")
            first.click()
            slots.wait_for_function("window.__delayedServed === true", timeout=15000)
            second.click()
            expect(slots.get_by_test_id("summary-when")).to_have_attribute("data-start", second_start, timeout=15000)
            expect(slots.locator(".alert.error")).to_have_count(0)
            assert held_at(first_start) == "0", "the client's own 10:00 hold was not replaced"
            assert held_at(second_start) == "1"
            slots.evaluate("window.__releaseDelayed()")
            slots.wait_for_timeout(1200)
            expect(slots.get_by_test_id("summary-when")).to_have_attribute("data-start", second_start)
            assert held_at(first_start) == "0" and held_at(second_start) == "1"
            finish("Lucía Méndez", "33 5555 6612")
            expect(slots.get_by_test_id("summary-when")).to_have_attribute("data-start", second_start, timeout=15000)
            slots.get_by_role("button", name=BOOK_BUTTON).click()
            slots.wait_for_url(re.compile(r"/appointment/manage"), timeout=20000)
            assert saved_start("+523355556612") == second_start
            expect(slots.locator(".vs-time")).to_contain_text(second_clock, timeout=15000)
        _()

        @step("Going back and forth between 10:00 and 10:30 ends on the last choice, with one hold and no error")
        def _():
            open_day(saturday, "seed-manicure-gel")
            _first, first_start, _second, second_start = same_specialist_half_hour_apart()
            for index, start in enumerate((first_start, second_start, first_start, second_start)):
                if index:
                    back_to_times()
                option(start).click()
                expect(slots.get_by_test_id("summary-when")).to_have_attribute("data-start", start, timeout=15000)
            expect(slots.locator(".alert.error")).to_have_count(0)
            assert held_at(first_start) == "0", "a hold for 10:00 was left behind"
            assert held_at(second_start) == "1"
        _()

        @step("On a phone, Back moves to the previous booking step and keeps her choices; Forward returns; Back from the first step leaves")
        def _():
            ctx = browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, locale="es-MX")
            page = ctx.new_page()
            page.goto(f"{BASE}/")
            page.get_by_role("link", name="Reservar").first.click()
            page.wait_for_url(re.compile(r"/booking"))
            first = page.locator(".bk-panel button[aria-pressed]").first
            first.click()
            expect(first).to_have_attribute("aria-pressed", "true")
            page.get_by_role("button", name="Elegir horario").click()
            when = page.get_by_role("heading", name="¿Cuándo te esperamos?")
            expect(when).to_be_visible(timeout=15000)
            page.locator(".visit-plan-option").first.click()
            details = page.get_by_role("heading", name="Tus datos")
            expect(details).to_be_visible(timeout=15000)
            page.get_by_label("Nombre completo").fill("Ana Atrás")
            page.go_back()
            expect(when).to_be_visible()
            expect(page.locator(".hold-banner")).to_be_visible()  # her time is still set aside
            page.go_back()
            expect(page.get_by_role("heading", name="Ya elegiste")).to_be_visible()
            expect(page.locator(".bk-panel button[aria-pressed='true']")).to_have_count(1)
            page.go_forward()
            expect(when).to_be_visible()
            page.go_forward()  # her time was let go on the services step, so Forward keeps her here
            page.wait_for_timeout(400)
            expect(when).to_be_visible()
            page.locator(".visit-plan-option").first.click()
            expect(details).to_be_visible(timeout=15000)
            expect(page.get_by_label("Nombre completo")).to_have_value("Ana Atrás")  # what she typed is kept
            for _ in range(3):
                page.go_back()
            page.wait_for_url(f"{BASE}/", timeout=10000)
            expect(page.get_by_role("link", name="Reservar").first).to_be_visible()
            ctx.close()
        _()

        @step("After booking, the browser's Back button never brings back the filled-in form")
        def _():
            open_day(friday)
            slots.locator(".visit-plan-option").nth(4).click()
            finish("Renata Back", "33 5555 6633")
            slots.get_by_role("button", name=BOOK_BUTTON).click()
            slots.wait_for_url(re.compile(r"/appointment/manage"), timeout=20000)
            slots.go_back()
            slots.wait_for_load_state()
            if "/booking" in slots.url:
                expect(slots.get_by_role("heading", name="¿Qué te consentimos hoy?").or_(slots.get_by_role("heading", name="¿Cuándo te esperamos?"))).to_be_visible(timeout=15000)
                expect(slots.get_by_role("heading", name="Tus datos")).to_have_count(0)
                expect(slots.get_by_label("Nombre completo")).to_have_count(0)
        _()

        @step("At 320 and 390 px nothing fixed covers the times, summary, policy, checkbox or button, also with the keyboard open")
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
                ctx = browser.new_context(viewport={"width": width, "height": height}, is_mobile=True, has_touch=True, locale="es-MX", timezone_id="America/Mexico_City", bypass_csp=True)  # wait_for_function evaluates strings (1.19 policy)
                page = ctx.new_page()
                page.goto(f"{BASE}/booking?service=seed-retiro-gel&date={friday}")
                expect(page.locator(".wa.floating")).to_be_hidden()
                expect(page.locator(".booking-help a")).to_have_attribute("href", re.compile(r"^https://wa\.me/"))
                page.locator(".bk-bar").get_by_role("button", name="Elegir horario").click()
                times = page.locator(".visit-plan-option")
                expect(times.first).to_be_visible(timeout=20000)
                hits = times.last.evaluate(covered_js)
                assert not hits, f"{width}px: the last time is covered by {hits}"
                times.nth(2).click()
                expect(page.locator(".hold-banner")).to_be_visible(timeout=15000)
                # The move to her details scrolls smoothly until the step list sits just under the sticky header.
                page.wait_for_function("(() => { const top = document.querySelector('.bk-steps').getBoundingClientRect().top; const header = document.querySelector('.site-header').getBoundingClientRect().bottom; return top >= header && top <= header + 30; })()")
                page.wait_for_timeout(150)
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
                        "submit": page.locator("form button.button.large"),
                        "policy line": page.locator(".bk-policy-line"),
                    }
                    for name, locator in targets.items():
                        hits = locator.first.evaluate(covered_js)
                        assert not hits, f"{width}px{' keyboard' if keyboard_open else ''}: {name} covered by {hits}"
                    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), f"{width}px: horizontal scrolling"
                expect(page.get_by_role("button", name=BOOK_BUTTON)).to_be_enabled()
                if width == 390:
                    page.set_viewport_size({"width": 390, "height": 844})
                    shot(page, "10-booking-details-390")
                ctx.close()
        _()

        @step("On tablets and laptops the summary sits beside the menu, and no step scrolls sideways")
        def _():
            for width, height, beside in [(768, 1024, False), (1024, 768, True), (1440, 900, True)]:
                ctx = browser.new_context(viewport={"width": width, "height": height}, locale="es-MX", timezone_id="America/Mexico_City")
                page = ctx.new_page()
                page.goto(f"{BASE}/booking?date={friday}")
                page.locator(".bk-pick").first.click()
                bar, main = page.locator(".bk-bar").bounding_box(), page.locator(".bk-main").bounding_box()
                assert bar and main
                assert (bar["x"] >= main["x"] + main["width"]) == beside, f"{width}px: summary beside = {not beside}"
                for label in ["service", "time", "details"]:
                    if label == "time":
                        page.locator(".bk-bar").get_by_role("button", name="Elegir horario").click()
                        expect(page.locator(".visit-plan-option").first).to_be_visible(timeout=20000)
                    if label == "details":
                        page.locator(".visit-plan-option").nth(6).click()
                        expect(page.get_by_role("heading", name="Tus datos")).to_be_visible(timeout=15000)
                    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), f"{width}px {label}: horizontal scrolling"
                if width == 1440:
                    shot(page, "11-details-1440")
                ctx.close()
        _()

        @step("The WhatsApp button opens ready-made messages for the studio (computer and phone)")
        def _():
            for viewport, mobile in [({"width": 1366, "height": 900}, False), ({"width": 390, "height": 844}, True)]:
                ctx = browser.new_context(viewport=viewport, is_mobile=mobile, has_touch=mobile, locale="es-MX")
                page = ctx.new_page()
                page.goto(f"{BASE}/galeria")
                toggle = page.locator(".mobile-book-bar .wa-toggle" if mobile else ".wa.floating .wa-toggle")
                toggle.click()
                menu = page.get_by_role("dialog", name="Escríbenos por WhatsApp")
                expect(menu.get_by_role("link")).to_have_text(["Quiero reservar una cita", "Precios y diseños", "Cambiar o cancelar mi cita", "Tengo otra pregunta"])
                href = menu.get_by_role("link", name="Quiero reservar una cita").get_attribute("href") or ""
                assert href.startswith("https://wa.me/523312345678?text=") and "quiero%20reservar%20una%20cita" in href, href
                if not mobile:
                    shot(page, "12-whatsapp-menu")
                page.keyboard.press("Escape")
                expect(menu).to_have_count(0)
                ctx.close()
        _()

        @step("A panel left open past its 12-hour session says so once, with “Entrar de nuevo”, instead of failing quietly")
        def _():
            ctx = browser.new_context(viewport={"width": 1366, "height": 900}, locale="es-MX")
            page = ctx.new_page()
            page.goto(f"{BASE}/admin/login")
            page.get_by_label("Correo electrónico").fill(OWNER["email"])
            page.get_by_label("Contraseña", exact=True).fill(OWNER["password"])
            page.get_by_role("button", name="Entrar").click()
            expect(page.locator(".admin-tabs button").first).to_have_text("Agenda", timeout=15000)
            expect(page.locator(".session-ended")).to_have_count(0)
            ctx.clear_cookies()  # what the browser does when the session cookie runs out
            page.locator(".admin-tabs").get_by_role("button", name="Clientes").click()
            notice = page.get_by_role("alert").filter(has_text="Tu sesión terminó")
            expect(notice).to_be_visible(timeout=10000)
            expect(notice.get_by_role("link", name="Entrar de nuevo")).to_have_attribute("href", "/admin/login")
            expect(page.locator(".session-ended")).to_have_count(1)
            ctx.close()
        _()

        @step("Agenda tools: status steps, color by service, take one service out, “Llegó tarde +15” checked first, then drag a visit 30 min later on the computer")
        def _():
            # A fresh two-service visit (Retiro de gel + Pedicure spa at the same time), far enough ahead to be alone.
            visit_day = next_weekday(3, after=9)
            ctx = browser.new_context(**phone)
            page = ctx.new_page()
            page.goto(f"{BASE}/booking?service=seed-retiro-gel&date={visit_day}")
            page.get_by_role("tab", name="Pies").click()
            page.locator(".bk-item", has_text="Pedicure spa").locator(".bk-pick").click()
            page.locator(".bk-bar").get_by_role("button", name="Elegir horario").click()
            page.locator(".visit-plan-option").first.click(timeout=20000)
            expect(page.get_by_role("heading", name="Tus datos")).to_be_visible(timeout=15000)
            page.get_by_label("Nombre completo").fill("Lucía Herramientas")
            page.get_by_label("Teléfono", exact=True).fill("33 5555 6699")
            page.get_by_role("button", name=BOOK_BUTTON).click()
            page.wait_for_url(re.compile(r"/appointment/manage"), timeout=20000)
            ctx.close()
            start_sql = "select to_char(a.\"startAt\", 'HH24:MI') from \"Appointment\" a join \"Customer\" c on c.id=a.\"customerId\" where c.\"phoneE164\"='+523355556699'"
            first_start = sql(start_sql)

            if owner.locator(".drawer").count():
                owner.keyboard.press("Escape")
            tab("Agenda")
            owner.get_by_role("tab", name="Día").click()
            owner.locator(".agenda-date input").fill(visit_day)
            blocks = owner.locator(".cal-block", has_text="Lucía Herramientas")
            expect(blocks).to_have_count(2, timeout=15000)
            # Color by service: hands rose, feet teal.
            owner.locator(".color-by").get_by_role("button", name="Por servicio").click()
            expect(owner.locator(".agenda-legend")).to_contain_text("Pies")
            colors = sorted(blocks.evaluate_all("els => els.map(e => getComputedStyle(e).getPropertyValue('--tech-line').trim())"))
            assert colors == ["#0d9488", "#f43f5e"], colors  # the spec's Soft Rose and Ocean Teal (NAIL-302)
            shot(owner, "12a-agenda-by-service")
            owner.locator(".color-by").get_by_role("button", name="Por especialista").click()
            open_in_agenda(visit_day, "Lucía Herramientas")
            panel = owner.locator(".detail-panel")
            expect(panel.locator(".status-steps li[aria-current=step]")).to_have_text("Reservada")

            # Take the pedicure out: one block left, the visit's total follows.
            segment = panel.locator(".visit-segment", has_text="Pedicure spa")
            segment.get_by_role("button", name="Quitar este servicio").click()
            segment.get_by_role("button", name="Sí, quitar").click()
            expect(owner.get_by_text("Servicio quitado. La especialista quedó libre.")).to_be_visible(timeout=15000)
            expect(panel.locator(".visit-segment")).to_have_count(1)
            expect(blocks).to_have_count(1)

            # She arrives 15 minutes late: checked first, then moved.
            panel.locator(".late-tool summary").click()
            panel.locator(".late-tool").get_by_role("button", name="+15 min").click()
            expect(panel.locator(".late-result")).to_contain_text("Todo cabe", timeout=15000)
            shot(owner, "12c-visit-panel-late")
            panel.get_by_role("button", name="Mover la cita 15 min").click()
            expect(owner.get_by_text("Cita movida.")).to_be_visible(timeout=15000)
            def minutes(text: str) -> int:
                hours, mins = text.split(":")
                return int(hours) * 60 + int(mins)
            assert minutes(sql(start_sql)) - minutes(first_start) == 15

            # On the computer the block can be dragged: 40 px = 30 min, the ghost turns green, then confirm.
            panel.get_by_role("button", name="Cerrar detalles").click()
            block = blocks.first
            box = block.bounding_box()
            x, y = box["x"] + box["width"] / 2, box["y"] + min(12, box["height"] / 2)
            owner.mouse.move(x, y)
            owner.mouse.down()
            owner.mouse.move(x, y + 20, steps=4)
            owner.mouse.move(x, y + 40, steps=4)
            expect(owner.locator(".cal-ghost.ok")).to_contain_text("Se puede mover", timeout=15000)
            shot(owner, "12b-agenda-drag")
            owner.mouse.up()
            dialog = owner.get_by_role("dialog", name=re.compile("Mover la cita de Lucía"))
            expect(dialog).to_be_visible()
            expect(dialog.locator(".move-check.ok")).to_be_visible(timeout=15000)
            dialog.get_by_role("button", name="Mover", exact=True).click()
            expect(dialog).to_have_count(0, timeout=15000)
            assert minutes(sql(start_sql)) - minutes(first_start) == 45
            # The drop didn't also open the visit panel.
            expect(owner.locator(".detail-panel")).to_have_count(0)
            # Cancelling asks for the reason inside the panel (no browser pop-up), and needs one.
            blocks.first.click()
            panel.locator(".detail-actions").get_by_role("button", name="Cancelar", exact=True).click()
            ask = panel.get_by_role("group", name="Cancelar la cita")
            expect(ask.get_by_role("button", name="Cancelar la cita")).to_be_disabled()
            ask.get_by_label("Motivo de cancelación").fill("Cambio de planes")
            ask.get_by_role("button", name="Cancelar la cita").click()
            expect(panel.locator(".status").first).to_have_text("Cancelada", timeout=15000)
            assert sql("select a.status from \"Appointment\" a join \"Customer\" c on c.id=a.\"customerId\" where c.\"phoneE164\"='+523355556699'") == "CANCELLED"
        _()

        @step("Booking marks each day simply (a dot when there are times, “Cerrado” or “Lleno” in words, no legend), and “Avísame si se libera” puts her on the waitlist, which staff see in Mensajes")
        def _():
            ctx = browser.new_context(**phone)
            page = ctx.new_page()
            page.goto(f"{BASE}/booking?service=seed-manicure-gel,seed-pedicure-spa&date={next_weekday(2, after=10)}")
            page.locator(".bk-bar").get_by_role("button", name="Elegir horario").click()
            expect(page.locator(".visit-plan-option").first).to_be_visible(timeout=20000)
            expect(page.locator(".bk-days .bk-dot.dot-open").first).to_be_visible(timeout=15000)
            expect(page.locator(".bk-days .bk-day-full").first).to_have_text(re.compile("Cerrado|Lleno"))  # Sunday is closed
            expect(page.locator(".bk-dots-legend")).to_have_count(0)
            # Any other day sits behind the last button of the row; a day past the row shows there.
            expect(page.locator(".bk-day-more")).to_be_visible()
            shot(page, "13a-booking-day-dots")
            # With a chosen specialist each time still shows once (no look-alike duplicates).
            page.get_by_role("button", name="¿Prefieres a alguien?").click()
            page.locator(".bk-who-chips button").nth(1).click()
            expect(page.locator(".visit-plan-option").first).to_be_visible(timeout=20000)
            starts = page.locator(".visit-plan-option").evaluate_all("els => els.map(e => e.dataset.start)")
            assert len(starts) == len(set(starts)), f"duplicate time cards: {starts}"
            page.locator(".bk-who-chips button").nth(0).click()
            expect(page.locator(".visit-plan-option").first).to_be_visible(timeout=20000)
            page.get_by_role("button", name=re.compile("Avísame si se libera")).click()
            page.locator(".bk-wait").get_by_label("Nombre").fill("Renata Espera")
            page.locator(".bk-wait").get_by_label("WhatsApp").fill("33 5555 6688")
            page.locator(".bk-wait").get_by_role("button", name="Avísame").click()
            expect(page.locator(".bk-wait-done")).to_contain_text("te escribimos por WhatsApp", timeout=15000)
            shot(page, "13b-booking-waitlist")
            ctx.close()
            assert sql("select status from \"WaitlistEntry\" where \"phoneE164\"='+523355556688'") == "WAITING"
            if owner.locator(".drawer").count():
                owner.keyboard.press("Escape")
            tab("Mensajes")
            waitlist = owner.locator("details.waitlist")
            waitlist.locator("summary").click()
            expect(waitlist).to_contain_text("Renata Espera", timeout=15000)
            expect(waitlist).to_contain_text("Esperando")
        _()

        @step("Configuración: “Anticipo inteligente” asks for the deposit only on long visits or two specialists at once, and booking says so")
        def _():
            tab("Configuración")
            smart = owner.get_by_label(re.compile("Anticipo inteligente"))
            smart.check()
            expect(owner.get_by_label("Citas de más de")).to_have_value("90")
            owner.get_by_role("button", name="Guardar configuración").click()
            expect(owner.locator(".alert.success")).to_contain_text("Configuración guardada", timeout=15000)
            assert sql("select \"depositSmart\"::text || ':' || \"depositSmartMinutes\" from \"SalonSettings\"") == "true:90"
            page = owner_ctx.new_page()
            page.goto(f"{BASE}/booking")
            expect(page.locator(".booking-promises")).to_contain_text("solo en citas largas o con dos especialistas")
            page.close()
            smart.uncheck()
            owner.get_by_role("button", name="Guardar configuración").click()
            expect(owner.locator(".alert.success")).to_contain_text("Configuración guardada", timeout=15000)
            assert sql("select \"depositSmart\"::text from \"SalonSettings\"") == "false"
        _()

        @step("Extras (1.15): the owner adds “Retiro de gel previo” (+$150, +30 min) with Manicure gel and a free drink for the whole visit; they never show on the home page")
        def _():
            if owner.locator(".drawer").count():
                owner.keyboard.press("Escape")
            tab("Servicios")
            owner.get_by_role("button", name="+ Nuevo extra").click()
            drawer = owner.get_by_role("dialog", name="Nuevo extra")
            drawer.get_by_label("Nombre").fill("Retiro de gel previo")
            drawer.get_by_label("Precio extra ($)").fill("150")
            drawer.get_by_label("Tiempo extra").select_option("30")
            drawer.locator("label.chip", has_text=re.compile(r"^Manicure gel$")).click()
            shot(owner, "14a-new-extra")
            drawer.get_by_role("button", name="Crear extra").click()
            expect(owner.locator(".alert.success")).to_have_text("Extra guardado.", timeout=15000)
            owner.get_by_role("button", name="+ Nuevo extra").click()
            drawer = owner.get_by_role("dialog", name="Nuevo extra")
            drawer.get_by_label("Nombre").fill("Bebida de cortesía")
            drawer.get_by_label("Precio extra ($)").fill("0")
            drawer.get_by_label("Tiempo extra").select_option("0")
            drawer.get_by_label(re.compile("Para toda la visita")).check()
            drawer.get_by_role("button", name="Crear extra").click()
            expect(owner.locator(".alert.success")).to_have_text("Extra guardado.", timeout=15000)
            section = owner.locator("section[aria-labelledby='extras-title']")
            expect(section.locator("[data-extra-row='Retiro de gel previo']")).to_contain_text("Con Manicure gel")
            expect(section.locator("[data-extra-row='Retiro de gel previo']")).to_contain_text("+$150")
            expect(section.locator("[data-extra-row='Retiro de gel previo']")).to_contain_text("+30 min")
            expect(section.locator("[data-extra-row='Bebida de cortesía']")).to_contain_text("Para toda la visita")
            shot(owner, "14b-extras-section")
            page = owner_ctx.new_page()
            for path in ("/", "/servicios"):
                page.goto(f"{BASE}{path}")
                expect(page.locator("body")).not_to_contain_text("Retiro de gel previo")
                expect(page.locator("body")).not_to_contain_text("Bebida de cortesía")
            page.close()
        _()

        @step("Extras open in a small window when a service is chosen (one line under it opens it again, Back closes it): ticking them changes the total and the times before choosing the hora")
        def _():
            visit_day = next_weekday(4, after=11)
            ctx = browser.new_context(**phone)
            page = ctx.new_page()
            page.goto(f"{BASE}/booking?service=seed-manicure-gel&date={visit_day}")
            bar_total = page.get_by_test_id("bar-total")
            expect(bar_total).to_have_text("$450")
            expect(page.get_by_test_id("visit-length")).to_have_text("1 h")
            expect(page.get_by_role("tab", name=re.compile("^Extras"))).to_have_count(0)  # GS: a separate tab gets missed
            row = page.locator(".bk-item", has_text="Manicure gel")
            sheet = page.locator(".bk-sheet")
            # Arriving with the service already chosen opens nothing by itself; choosing it does.
            expect(sheet).to_be_hidden()
            expect(row.get_by_test_id("extras-line")).to_have_text("+ Agregar extras")
            row.locator(".bk-pick").click()
            row.locator(".bk-pick").click()
            expect(sheet).to_be_visible()
            sheet.get_by_role("button", name="Seguir sin extras").click()
            expect(sheet).to_be_hidden()
            row.get_by_test_id("extras-line").click()
            page.wait_for_timeout(300)
            page.go_back()  # the phone's Back closes the window and stays in the booking
            expect(sheet).to_be_hidden()
            expect(row.locator(".bk-pick")).to_have_attribute("aria-pressed", "true")
            row.get_by_test_id("extras-line").click()
            extras = sheet.locator("fieldset.bk-extras").first
            expect(extras.locator("legend")).to_have_text("Agrega a tu Manicure gel")
            expect(extras).to_contain_text("+$150, +30 min")
            extras.get_by_label(re.compile("Retiro de gel previo")).check()
            expect(bar_total).to_have_text("$600")
            expect(page.get_by_test_id("visit-length")).to_have_text("1 h 30 min")
            expect(page.locator(".bk-bar")).to_contain_text("+ Retiro de gel previo")
            # The whole-visit extras sit under the first chosen service, in the same place.
            visit = sheet.locator("fieldset.bk-extras", has_text="Para toda tu visita")
            visit.get_by_label(re.compile("Bebida de cortesía")).check()
            expect(page.locator(".bk-bar")).to_contain_text("Bebida de cortesía")
            expect(bar_total).to_have_text("$600")
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), "horizontal scrolling with extras"
            shot(page, "14c-booking-extras")
            sheet.get_by_role("button", name="Listo", exact=True).click()
            expect(row.get_by_test_id("extras-line")).to_contain_text("+ Retiro de gel previo, + Bebida de cortesía")
            # A long list of names in the bar never makes the page wider than the phone.
            page.locator(".bk-bar-text strong").evaluate("(el) => { el.dataset.was = el.textContent; el.firstChild.data = 'Manicura rusa con gelish y diseño + Spa manos y pies con parafina + 3 extras'; }")
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), "a long selection widens the page"
            page.locator(".bk-bar-text strong").evaluate("(el) => { el.firstChild.data = el.dataset.was; }")
            page.locator(".bk-bar").get_by_role("button", name="Elegir horario").click()
            # 1.17.1: the extras are not repeated above the days; the bar keeps them in its count.
            expect(page.get_by_test_id("extras-card")).to_have_count(0)
            expect(page.locator(".bk-bar")).to_contain_text("2 extras")
            first = page.locator(".visit-plan-option").first
            expect(first).to_be_visible(timeout=20000)
            start = dt.datetime.fromisoformat((first.get_attribute("data-start") or "").replace("Z", "+00:00")) - dt.timedelta(hours=6)
            expect(first).to_contain_text(f"hasta {start + dt.timedelta(minutes=90):%I:%M}")
            # Changing an extra here, before the hora, changes the times offered.
            def ends_after(minutes: int):
                option = page.locator(".visit-plan-option").first
                expect(option).to_be_visible(timeout=20000)
                page.wait_for_timeout(400)
                begin = dt.datetime.fromisoformat((option.get_attribute("data-start") or "").replace("Z", "+00:00")) - dt.timedelta(hours=6)
                expect(option).to_contain_text(f"hasta {begin + dt.timedelta(minutes=minutes):%I:%M}")
                return option
            def toggle_retiro(on: bool):
                page.locator(".bk-bar").get_by_role("button", name="Cambiar").click()
                row.get_by_test_id("extras-line").click()
                box = sheet.locator("fieldset.bk-extras").first.get_by_label(re.compile("Retiro de gel previo"))
                box.check() if on else box.uncheck()
                sheet.get_by_role("button", name="Listo", exact=True).click()
                expect(sheet).to_be_hidden()
                page.wait_for_timeout(200)
                page.locator(".bk-bar").get_by_role("button", name="Elegir horario").click()
            toggle_retiro(False)
            expect(bar_total).to_have_text("$450")
            ends_after(60)
            toggle_retiro(True)
            expect(bar_total).to_have_text("$600")
            first = ends_after(90)
            shot(page, "14c2-time-step-extras")
            first.click()
            expect(page.get_by_role("heading", name="Tus datos")).to_be_visible(timeout=15000)
            expect(page.get_by_test_id("summary-extra")).to_have_count(2)
            expect(page.get_by_test_id("summary-extra").first).to_contain_text("Retiro de gel previo")
            expect(page.get_by_test_id("final-total")).to_have_text("$600")
            page.get_by_label("Nombre completo").fill("Paula Extras")
            page.get_by_label("Teléfono", exact=True).fill("33 5555 6611")
            shot(page, "14d-booking-extras-details")
            page.get_by_role("button", name=BOOK_BUTTON).click()
            page.wait_for_url(re.compile(r"/appointment/manage"), timeout=20000)
            lines = page.get_by_test_id("visit-lines")
            expect(lines).to_contain_text("Manicure gel")
            expect(lines).to_contain_text("+ Retiro de gel previo")
            expect(lines).to_contain_text("+ Bebida de cortesía")
            ctx.close()
            saved = sql("select a.\"bookedPriceCents\" || '|' || i.\"bookedPriceCents\" || '|' || i.\"extrasPriceCents\" || '|' || i.\"extrasMinutes\" || '|' || a.\"bookedDurationMinutes\" from \"Appointment\" a join \"AppointmentItem\" i on i.\"appointmentId\"=a.id join \"Customer\" c on c.id=a.\"customerId\" where c.\"phoneE164\"='+523355556611'")
            assert saved == "60000|45000|15000|30|90", saved
            state["extras_day"] = visit_day
        _()

        @step("In the agenda the block names the extras and “Quitar extra” takes one off: the visit gets shorter and cheaper")
        def _():
            if owner.locator(".drawer").count():
                owner.keyboard.press("Escape")
            tab("Agenda")
            owner.get_by_role("tab", name="Día").click()
            owner.locator(".agenda-date input").fill(state["extras_day"])
            expect(owner.locator(".cal-block", has_text="Paula Extras")).to_contain_text("Retiro de gel previo", timeout=15000)
            open_in_agenda(state["extras_day"], "Paula Extras")
            panel = owner.locator(".detail-panel")
            extras = panel.locator(".segment-extras")
            expect(extras).to_contain_text("+ Retiro de gel previo · 30 min")
            expect(extras).to_contain_text("Bebida de cortesía")
            shot(owner, "14e-agenda-extras")
            extras.locator("li", has_text="Retiro de gel previo").get_by_role("button", name="Quitar extra").click()
            extras.locator("li", has_text="Retiro de gel previo").get_by_role("button", name="Sí, quitar").click()
            expect(owner.get_by_text("Extra quitado.")).to_be_visible(timeout=15000)
            expect(panel.locator(".segment-extras")).not_to_contain_text("Retiro de gel previo")
            saved = sql("select a.\"bookedPriceCents\" || '|' || a.\"bookedDurationMinutes\" || '|' || a.\"bookedServiceName\" from \"Appointment\" a join \"Customer\" c on c.id=a.\"customerId\" where c.\"phoneE164\"='+523355556611'")
            assert saved == "45000|60|Manicure gel con Bebida de cortesía", saved
            panel.get_by_role("button", name="Cerrar detalles").click()
        _()

        # ---------------- Journey 6: 1.20, the site in English ----------------
        print("Journey 6 · English pages, English menu names, booking in English")

        @step("1.20: the owner writes English names in Servicios › Menú en inglés; the panel's logo goes back to the agenda")
        def _():
            if owner.locator(".drawer").count():
                owner.keyboard.press("Escape")
            tab("Servicios")
            open_group("Menú en inglés")
            row = owner.locator(".me-row", has=owner.locator(".me-spanish strong", has_text=re.compile(r"^Pedicure spa$")))
            row.get_by_label("English name").fill("Spa pedicure")
            row.get_by_label("English description").fill("Exfoliation, massage and polish.")
            owner.locator(".me-row", has=owner.locator(".me-spanish strong", has_text=re.compile(r"^Pies$"))).get_by_label("English name").fill("Feet")
            # Two items changed (the service's name and description, and the category).
            owner.get_by_role("button", name=re.compile(r"^Guardar 2 cambios$")).click()
            expect(owner.get_by_text("Menú en inglés guardado.")).to_be_visible(timeout=15000)
            assert sql("select mt.name from \"MenuTranslation\" mt join \"Service\" s on s.id = mt.\"entityId\" where s.name = 'Pedicure spa'") == "Spa pedicure"
            # The logo is the panel's home: today's agenda, not the public site.
            owner.locator(".admin-brand").click()
            expect(owner.locator(".admin-tabs button.active")).to_have_text("Agenda")
            assert "/admin" in owner.url and "#" not in owner.url
        _()

        @step("1.20: a visitor switches to English, reads a service before booking, books in English; her page and her message are in English")
        def _():
            # Earlier journeys booked many visits from this same address: start this one with a fresh allowance.
            sql('DELETE FROM "RateLimitBucket"')
            ctx = browser.new_context(**phone)
            page = ctx.new_page()
            page.goto(f"{BASE}/")
            page.get_by_role("link", name="EN, English").first.click()
            expect(page).to_have_url(re.compile(r"/en$"))
            # Reading never books: the card opens the details in a window (1.21); "Book" is its own button.
            page.get_by_role("tab", name=re.compile(r"^Feet")).click()
            card = page.locator(".sm-card", has=page.locator(".sm-name", has_text=re.compile(r"^Spa pedicure$")))
            expect(card).to_contain_text("Exfoliation, massage and polish.")
            card.get_by_role("link", name="Spa pedicure", exact=True).click()
            window = page.get_by_role("dialog", name="Spa pedicure")
            expect(window).to_contain_text("Exfoliation, massage and polish.")
            expect(page).to_have_url(re.compile(r"/en$"))
            page.keyboard.press("Escape")
            expect(window).to_have_count(0)
            # Closing returns to the same card; the full page is one tap further.
            card.get_by_role("link", name="Spa pedicure", exact=True).click()
            expect(window).to_contain_text("Next open times")
            expect(window.locator(".sd-times li a").first).to_be_visible(timeout=15000)
            # On phones the window fills the screen: Back closes it and stays on the page.
            page.go_back()
            expect(window).to_have_count(0)
            expect(page).to_have_url(re.compile(r"/en$"))
            # One tap on a time goes to "Your details" with the service and time taken.
            card.get_by_role("link", name="Spa pedicure", exact=True).click()
            window.locator(".sd-times li a").first.click()
            expect(page).to_have_url(re.compile(r"/en/booking\?service=.*hora="))
            expect(page.get_by_role("heading", name="Your details")).to_be_visible(timeout=20000)
            # The service's own page stays for Google and shared links.
            page.goto(f"{BASE}/en/servicios/pedicure-spa")
            expect(page.get_by_role("heading", level=1)).to_have_text("Spa pedicure")
            expect(page.locator(".crumbs")).to_contain_text("Home")
            page.get_by_role("link", name="See times and book").click()
            expect(page).to_have_url(re.compile(r"/en/booking\?service="))
            expect(page.get_by_role("heading", name="Already chosen")).to_be_visible()
            expect(page.locator(".bk-item.chosen")).to_contain_text("Spa pedicure")
            page.get_by_role("button", name="Choose a time").click()
            expect(page.get_by_role("heading", name="When shall we expect you?")).to_be_visible(timeout=15000)
            page.locator(".visit-plan-option").first.click()
            expect(page.get_by_role("heading", name="Your details")).to_be_visible(timeout=15000)
            page.get_by_label("Full name").fill("Grace Visitor")
            page.get_by_label("Phone").fill("33 5555 7788")
            page.get_by_role("button", name="Book my appointment").click()
            page.wait_for_url(re.compile(r"/en/appointment/manage"), timeout=20000)
            expect(page.get_by_test_id("status-banner")).to_contain_text(re.compile(r"Appointment confirmed|Pay your deposit to confirm"), timeout=15000)
            expect(page.get_by_test_id("visit-lines")).to_contain_text("Spa pedicure")
            assert sql("select a.language from \"Appointment\" a join \"Customer\" c on c.id = a.\"customerId\" where c.\"phoneE164\" = '+523355557788'") == "en"
            message = sql("select n.message from \"NotificationOutbox\" n join \"Appointment\" a on a.id = n.\"appointmentId\" join \"Customer\" c on c.id = a.\"customerId\" where c.\"phoneE164\" = '+523355557788' order by n.\"createdAt\" limit 1")
            assert message.startswith("Hi Grace,") and "Spa pedicure" in message and "/en/appointment/manage" in message, message
            # Switching back keeps her on the same page, in Spanish.
            page.goto(f"{BASE}/en/servicios")
            page.get_by_role("link", name="ES, Español").first.click()
            expect(page).to_have_url(re.compile(r"/servicios$"))
            expect(page.get_by_role("heading", level=1)).to_have_text("Servicios y precios")
            ctx.close()
        _()

        @step("1.25: the hero nail opens and closes by itself, with a pause button; an offer added in Página de inicio shows on the photo, takes 10 % off a new client's total by itself, and disappears when it is turned off")
        def _():
            sql('DELETE FROM "RateLimitBucket"')
            ctx = browser.new_context(**phone)
            page = ctx.new_page()
            page.goto(f"{BASE}/")
            # Nothing until the salon adds an offer.
            expect(page.get_by_role("list", name="Ofertas")).to_have_count(0)
            expect(page.locator("#capas")).to_have_count(0)
            pause = page.get_by_role("button", name="Pausar la animación")
            expect(pause).to_be_visible(timeout=15000)
            lifted = "() => { const m = new DOMMatrix(getComputedStyle(document.querySelector('.hl-top')).transform); return m.a > 1.1 && Number(getComputedStyle(document.querySelector('.hl-top')).opacity) === 1; }"
            closed = "() => Number(getComputedStyle(document.querySelector('.hl-top')).opacity) === 0"
            page.wait_for_function(lifted, timeout=15000)
            page.wait_for_function(closed, timeout=15000)
            page.wait_for_function(lifted, timeout=15000)
            pause.click()
            expect(page.get_by_role("button", name="Reanudar la animación")).to_be_visible()

            tab("Página de inicio")
            open_group("Ofertas en la foto principal")
            owner.locator(".hp-offer-add").get_by_role("button", name="Primera cita").click()
            row = owner.locator("#ofertas .hp-item").last
            # 1.26: it starts as 10 % off for new clients only; the ticket says the real discount.
            expect(row.get_by_label("Porcentaje")).to_have_value("10")
            expect(row.get_by_label(re.compile("Solo clientas nuevas"))).to_be_checked()
            row.get_by_label("Condición (opcional) (español)").fill("Para clientas nuevas")
            row.get_by_label("Condición (opcional) (English)").fill("For new clients")
            expect(row.locator(".hp-offer-state")).to_have_text("Visible ahora")
            owner.get_by_role("button", name="Guardar página de inicio").click()
            expect(owner.locator(".alert.success")).to_have_text("Página de inicio guardada.", timeout=15000)

            page.goto(f"{BASE}/")
            ticket = page.get_by_role("list", name="Ofertas").get_by_role("link")
            expect(ticket).to_contain_text("10 % en tu primera cita")
            expect(ticket).to_contain_text("Para clientas nuevas")
            shot(page, "60-hero-offer")
            ticket.click()
            expect(page).to_have_url(re.compile(r"/booking\?oferta="))
            expect(page.get_by_test_id("booking-offer")).to_contain_text("10 % en tu primera cita")
            page.locator(".bk-pick").first.click()
            skip_extras(page)
            page.get_by_role("button", name=re.compile(r"^Elegir horario")).click()
            page.locator(".visit-plan-option").first.click()
            expect(page.get_by_role("heading", name="Tus datos")).to_be_visible(timeout=15000)
            expect(page.get_by_test_id("offer-refusal")).to_contain_text("Escribe tu teléfono")
            full = page.get_by_test_id("final-total").inner_text()
            page.get_by_label("Nombre completo").fill("Olga Oferta")
            page.get_by_label("Teléfono").fill("33 5555 9911")
            expect(page.get_by_test_id("summary-discount")).to_contain_text("10 % en tu primera cita", timeout=15000)
            expect(page.get_by_test_id("final-total")).not_to_have_text(full)
            page.get_by_role("button", name="Reservar mi cita").click()
            page.wait_for_url(re.compile(r"/appointment/manage"), timeout=20000)
            expect(page.get_by_test_id("visit-discount")).to_contain_text("10 % en tu primera cita", timeout=15000)
            saved = sql("select a.\"discountLabel\" || '|' || (a.\"discountCents\" * 10 = a.\"bookedPriceCents\" + a.\"discountCents\") || '|' || coalesce(a.notes, '') from \"Appointment\" a join \"Customer\" c on c.id = a.\"customerId\" where c.\"phoneE164\" = '+523355559911'")
            assert saved == "Oferta: 10 % en tu primera cita|true|", saved

            row.get_by_label("Mostrar").uncheck()
            expect(row.locator(".hp-offer-state")).to_have_text("Oculta")
            owner.get_by_role("button", name="Guardar página de inicio").click()
            expect(owner.locator(".alert.success")).to_have_text("Página de inicio guardada.", timeout=15000)
            page.goto(f"{BASE}/")
            expect(page.get_by_role("heading", level=1)).to_be_visible()
            expect(page.get_by_role("list", name="Ofertas")).to_have_count(0)
            # She turns it back on, so the checks after the journeys see the page with an offer.
            row.get_by_label("Mostrar").check()
            owner.get_by_role("button", name="Guardar página de inicio").click()
            expect(owner.locator(".alert.success")).to_have_text("Página de inicio guardada.", timeout=15000)
            ctx.close()
        _()

        @step("1.26: the owner gives a client 20 % for her next visit; it comes off by itself when she books, she can keep it for later, it shows as used, and taking it off the visit gives it back")
        def _():
            sql('DELETE FROM "RateLimitBucket"')
            tab("Clientes")
            owner.get_by_label("Buscar").fill("Olga Oferta")
            owner.get_by_role("button", name="Buscar", exact=True).click()
            owner.locator(".list-row", has_text="Olga Oferta").click()
            gifts = owner.locator(".client-discounts")
            gifts.get_by_role("button", name="+ Dar un descuento").click()
            save = gifts.get_by_role("button", name="Dar descuento", exact=True)
            expect(save).to_be_disabled()
            gifts.get_by_label("Descuento", exact=True).fill("150")
            expect(save).to_be_disabled()
            gifts.get_by_label("Descuento", exact=True).fill("20")
            gifts.get_by_role("button", name="Cumpleaños").click()
            expect(save).to_be_disabled()  # a birthday needs its date
            gifts.get_by_role("button", name="Próxima cita").click()
            save.click()
            expect(gifts.locator(".cd-list li").first).to_contain_text("20 % en su próxima cita", timeout=15000)
            expect(gifts.locator(".cd-state").first).to_have_text("Disponible")
            assert "wa.me/523355559911" in gifts.get_by_role("link", name="Avisarle por WhatsApp").get_attribute("href")
            shot(owner, "61-client-discount")

            ctx = browser.new_context(**phone)
            page = ctx.new_page()
            page.goto(f"{BASE}/booking")
            page.locator(".bk-pick").first.click()
            skip_extras(page)
            page.get_by_role("button", name=re.compile(r"^Elegir horario")).click()
            page.locator(".visit-plan-option").first.click()
            expect(page.get_by_role("heading", name="Tus datos")).to_be_visible(timeout=15000)
            page.get_by_label("Nombre completo").fill("Olga Oferta")
            page.get_by_label("Teléfono").fill("33 5555 9911")
            deal = page.get_by_test_id("summary-discount")
            expect(deal).to_contain_text("Tu descuento (20 %)", timeout=15000)
            deal.get_by_role("button", name="Guardarlo para otra cita").click()
            expect(deal).to_have_count(0)
            page.get_by_role("button", name="Usar mi descuento").click()
            expect(deal).to_be_visible(timeout=15000)
            shot(page, "62-booking-discount")
            page.get_by_role("button", name="Reservar mi cita").click()
            page.wait_for_url(re.compile(r"/appointment/manage"), timeout=20000)
            expect(page.get_by_test_id("visit-discount")).to_contain_text("Tu descuento (20 %)", timeout=15000)
            ctx.close()

            owner.locator(".list-row", has_text="Olga Oferta").click()
            expect(owner.locator(".client-discounts .cd-state").first).to_have_text("En una cita", timeout=15000)
            visit = "from \"Appointment\" a join \"Customer\" c on c.id = a.\"customerId\" where c.\"phoneE164\" = '+523355559911' and a.\"discountLabel\" like 'Descuento de regalo%'"
            assert sql(f"select a.\"discountCents\" * 5 = a.\"bookedPriceCents\" + a.\"discountCents\" {visit}") == "t"
            # Taking it off from the salon's side charges the full price and gives her discount back.
            visit_id = sql(f"select a.id {visit}")
            done = owner.evaluate("""async (id) => (await fetch('/api/admin/appointments/discount', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ appointmentId: id, action: 'remove' }) })).status""", visit_id)
            assert done == 200, done
            owner.locator(".list-row", has_text="Olga Oferta").click()
            expect(owner.locator(".client-discounts .cd-state").first).to_have_text("Disponible", timeout=15000)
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
