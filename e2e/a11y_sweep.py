"""Accessibility sweep with axe-core over interactive states (phone and desktop).

Runs against the local test server on :3100 after journeys.py has filled the database.
Prints one line per (state, rule) with the number of affected elements.
"""
import json
import os
import re
import sys
from playwright.sync_api import sync_playwright

BASE = "http://localhost:3100"
AXE = open(os.environ.get("AXE_PATH", "node_modules/axe-core/axe.min.js")).read()
OWNER = {"email": "owner@blackrococo.test", "password": "Rococo-Segura-2026!"}
problems = []


def audit(page, label):
    page.add_script_tag(content=AXE)
    result = page.evaluate("""async () => {
        // 1.29: judge the page at rest, not in the middle of a fade.
        document.getAnimations().forEach((item) => { if (item.effect?.getComputedTiming().endTime < 20000 && item.timeline === document.timeline) item.finish(); });
        const r = await axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice'] } });
        return r.violations.map(v => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.slice(0, 4).map(n => n.target.join(' ') + ' :: ' + (n.failureSummary || '').split('\\n').slice(1, 2).join('')) , count: v.nodes.length }));
    }""")
    for v in result:
        problems.append((label, v))
        print(f"[{label}] {v['impact']} {v['id']} x{v['count']}: {v['help']}")
        for n in v["nodes"]:
            print("     ", n[:220])
    if not result:
        print(f"[{label}] ok")


with sync_playwright() as p:
    browser = p.chromium.launch()
    for width, tag in ((390, "phone"), (1280, "desk")):
        ctx = browser.new_context(viewport={"width": width, "height": 860}, locale="es-MX", timezone_id="America/Mexico_City")
        page = ctx.new_page()
        for path in ("/", "/servicios", "/galeria", "/guias", "/guias/que-es-la-manicura-rusa", "/appointment/manage", "/no-existe", "/en", "/en/servicios", "/en/booking", "/en/guias/que-es-la-manicura-rusa", "/en/appointment"):
            page.goto(BASE + path, wait_until="networkidle")
            audit(page, f"{tag} {path}")
        # 1.18: the review form at the end of the home page, open.
        page.goto(BASE + "/#resenas", wait_until="networkidle")
        page.get_by_role("button", name="Escribir una reseña").click()
        audit(page, f"{tag} home:review form")
        # 1.22: the details window, for a service and for a package.
        for kind in (".sm-card .sm-details", ".pr-card .sm-details"):
            if not page.locator(kind).count(): continue
            page.goto(BASE + "/", wait_until="networkidle")
            # 1.27: on phones the card itself (its name) opens the details.
            page.locator(kind if page.locator(kind).first.is_visible() else ".sm-card .sm-name > *").first.click()
            page.locator(".sd-times ul, .sd-times .hm-link").first.wait_for(timeout=15000)
            audit(page, f"{tag} home:details {kind}")
        page.goto(BASE + "/servicios", wait_until="networkidle")
        first = page.locator("a[href^='/servicios/']").first
        href = first.get_attribute("href")
        page.goto(BASE + href, wait_until="networkidle")
        audit(page, f"{tag} {href}")

        # Booking flow states
        page.goto(BASE + "/booking", wait_until="networkidle")
        audit(page, f"{tag} booking:start")
        page.goto(BASE + "/booking?service=seed-retiro-gel", wait_until="networkidle")
        audit(page, f"{tag} booking:service-picked")
        page.locator(".bk-bar").get_by_role("button", name="Elegir horario").click()
        page.locator(".visit-plan-option, .bk-none").first.wait_for(timeout=20000)
        audit(page, f"{tag} booking:times")
        page.locator(".visit-plan-option").first.click()
        page.get_by_role("heading", name="Tus datos").wait_for(timeout=15000)
        audit(page, f"{tag} booking:details")
        page.get_by_label("Nombre completo").fill("Prueba Accesible")
        page.get_by_label("Teléfono", exact=True).fill("3312345678" if tag == "phone" else "3387654321")
        page.get_by_role("button", name=re.compile("^Reservar")).click()
        page.wait_for_url(re.compile(r"/appointment/manage"), timeout=20000)
        page.wait_for_timeout(800)
        audit(page, f"{tag} appointment:received")
        page.goto(BASE + "/booking", wait_until="networkidle")
        if page.get_by_role("tab", name="Paquetes").count():
            page.get_by_role("tab", name="Paquetes").click(); page.wait_for_timeout(300)
            audit(page, f"{tag} booking:paquetes")
        ctx.close()

    # Admin, desktop and phone
    for width, tag in ((1280, "desk"), (390, "phone")):
        ctx = browser.new_context(viewport={"width": width, "height": 860}, locale="es-MX", timezone_id="America/Mexico_City")
        page = ctx.new_page()
        page.goto(BASE + "/admin/login", wait_until="networkidle")
        audit(page, f"{tag} admin:login")
        page.get_by_label("Correo electrónico").fill(OWNER["email"])
        page.get_by_label("Contraseña", exact=True).fill(OWNER["password"])
        page.get_by_role("button", name="Entrar").click()
        page.locator(".admin-app").wait_for(timeout=15000)
        values = {"Agenda": "agenda", "Mensajes": "messages", "Servicios": "services", "Galería": "gallery", "Página de inicio": "home", "Reseñas": "reviews", "Equipo": "team", "Clientes": "customers", "Configuración": "settings", "Personal": "staff"}
        for name, value in values.items():
            if tag == "phone":
                page.get_by_label("Sección del panel").select_option(value=value)
            else:
                page.locator(".admin-tabs button", has_text=name).click()
            page.wait_for_timeout(900)
            audit(page, f"{tag} admin:{name}")
            if name == "Agenda":
                # Week and list views, a visit's panel and the new-visit form.
                for view in ("Semana", "Lista", "Día"):
                    page.get_by_role("tab", name=view).click(); page.wait_for_timeout(700)
                    audit(page, f"{tag} admin:Agenda {view}")
                if page.locator(".cal-block").count():
                    page.locator(".cal-block").first.click(); page.wait_for_timeout(900)
                    audit(page, f"{tag} admin:visit panel")
                    page.keyboard.press("Escape")
                page.get_by_role("button", name="+ Nueva cita").click(); page.wait_for_timeout(700)
                chips = page.locator(".new-visit button.chip")
                if chips.count():
                    chips.first.click(); page.wait_for_timeout(1500)
                audit(page, f"{tag} admin:new visit")
                page.keyboard.press("Escape"); page.wait_for_timeout(300)
        ctx.close()
    browser.close()

print(f"\n{len(problems)} rule failures")
sys.exit(1 if problems else 0)
