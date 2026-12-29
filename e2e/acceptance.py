"""Acceptance run on a brand-new production database, as the real people would use the studio.

Owner sets up the studio -> clients book from their phones -> front desk, a nail technician and
a manager work the day -> the owner keeps control of every account.

Runs against the production-layout server (scripts/start.sh + scheduler) on :3200 with the same
settings as the live Railway service: manual deposits, client messages sent by staff from the app
(NOTIFICATION_PROVIDER=app), no photo storage key yet.
Everything created is marked PRUEBA."""
import datetime as dt
import json
import os
import re
import subprocess
import sys
import uuid

import requests
from playwright.sync_api import expect, sync_playwright

BASE = os.environ.get("BASE_URL", "http://localhost:3200")
TOKEN = os.environ.get("ADMIN_BOOTSTRAP_TOKEN", "prod-sim-bootstrap-token-0123456789abcd")
DB = os.environ.get("ACCEPTANCE_DB", "blackrococcov1_prod")
SHOTS = os.environ.get("SHOTS", "/home/claude/work/acceptance-shots")
LOG = os.environ.get("SERVER_LOG", "/home/claude/work/prod-run.log")
os.makedirs(SHOTS, exist_ok=True)

OWNER = {"name": "Rebeca", "email": "rebeca@blackrococo.test", "password": "Rococo-Dueña-2026!x"}
DESK = {"name": "PRUEBA Recepción", "email": "recepcion@blackrococo.test", "temp": "Temporal-Recep-2026!", "password": "Recepcion-Nueva-2026!"}
TECH = {"name": "PRUEBA Ana (cuenta)", "email": "ana@blackrococo.test", "temp": "Temporal-Ana-2026!x", "password": "Ana-Nueva-Clave-2026!"}
BOSS = {"name": "PRUEBA Gerencia", "email": "gerencia@blackrococo.test", "temp": "Temporal-Gerencia-2026!", "password": "Gerencia-Nueva-2026!"}

problems: list[str] = []
passed: list[str] = []
state: dict = {}


def sql(query: str) -> str:
    return subprocess.run(["psql", "-h", "127.0.0.1", "-p", "5433", "-U", "supa_owner", "-d", DB, "-Atc", query],
                          capture_output=True, text=True, check=True).stdout.strip()


def step(name):
    def wrap(fn):
        try:
            fn()
            passed.append(name)
            print("PASS ", name, flush=True)
        except Exception as error:  # noqa: BLE001
            detail = (str(error).splitlines() or [repr(error)])[0][:300]
            problems.append(f"{name}: {detail}")
            print("FAIL ", name, "\n      ", detail, flush=True)
        return fn
    return wrap


def api(method, path, body=None, cookie=None):
    headers = {"origin": BASE, "x-forwarded-for": f"10.7.{uuid.uuid4().int % 250}.{uuid.uuid4().int % 250}"}
    if body is not None:
        headers["content-type"] = "application/json"
    if cookie:
        headers["cookie"] = cookie
    return requests.request(method, BASE + path, data=json.dumps(body) if body is not None else None,
                            headers=headers, allow_redirects=False, timeout=30)


def login(email, password):
    response = api("POST", "/api/auth/login", {"email": email, "password": password})
    match = re.search(r"([a-z_]+session[a-z_]*)=([^;]+)", response.headers.get("set-cookie", ""), re.I)
    return f"{match.group(1)}={match.group(2)}" if match else None


def watch(page, label):
    page.on("console", lambda m: m.type == "error" and not m.text.startswith("Failed to load resource") and problems.append(f"{label} console: {m.text[:160]}"))
    page.on("pageerror", lambda e: problems.append(f"{label} uncaught: {str(e)[:160]}"))
    page.on("response", lambda r: r.url.startswith(BASE) and r.status >= 500 and problems.append(f"{label} {r.status} {r.url[len(BASE):]}"))


def shot(page, name):
    page.screenshot(path=f"{SHOTS}/{name}.png", full_page=True)


def tabs(page):
    page.locator(".admin-tabs button").first.wait_for(timeout=15000)
    # "Mensajes" may carry its waiting count ("Mensajes3").
    return [re.sub(r"\d+$", "", t.strip()) for t in page.locator(".admin-tabs button").all_inner_texts()]


def ui_login(page, email, password):
    page.goto(f"{BASE}/admin/login")
    page.get_by_label("Correo electrónico").fill(email)
    page.get_by_label("Contraseña").fill(password)
    page.get_by_role("button", name="Entrar").click()


def ui_first_login(page, person):
    ui_login(page, person["email"], person["temp"])
    page.wait_for_url(re.compile(r"/admin/change-password"), timeout=15000)
    page.get_by_label("Contraseña actual").fill(person["temp"])
    page.get_by_label("Nueva contraseña", exact=True).fill(person["password"])
    page.get_by_label("Confirmar nueva contraseña").fill(person["password"])
    page.locator("form button").last.click()
    page.wait_for_url(re.compile(r"/admin(/login)?$"), timeout=15000)
    if page.url.endswith("/login"):
        ui_login(page, person["email"], person["password"])
    page.wait_for_url(re.compile(r"/admin$"), timeout=15000)


def open_tab(page, name):
    if page.locator(".drawer").count():
        page.keyboard.press("Escape")
    page.locator(".admin-tabs").get_by_role("button", name=re.compile(rf"^{name}( \d+ por enviar)?$")).click()


def no_side_scroll(page):
    return page.evaluate("document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1")


def utc_iso(day: dt.date, hour: int, minute: int = 0) -> str:
    # Mexico City is UTC-6 all year (no daylight saving since 2022).
    return (dt.datetime(day.year, day.month, day.day, hour, minute) + dt.timedelta(hours=6)).strftime("%Y-%m-%dT%H:%M:%S.000Z")


today = dt.date.today()
wednesday = today + dt.timedelta(days=((2 - today.weekday()) % 7) or 7)
if (wednesday - today).days < 2:
    wednesday += dt.timedelta(days=7)
thursday = wednesday + dt.timedelta(days=1)
ALL_TABS = ["Agenda", "Mensajes", "Servicios", "Galería", "Página de inicio", "Reseñas", "Equipo", "Clientes", "Configuración", "Personal"]
DESK_TABS = ["Agenda", "Mensajes", "Clientes"]

with sync_playwright() as p:
    browser = p.chromium.launch()

    def desk_page(label):
        context = browser.new_context(viewport={"width": 1280, "height": 900}, locale="es-MX", timezone_id="America/Mexico_City")
        page = context.new_page()
        page.on("dialog", lambda d: d.accept(state.get("dialog_text", "")))
        watch(page, label)
        return page

    def phone_page(label):
        context = browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, locale="es-MX", timezone_id="America/Mexico_City")
        page = context.new_page()
        page.on("dialog", lambda d: d.accept(state.get("dialog_text", "")))
        watch(page, label)
        return page

    owner = desk_page("owner")

    # ---------------------------------------------------------------- owner: first day
    @step("Owner creates her account on the setup page and lands in the admin panel")
    def _():
        owner.goto(f"{BASE}/admin/setup")
        expect(owner.locator(".password-toggle")).to_have_count(3)  # password, confirmation, setup token
        owner.locator('input[name="name"]').fill(OWNER["name"])
        owner.locator('input[name="email"]').fill(OWNER["email"])
        owner.locator('input[name="password"]').fill(OWNER["password"])
        owner.locator('input[name="confirmPassword"]').fill(OWNER["password"])
        owner.locator('input[name="bootstrapToken"]').fill(TOKEN)
        owner.locator("form button").last.click()
        owner.wait_for_url(re.compile(r"/admin$"), timeout=20000)
        assert "Personal" in tabs(owner), tabs(owner)
        assert sql("select role from \"StaffUser\"") == "OWNER"

    @step("Nobody can use the setup page again: the page says so and the server refuses a second owner")
    def _():
        stranger = desk_page("stranger")
        stranger.goto(f"{BASE}/admin/setup")
        expect(stranger.locator("body")).not_to_contain_text("Crear cuenta y entrar", timeout=10000)
        replay = api("POST", "/api/setup", {"name": "Intruso", "email": "x@blackrococo.test", "password": "Intruso-Clave-2026!", "bootstrapToken": TOKEN})
        assert replay.status_code in (403, 409), replay.status_code
        assert sql("select count(*) from \"StaffUser\"") == "1"
        stranger.context.close()

    @step("A wrong password gets a clear Spanish message; the right one still works (one mistake does not lock the account)")
    def _():
        visitor = desk_page("login")
        ui_login(visitor, OWNER["email"], "Equivocada-2026!x")
        expect(visitor.locator(".alert.error").first).to_be_visible(timeout=10000)
        message = visitor.locator(".alert.error").first.inner_text()
        assert len(message.strip()) > 10 and re.search(r"contraseña|correo|datos|incorrect", message.lower()), repr(message)
        ui_login(visitor, OWNER["email"], OWNER["password"])
        visitor.wait_for_url(re.compile(r"/admin$"), timeout=15000)
        visitor.context.close()

    @step("The eye button shows the password while typing and hides it again, without leaving the field")
    def _():
        visitor = desk_page("eye")
        visitor.goto(f"{BASE}/admin/login")
        field = visitor.get_by_label("Contraseña")
        field.fill("Prueba-Ojo")
        expect(field).to_have_attribute("type", "password")
        visitor.get_by_role("button", name="Mostrar: Contraseña").click()
        expect(field).to_have_attribute("type", "text")
        expect(visitor.get_by_role("button", name="Ocultar: Contraseña")).to_have_attribute("aria-pressed", "true")
        assert visitor.evaluate("document.activeElement && document.activeElement.name") == "password", "focus left the field"
        field.press("End")
        field.type("-2026!")
        expect(field).to_have_value("Prueba-Ojo-2026!")
        shot(visitor, "00-eye-visible")
        visitor.get_by_role("button", name="Ocultar: Contraseña").click()
        expect(field).to_have_attribute("type", "password")
        visitor.context.close()

    @step("Owner saves the studio WhatsApp in Configuración and clients see a WhatsApp contact")
    def _():
        open_tab(owner, "Configuración")
        owner.get_by_label("WhatsApp con código de país").fill("+52 33 1111 2222")
        owner.get_by_role("button", name=re.compile("Guardar")).first.click()
        expect(owner.locator("body")).to_contain_text(re.compile("guardad|actualizad", re.I), timeout=15000)
        assert sql("select whatsapp from \"SalonSettings\"").replace(" ", "").endswith("3311112222")
        home = requests.get(BASE + "/", timeout=30).text
        assert "wa.me/523311112222" in home, "no WhatsApp link on the home page"

    @step("Owner adds Instagram; the Galería page links to it, and the WhatsApp button offers ready-made messages")
    def _():
        open_tab(owner, "Configuración")
        owner.get_by_label("Instagram").fill("@blackrococo.gdl")
        owner.get_by_role("button", name=re.compile("Guardar")).first.click()
        expect(owner.get_by_label("Instagram")).to_have_value("blackrococo.gdl", timeout=15000)
        visitor = phone_page("instagram")
        visitor.goto(f"{BASE}/galeria")
        expect(visitor.get_by_role("link", name="Seguir @blackrococo.gdl en Instagram")).to_be_visible()
        visitor.locator(".mobile-book-bar .wa-toggle").click()
        href = visitor.get_by_role("link", name="Quiero reservar una cita").get_attribute("href") or ""
        assert href.startswith("https://wa.me/523311112222?text="), href
        visitor.context.close()
        open_tab(owner, "Galería")
        expect(owner.locator(".notice", has_text="Las fotos aún no están conectadas")).to_be_visible(timeout=15000)

    @step("Servicios starts empty and points to Configuración, where the owner creates the categories Manos and Pies and, apart, the subcategories Manicura, Gelish and Pedicure")
    def _():
        open_tab(owner, "Servicios")
        expect(owner.locator(".empty-state")).to_contain_text("Primero crea tus categorías", timeout=15000)
        open_tab(owner, "Configuración")
        for heading, button, label, names in [
            ("Categorías", "+ Nueva categoría", "Nueva categoría", ["Manos", "Pies"]),
            ("Subcategorías", "+ Nueva subcategoría", "Nueva subcategoría", ["Manicura", "Gelish", "Pedicure"]),
        ]:
            panel = owner.locator(f"section[aria-labelledby='{'category' if heading == 'Categorías' else 'subcategory'}-title']")
            for name in names:
                panel.get_by_role("button", name=button).click()
                panel.get_by_label(label).fill(name)
                panel.get_by_role("button", name="Crear").click()
                expect(panel.locator(".category-row strong", has_text=name)).to_be_visible(timeout=15000)
        assert sql('select count(*) from "ServiceCategory"') == "2"
        assert sql('select count(*) from "ServiceSubcategory"') == "3"

    @step("Owner adds two services with name, category, price and time; until someone with hours performs them, she is told and clients do not see them")
    def _():
        open_tab(owner, "Servicios")
        for category, sub, name, minutes, price in [("Manos", "Gelish", "PRUEBA Gel", "45 min", "350"), ("Manos", "Manicura", "PRUEBA Rubber", "1 h", "450")]:
            owner.get_by_role("button", name="+ Nuevo servicio").click()
            drawer = owner.get_by_role("dialog", name="Nuevo servicio")
            drawer.get_by_label("Nombre").fill(name)
            drawer.get_by_label(re.compile(r"^Categoría")).select_option(label=category)
            drawer.get_by_label(re.compile(r"^Subcategoría")).select_option(label=sub)
            drawer.get_by_label("Precio ($)").fill(price)
            drawer.get_by_label("Duración").select_option(label=minutes)
            drawer.get_by_role("button", name="Crear servicio").click()
            expect(owner.locator(".alert.success")).to_have_text("Servicio creado. Ahora puedes agregarle fotos.", timeout=15000)
            owner.get_by_role("dialog", name="Editar servicio").get_by_role("button", name="Cerrar").click()
            expect(owner.locator(".notice", has_text=f"Nadie con horario realiza «{name}»")).to_be_visible()
        assert sql("select count(*) from \"Service\" where name like 'PRUEBA%'") == "2"
        visitor = phone_page("empty-menu")
        visitor.goto(f"{BASE}/booking")
        expect(visitor.locator(".bk-empty")).to_contain_text("Las reservas abren muy pronto")
        visitor.context.close()
        shot(owner, "01a-services")

    @step("Owner adds Ana and Bea in Equipo: Monday-Saturday 10:00-19:00 and both services come ticked, so booking opens")
    def _():
        open_tab(owner, "Equipo")
        for name in ["PRUEBA Ana", "PRUEBA Bea"]:
            owner.get_by_role("button", name="+ Nueva especialista").click()
            owner.get_by_label("Nombre", exact=True).fill(name)
            for service in ["PRUEBA Gel", "PRUEBA Rubber"]:
                expect(owner.get_by_label(service, exact=True)).to_be_checked()
            expect(owner.get_by_label("Lunes, desde")).to_have_value("10:00")
            expect(owner.get_by_label("Sábado, hasta")).to_have_value("19:00")
            expect(owner.get_by_label("Domingo", exact=True)).not_to_be_checked()
            owner.get_by_role("button", name="Guardar especialista").click()
            expect(owner.locator(".panel h3", has_text=name)).to_be_visible(timeout=15000)
        state["ana"] = sql("select id from \"Technician\" where name='PRUEBA Ana'")
        state["bea"] = sql("select id from \"Technician\" where name='PRUEBA Bea'")
        state["gel"] = sql("select id from \"Service\" where name='PRUEBA Gel'")
        state["rubber"] = sql("select id from \"Service\" where name='PRUEBA Rubber'")
        assert state["ana"] and state["bea"] and sql('select count(*) from "WorkSchedule"') == "12"
        open_tab(owner, "Servicios")
        expect(owner.locator(".catalog-category").first).to_be_visible(timeout=15000)
        expect(owner.locator(".notice", has_text="Nadie con horario realiza")).to_have_count(0)

    @step("Owner gives the front desk, a technician (linked to Ana) and a manager their own accounts in Personal")
    def _():
        open_tab(owner, "Personal")
        for person, role, linked in [(DESK, "Recepción", None), (TECH, "Especialista", "PRUEBA Ana"), (BOSS, "Gerencia", None)]:
            owner.get_by_role("button", name="+ Nueva cuenta").click()
            form = owner.locator("form.panel")
            form.get_by_label("Nombre").fill(person["name"])
            form.get_by_label("Correo").fill(person["email"])
            form.get_by_label("Rol").select_option(label=role)
            if linked:
                form.get_by_label("Especialista vinculada").select_option(label=linked)
            form.get_by_label("Contraseña temporal").fill(person["temp"])
            expect(form.get_by_role("button", name="Mostrar: Contraseña temporal")).to_be_visible()
            form.get_by_role("button", name="Guardar cuenta").click()
            expect(owner.locator("table")).to_contain_text(person["email"], timeout=15000)
        roles = sql("select string_agg(role::text || ':' || coalesce(\"technicianId\", '-'), ',' order by role) from \"StaffUser\"")
        assert roles.count(":") == 4 and f"TECHNICIAN:{state['ana']}" in roles, roles
        shot(owner, "01-personal")

    # ---------------------------------------------------------------- clients book from their phones
    lucia = phone_page("client-lucia")

    def open_booking(page, service, technician_name, day):
        page.goto(f"{BASE}/booking?service={state['gel'] if service == 'PRUEBA Gel' else state['rubber']}&date={day.isoformat()}")
        page.locator(".bk-bar").get_by_role("button", name="Elegir horario").click()
        if technician_name:
            # 1.16: the specialist picker opens on request.
            page.get_by_role("button", name="¿Prefieres a alguien?").click()
            page.locator(".bk-who-chips button", has_text=technician_name).click()
        page.locator(".visit-plan-option").first.wait_for(timeout=20000)

    def details(page, name, phone):
        expect(page.get_by_role("heading", name="Tus datos")).to_be_visible(timeout=15000)
        page.get_by_label("Nombre completo").fill(name)
        page.get_by_label("Teléfono", exact=True).fill(phone)

    @step("The bar button stays off until a time is held; a too-short phone number is explained right under the field, and tapping “Reservar mi cita” then books nothing")
    def _():
        open_booking(lucia, "PRUEBA Gel", "PRUEBA Ana", wednesday)
        # No time held yet: the bar button is off (on phones it is hidden too, since tapping a time moves on).
        expect(lucia.locator(".bk-bar .bk-bar-actions button.button")).to_be_disabled()
        lucia.locator(f'.visit-plan-option[data-start="{utc_iso(wednesday, 11)}"]').click()
        expect(lucia.locator(".hold-banner")).to_be_visible(timeout=15000)
        details(lucia, "PRUEBA Lucía", "33 4444 00")
        submit = lucia.locator("form button.button.large.full")
        hint = lucia.get_by_test_id("phone-hint")
        expect(hint).to_contain_text("10 dígitos", timeout=10000)
        expect(lucia.get_by_label("Teléfono", exact=True)).to_have_attribute("aria-invalid", "true")
        # 1.17.1: the button is always active (no policy checkbox); a tap says what is missing.
        expect(submit).to_be_enabled()
        submit.click()
        expect(lucia.locator(".bk > .alert.error")).to_contain_text("10 dígitos", timeout=10000)
        expect(lucia).not_to_have_url(re.compile(r"/appointment/manage"))
        shot(lucia, "02a-short-phone-hint")
        assert sql('select count(*) from "Appointment"') == "0"

    @step("Lucía books Gel with Ana on Wednesday 11:00 and gets her appointment page")
    def _():
        lucia.get_by_label("Teléfono", exact=True).fill("33 4444 0001")
        expect(lucia.get_by_test_id("phone-hint")).to_have_count(0)
        expect(lucia.get_by_test_id("summary-when")).to_have_attribute("data-start", utc_iso(wednesday, 11), timeout=15000)
        lucia.get_by_role("button", name="Reservar mi cita").click()
        lucia.wait_for_url(re.compile(r"/appointment/manage"), timeout=20000)
        expect(lucia.locator('[data-testid="status-banner"]')).to_be_visible(timeout=15000)
        state["lucia_url"] = lucia.url
        state["lucia"] = sql("select a.id from \"Appointment\" a join \"Customer\" c on c.id=a.\"customerId\" where c.\"phoneE164\"='+523344440001'")
        assert state["lucia"], "appointment not saved"
        shot(lucia, "02-lucia-appointment")

    @step("Another client no longer sees Ana at Wednesday 11:00, but still sees Bea then")
    def _():
        other = phone_page("client-other")
        open_booking(other, "PRUEBA Gel", "PRUEBA Ana", wednesday)
        expect(other.locator(f'.visit-plan-option[data-start="{utc_iso(wednesday, 11)}"]')).to_have_count(0)
        open_booking(other, "PRUEBA Gel", "PRUEBA Bea", wednesday)
        expect(other.locator(f'.visit-plan-option[data-start="{utc_iso(wednesday, 11)}"]').first).to_be_visible()
        other.context.close()

    marta = phone_page("client-marta")

    @step("Owner asks for a $150 deposit on every visit with one rule in Configuración")
    def _():
        open_tab(owner, "Configuración")
        owner.get_by_label("Un monto fijo por cita").check()
        owner.get_by_label("Monto ($)").fill("150")
        owner.get_by_role("button", name="Guardar configuración").click()
        expect(owner.locator(".alert.success")).to_contain_text("Configuración guardada", timeout=15000)
        assert sql("select \"depositMode\" || ':' || \"depositFixedCents\" from \"SalonSettings\"") == "FIXED:15000"

    @step("Marta books Rubber with Bea and sees the $150 deposit, the transfer instructions and a way to change her time")
    def _():
        open_booking(marta, "PRUEBA Rubber", "PRUEBA Bea", wednesday)
        marta.locator(f'.visit-plan-option[data-start="{utc_iso(wednesday, 12)}"]').click()
        expect(marta.locator(".hold-banner")).to_be_visible(timeout=15000)
        details(marta, "PRUEBA Marta", "33 4444 0002")
        expect(marta.get_by_test_id("deposit-due")).to_have_text("$150", timeout=15000)
        marta.get_by_role("button", name="Reservar mi cita").click()
        marta.wait_for_url(re.compile(r"/appointment/manage"), timeout=20000)
        body = marta.locator("body")
        expect(body).to_contain_text("$150", timeout=15000)
        expect(body).to_contain_text("datos para depositar")
        expect(marta.get_by_role("link", name="Cambiar horario")).to_be_visible()
        state["marta"] = sql("select a.id from \"Appointment\" a join \"Customer\" c on c.id=a.\"customerId\" where c.\"phoneE164\"='+523344440002'")
        shot(marta, "03-marta-deposit")

    @step("A client cancels from her own link and the time opens up again")
    def _():
        sofia = phone_page("client-sofia")
        open_booking(sofia, "PRUEBA Gel", "PRUEBA Ana", thursday)
        start = utc_iso(thursday, 15)
        sofia.locator(f'.visit-plan-option[data-start="{start}"]').click()
        expect(sofia.locator(".hold-banner")).to_be_visible(timeout=15000)
        details(sofia, "PRUEBA Sofía", "33 4444 0003")
        sofia.get_by_role("button", name="Reservar mi cita").click()
        sofia.wait_for_url(re.compile(r"/appointment/manage"), timeout=20000)
        sofia.get_by_role("button", name="Cancelar visita").click()
        sofia.get_by_role("button", name="Sí, cancelar").click()
        expect(sofia.locator('[data-testid="status-banner"]')).to_contain_text(re.compile("cancelad", re.I), timeout=15000)
        assert sql("select a.status from \"Appointment\" a join \"Customer\" c on c.id=a.\"customerId\" where c.\"phoneE164\"='+523344440003'") == "CANCELLED"
        open_booking(sofia, "PRUEBA Gel", "PRUEBA Ana", thursday)
        expect(sofia.locator(f'.visit-plan-option[data-start="{start}"]').first).to_be_visible()
        sofia.context.close()

    @step("“Mi cuenta” stays hidden until WhatsApp sending is connected, and its page says it is coming")
    def _():
        visitor = phone_page("no-accounts")
        visitor.goto(f"{BASE}/")
        visitor.get_by_role("button", name="Abrir menú").click()
        expect(visitor.locator("#mobile-menu nav a")).to_have_text(["Inicio", "Servicios", "Galería"])
        expect(visitor.locator("#mobile-menu .mobile-menu-personal a")).to_have_text(["Mi cita"])
        visitor.goto(f"{BASE}/customer")
        expect(visitor.get_by_role("heading", name="Mi cuenta llega muy pronto")).to_be_visible()
        visitor.context.close()

    # ---------------------------------------------------------------- front desk
    desk = desk_page("desk")

    @step("Front desk must change the temporary password at first sign-in, then sees only Agenda, Mensajes and Clientes")
    def _():
        ui_first_login(desk, DESK)
        assert tabs(desk) == DESK_TABS, tabs(desk)
        expect(desk.get_by_role("button", name="+ Nueva cita")).to_be_visible()
        state["desk_cookie"] = login(DESK["email"], DESK["password"])
        assert state["desk_cookie"]

    @step("Mensajes is its own section: one tap opens WhatsApp with the text, «Ya lo envié» moves it to Enviados")
    def _():
        expect(desk.locator(".admin-tabs .count-badge")).to_be_visible(timeout=15000)
        open_tab(desk, "Mensajes")
        section = desk.locator(".messages-section")
        expect(section.get_by_role("heading", name="Mensajes", exact=True)).to_be_visible(timeout=15000)
        lucia_item = section.locator(".msg-card", has_text="PRUEBA Lucía")
        expect(lucia_item).to_contain_text("Cita confirmada")
        link = lucia_item.get_by_role("link", name="Enviar por WhatsApp")
        href = link.get_attribute("href") or ""
        assert href.startswith("https://wa.me/523344440001?text=") and "appointment%2Fmanage" in href, href[:160]
        with desk.context.expect_page() as whatsapp:
            link.click()
        whatsapp.value.close()
        shot(desk, "03b-messages-section")
        lucia_item.get_by_role("button", name="Ya lo envié").click()
        expect(section.locator(".msg-card", has_text="PRUEBA Lucía")).to_have_count(0, timeout=15000)
        expect(section.locator(".msg-card", has_text="PRUEBA Marta")).to_contain_text("Reserva recibida")
        section.get_by_role("tab", name="Enviados").click()
        expect(section.locator(".msg-card", has_text="PRUEBA Lucía")).to_contain_text("Enviado", timeout=15000)
        assert sql("select count(*) from \"NotificationOutbox\" where channel <> 'MANUAL'") == "0"

    @step("A message opens its visit in the Agenda, and the visit shows the same messages")
    def _():
        section = desk.locator(".messages-section")
        section.get_by_role("tab", name="Por enviar").click()
        section.locator(".msg-card", has_text="PRUEBA Marta").get_by_role("button", name="Ver cita").click()
        panel = desk.locator(".detail-panel")
        expect(panel).to_contain_text("PRUEBA Marta", timeout=15000)
        messages = panel.get_by_role("region", name="Mensajes de la cita")
        expect(messages.locator(".msg-card")).to_contain_text("Reserva recibida")
        expect(messages.get_by_role("link", name="Abrir chat de WhatsApp")).to_have_attribute("href", re.compile(r"^https://wa\.me/\d+$"))
        desk.keyboard.press("Escape")
        expect(desk.locator(".drawer")).to_have_count(0)

    @step("Front desk is refused by the server on the menu, photos, team, settings and accounts")
    def _():
        c = state["desk_cookie"]
        category = sql("select id from \"ServiceCategory\" where name='Manos'")
        attempts = {
            "POST category": api("POST", "/api/admin/categories", {"name": "Intrusa"}, c),
            "POST services": api("POST", "/api/admin/services", {"name": "X", "categoryId": category, "description": None, "priceCents": 1, "durationMinutes": 30, "depositCents": 0, "technicianIds": []}, c),
            "DELETE photo": api("DELETE", "/api/admin/services/photos", {"id": "x"}, c),
            "POST team": api("POST", "/api/admin/technicians", {"name": "X"}, c),
            "PATCH settings": api("PATCH", "/api/admin/settings", {"name": "X"}, c),
            "GET accounts": api("GET", "/api/admin/staff", cookie=c),
            "POST accounts": api("POST", "/api/admin/staff", {"name": "X", "email": "x@x.test", "role": "OWNER", "temporaryPassword": "Temporal-Clave-2026!"}, c),
        }
        open_doors = [f"{k} -> {r.status_code}" for k, r in attempts.items() if r.status_code not in (403, 405)]
        assert not open_doors, "; ".join(open_doors)
        assert sql("select count(*) from \"StaffUser\" where role='OWNER'") == "1"

    def open_in_agenda(page, day, name):
        """Day view of the calendar: go to the day and tap the client's block."""
        open_tab(page, "Agenda")
        page.get_by_role("tab", name="Día").click()
        page.locator(".agenda-date input").fill(day.isoformat())
        page.locator(".cal-block", has_text=name).first.click(timeout=15000)
        expect(page.locator(".detail-panel")).to_contain_text(name)

    @step("Front desk records Marta's $150 transfer and confirms Lucía; both show as Confirmada")
    def _():
        open_in_agenda(desk, wednesday, "PRUEBA Marta")
        panel = desk.locator(".detail-panel")
        panel.locator("summary", has_text="Confirmar depósito").click()
        panel.get_by_role("button", name="Transferencia").click()
        desk.wait_for_timeout(800)
        if panel.get_by_role("button", name="Confirmada").count():
            panel.get_by_role("button", name="Confirmada").click()
        expect(panel).to_contain_text("Confirmada", timeout=15000)
        assert sql(f"select status || '/' || \"paymentStatus\" from \"Appointment\" where id='{state['marta']}'") == "CONFIRMED/PAID"
        open_in_agenda(desk, wednesday, "PRUEBA Lucía")
        panel = desk.locator(".detail-panel")
        if panel.get_by_role("button", name="Confirmada").count():
            panel.get_by_role("button", name="Confirmada").click()
        expect(panel).to_contain_text("Confirmada", timeout=15000)
        assert sql(f"select status from \"Appointment\" where id='{state['lucia']}'") == "CONFIRMED"
        shot(desk, "04-desk-agenda")

    @step("Front desk books a WhatsApp client from the calendar: taps Bea's 16:00, picks the service, records the deposit, and sends the confirmation")
    def _():
        open_tab(desk, "Agenda")
        desk.get_by_role("tab", name="Día").click()
        desk.locator(".agenda-date input").fill(wednesday.isoformat())
        bea = sql(f"select name from \"Technician\" where id='{state['bea']}'")
        desk.get_by_role("button", name=f"Nueva cita con {bea} a las 16:00").click(position={"x": 12, "y": 4})
        drawer = desk.get_by_role("dialog", name="Nueva cita")
        expect(drawer.get_by_label("Con quién")).to_have_value(state["bea"])
        drawer.get_by_label("Nombre").fill("PRUEBA Paseante")
        drawer.get_by_label("WhatsApp o teléfono").fill("33 4444 0004")
        gel = sql(f"select name from \"Service\" where id='{state['gel']}'")
        drawer.locator("button.chip", has_text=gel).click()
        expect(drawer.locator(".nv-time[aria-checked='true']")).to_contain_text("4:00", timeout=15000)
        drawer.get_by_label("Ya pagó el anticipo").check()
        drawer.get_by_role("button", name="Efectivo").click()
        shot(desk, "04b-new-visit")
        drawer.get_by_role("button", name=re.compile(r"^Agendar")).click()
        done = desk.get_by_role("dialog", name="Cita agendada")
        expect(done).to_contain_text("PRUEBA Paseante", timeout=15000)
        expect(done).to_contain_text("Confirmada")
        expect(done.get_by_role("link", name="Enviar confirmación por WhatsApp")).to_have_attribute("href", re.compile(r"^https://wa\.me/523344440004\?text="))
        done.get_by_role("button", name="Listo").click()
        state["walkin"] = sql("select a.id from \"Appointment\" a join \"Customer\" c on c.id=a.\"customerId\" where c.name='PRUEBA Paseante'")
        assert sql(f"select status || '/' || \"paymentStatus\" from \"Appointment\" where id='{state['walkin']}'") == "CONFIRMED/PAID"
        expect(desk.locator(".cal-block", has_text="PRUEBA Paseante")).to_be_visible(timeout=15000)
        open_in_agenda(desk, wednesday, "PRUEBA Paseante")

    # ---------------------------------------------------------------- nail technician
    tech = desk_page("tech")

    @step("The technician changes her temporary password and sees only the Agenda tab, with no way to add visits")
    def _():
        ui_first_login(tech, TECH)
        assert tabs(tech) == ["Agenda"], tabs(tech)
        expect(tech.get_by_role("button", name="+ Nueva cita")).to_have_count(0)
        expect(tech.locator(".cal-slot")).to_have_count(0)
        state["tech_cookie"] = login(TECH["email"], TECH["password"])

    @step("The technician's agenda shows only Ana's clients (Lucía), never Bea's (Marta, the walk-in)")
    def _():
        listing = api("GET", "/api/admin/appointments?pageSize=100", cookie=state["tech_cookie"])
        assert listing.status_code == 200, listing.status_code
        ids = {a["id"] for a in listing.json()["appointments"]}
        assert state["lucia"] in ids and state["marta"] not in ids and state["walkin"] not in ids, ids

    @step("The technician marks Lucía Llegó, En servicio and Completada from the agenda")
    def _():
        open_in_agenda(tech, wednesday, "PRUEBA Lucía")
        panel = tech.locator(".detail-panel")
        for label in ["Llegó", "En servicio", "Completada"]:
            panel.get_by_role("button", name=label).click()
            expect(tech.locator("body")).to_contain_text("Estado actualizado", timeout=15000)
            tech.wait_for_timeout(400)
        assert sql(f"select status from \"Appointment\" where id='{state['lucia']}'") == "COMPLETED"
        shot(tech, "05-tech-completed")

    @step("The technician cannot touch Bea's clients, cancel visits or book for others")
    def _():
        c = state["tech_cookie"]
        change = api("PATCH", "/api/admin/appointments/status", {"id": state["walkin"], "status": "CHECKED_IN"}, c)
        cancel = api("PATCH", "/api/admin/appointments/status", {"id": state["marta"], "status": "CANCELLED", "reason": "x"}, c)
        book = api("POST", "/api/admin/appointments", {"items": [{"position": 0, "serviceId": state["gel"], "technicianId": state["bea"], "startAt": utc_iso(thursday, 12)}], "name": "PRUEBA X", "phone": "33 4444 0099"}, c)
        payment = api("POST", "/api/admin/appointments/payment", {"action": "CONFIRM", "id": state["marta"], "method": "CASH"}, c)
        results = {"status": change.status_code, "cancel": cancel.status_code, "book": book.status_code, "payment": payment.status_code}
        assert all(code in (403, 409) for code in results.values()), results
        assert sql(f"select status from \"Appointment\" where id='{state['walkin']}'") != "CHECKED_IN"

    @step("Front desk marks the walk-in as No asistió with a note")
    def _():
        open_in_agenda(desk, wednesday, "PRUEBA Paseante")
        panel = desk.locator(".detail-panel")
        # The salon asks a deposit on every visit: the desk records it before marking the visit.
        if panel.locator("summary", has_text="Confirmar depósito").count():
            panel.locator("summary", has_text="Confirmar depósito").click()
            panel.get_by_role("button", name="Efectivo").click()
            expect(panel.locator("summary", has_text="Confirmar depósito")).to_have_count(0, timeout=15000)
        if panel.get_by_role("button", name="Confirmada").count():
            panel.get_by_role("button", name="Confirmada").click()
            expect(desk.locator("body")).to_contain_text("Estado actualizado", timeout=15000)
        panel.get_by_role("button", name="No asistió").click()
        # The note is asked inside the panel (1.14.1), not in a browser pop-up.
        ask = panel.get_by_role("group", name="Marcar no asistió")
        ask.get_by_label("Nota sobre la inasistencia (opcional)").fill("No llegó ni avisó")
        ask.get_by_role("button", name="Marcar no asistió").click()
        expect(panel).to_contain_text("No asistió", timeout=15000)
        # The button itself says "No asistió", so wait for the saved status rather than the text.
        status = ""
        for _attempt in range(30):
            status = sql(f"select status from \"Appointment\" where id='{state['walkin']}'")
            if status == "NO_SHOW":
                break
            desk.wait_for_timeout(500)
        assert status == "NO_SHOW", status

    # ---------------------------------------------------------------- manager
    boss = desk_page("manager")

    @step("The manager sees every section except Personal, and the server refuses her account changes")
    def _():
        ui_first_login(boss, BOSS)
        expected = [t for t in ALL_TABS if t != "Personal"]
        assert tabs(boss) == expected, tabs(boss)
        state["boss_cookie"] = login(BOSS["email"], BOSS["password"])
        c = state["boss_cookie"]
        listing = api("GET", "/api/admin/staff", cookie=c)
        promote = api("POST", "/api/admin/staff", {"name": "X", "email": "y@x.test", "role": "OWNER", "temporaryPassword": "Temporal-Clave-2026!"}, c)
        assert listing.status_code == 403 and promote.status_code == 403, (listing.status_code, promote.status_code)

    @step("The manager changes the Gel price to $380 and clients see it on the home page")
    def _():
        changed = api("PATCH", "/api/admin/services", {"id": state["gel"], "priceCents": 38000}, state["boss_cookie"])
        assert changed.status_code == 200, f"{changed.status_code} {changed.text[:160]}"
        assert "$380" in requests.get(BASE + "/", timeout=30).text

    # ---------------------------------------------------------------- owner keeps control
    @step("When the owner switches off the front-desk account, that person is signed out at once")
    def _():
        open_tab(owner, "Personal")
        owner.locator("tr", has_text=DESK["email"]).get_by_role("button", name="Editar").click()
        owner.locator("form.panel").get_by_label("Cuenta activa").uncheck()
        owner.locator("form.panel").get_by_role("button", name="Guardar cuenta").click()
        expect(owner.locator("tr", has_text=DESK["email"])).to_contain_text("Inactiva", timeout=15000)
        assert api("GET", "/api/admin/appointments", cookie=state["desk_cookie"]).status_code == 401
        desk.reload()
        desk.wait_for_url(re.compile(r"/admin/login"), timeout=15000)
        assert login(DESK["email"], DESK["password"]) is None

    @step("When the owner changes the manager to front desk, the manager is signed out and comes back with front-desk access only")
    def _():
        owner.locator("tr", has_text=BOSS["email"]).get_by_role("button", name="Editar").click()
        owner.locator("form.panel").get_by_label("Rol").select_option(label="Recepción")
        owner.locator("form.panel").get_by_role("button", name="Guardar cuenta").click()
        expect(owner.locator("tr", has_text=BOSS["email"])).to_contain_text("Recepción", timeout=15000)
        assert api("GET", "/api/admin/appointments", cookie=state["boss_cookie"]).status_code == 401
        ui_login(boss, BOSS["email"], BOSS["password"])
        boss.wait_for_url(re.compile(r"/admin$"), timeout=15000)
        assert tabs(boss) == DESK_TABS, tabs(boss)

    @step("The owner cannot switch off or demote herself while she is the only owner")
    def _():
        owner_cookie = login(OWNER["email"], OWNER["password"])
        me = sql(f"select id from \"StaffUser\" where email='{OWNER['email']}'")
        off = api("PATCH", "/api/admin/staff", {"id": me, "active": False}, owner_cookie)
        demote = api("PATCH", "/api/admin/staff", {"id": me, "role": "MANAGER"}, owner_cookie)
        assert off.status_code in (400, 409) and demote.status_code in (400, 409), (off.status_code, demote.status_code)
        assert sql(f"select role || '/' || active from \"StaffUser\" where id='{me}'") == "OWNER/true"

    @step("Nothing went out automatically: every message waits in the owner's panel until someone sends it")
    def _():
        rows = sql("select string_agg(distinct channel::text || '/' || status::text, ',') from \"NotificationOutbox\"")
        assert set(rows.split(",")) <= {"MANUAL/PENDING", "MANUAL/SENT"}, rows
        open_tab(owner, "Mensajes")
        expect(owner.locator(".messages-section .msg-card").first).to_be_visible(timeout=15000)
        shot(owner, "07-messages")

    @step("The reminder scheduler runs in the background on its own")
    def _():
        log = open(LOG, encoding="utf-8", errors="replace").read()
        assert "scheduler: /api/cron/notifications ok" in log and "scheduler: /api/cron/maintenance ok" in log, "scheduler not confirmed in the log"

    @step("At phone width (390 px) no public or admin page scrolls sideways")
    def _():
        phone = phone_page("phone-layout")
        wide = []
        for path in ["/", "/booking", "/customer", "/appointment", "/admin/login", state.get("lucia_url", "/")]:
            phone.goto(path if path.startswith("http") else BASE + path)
            phone.wait_for_timeout(500)
            if not no_side_scroll(phone):
                wide.append(path)
        ui_login(phone, OWNER["email"], OWNER["password"])
        phone.wait_for_url(re.compile(r"/admin$"), timeout=15000)
        for section in ALL_TABS:
            phone.locator(".admin-mobile-header select").select_option(value={"Agenda": "agenda", "Mensajes": "messages", "Servicios": "services", "Galería": "gallery", "Página de inicio": "home", "Reseñas": "reviews", "Equipo": "team", "Clientes": "customers", "Configuración": "settings", "Personal": "staff"}[section])
            phone.wait_for_timeout(700)
            if not no_side_scroll(phone):
                wide.append(f"admin {section}")
                shot(phone, f"wide-{section}")
        assert not wide, wide

    browser.close()

print(f"\n{len(passed)} passed, {len(problems)} problems")
for problem in problems:
    print(" -", problem)
sys.exit(1 if problems else 0)
