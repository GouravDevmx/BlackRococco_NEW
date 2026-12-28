"""Exploratory sweep: every public page and every staff tab at phone, small phone and desktop
widths. Fails on console errors, uncaught exceptions, server errors, horizontal scrolling,
controls without an accessible name, and raw or English text where clients read Spanish.

Run after e2e/journeys.py on the same database (it signs in as the owner that the journeys create):
    BASE_URL=http://localhost:3100 python3 e2e/sweep.py
"""
import os
import re
import sys

from playwright.sync_api import sync_playwright

BASE = os.environ.get("BASE_URL", "http://localhost:3100").rstrip("/")
OWNER = {"email": "owner@blackrococo.test", "password": "Rococo-Segura-2026!"}
VIEWPORTS = [(320, 640), (390, 844), (1366, 900)]
PUBLIC = ["/", "/booking", "/galeria", "/servicios", "/servicios/manicure-gel", "/guias", "/guias/que-es-la-manicura-rusa", "/guias/gelish-acrilico-o-rubber", "/guias/como-cuidar-tu-manicura", "/sitemap.xml", "/robots.txt", "/appointment", "/appointment/manage", "/customer", "/admin/login", "/esta-pagina-no-existe"]
ADMIN_TABS = ["Agenda", "Mensajes", "Servicios", "Galería", "Equipo", "Clientes", "Configuración", "Personal"]
# Raw values and English UI words that should never reach a Spanish-speaking client or staff member.
BAD_TEXT = re.compile(r"\b(undefined|NaN|null|\[object Object\]|Invalid Date|Failed to fetch|Loading\.\.\.|Something went wrong|Submit|Unauthorized|Internal Server Error)\b")
# Expected answers: signed-out probes of the client and staff session endpoints.
EXPECTED_STATUS = {("/api/customer/me", 401), ("/api/admin/me", 401), ("/api/auth/me", 401)}

problems: list[str] = []


def audit(page, where: str):
    text = page.locator("body").inner_text()
    for match in set(BAD_TEXT.findall(text)):
        problems.append(f"{where}: shows '{match}'")
    if page.evaluate("document.documentElement.scrollWidth > innerWidth + 1"):
        problems.append(f"{where}: horizontal scrolling ({page.evaluate('document.documentElement.scrollWidth')}px)")
    unnamed = page.evaluate("""() => [...document.querySelectorAll('button, a[href], input:not([type=hidden]), select, textarea')]
        .filter((el) => el.offsetParent !== null)
        // Controls inside a closed <details> still have a box in Chrome, but nobody can see or reach them.
        .filter((el) => !el.closest('details:not([open]) > :not(summary)'))
        .filter((el) => {
          const label = el.getAttribute('aria-label') || el.getAttribute('aria-labelledby') || el.getAttribute('title')
            || (el.labels && el.labels.length && [...el.labels].map((l) => l.innerText).join('').trim())
            || (['SELECT', 'INPUT', 'TEXTAREA'].includes(el.tagName) ? '' : el.innerText.trim())
            || el.getAttribute('alt') || el.querySelector('img[alt]')?.getAttribute('alt')
            || (el.getAttribute('placeholder'));
          return !label;
        })
        .map((el) => el.outerHTML.slice(0, 90))""")
    for html in unnamed[:5]:
        problems.append(f"{where}: control without a name: {html}")
    missing_alt = page.evaluate("() => [...document.querySelectorAll('img')].filter((img) => !img.hasAttribute('alt')).map((img) => img.src.slice(-60))")
    for src in missing_alt[:5]:
        problems.append(f"{where}: image without alt: {src}")


def watch(page, where_ref: dict):
    # "Failed to load resource" lines repeat what on_response already judged (expected 401/404 included).
    page.on("console", lambda msg: msg.type == "error" and not msg.text.startswith("Failed to load resource")
            and problems.append(f"{where_ref['where']}: console error: {msg.text[:160]}"))
    page.on("pageerror", lambda error: problems.append(f"{where_ref['where']}: uncaught: {str(error)[:160]}"))

    def on_response(response):
        url = response.url
        if not url.startswith(BASE):
            return
        path = url[len(BASE):].split("?")[0]
        if response.status >= 500 or (response.status >= 400 and (path, response.status) not in EXPECTED_STATUS and not path.startswith("/esta-pagina")):
            problems.append(f"{where_ref['where']}: {response.status} from {path}")
    page.on("response", on_response)


def main():
    with sync_playwright() as p:
        browser = p.chromium.launch()
        for width, height in VIEWPORTS:
            ctx = browser.new_context(viewport={"width": width, "height": height}, locale="es-MX", timezone_id="America/Mexico_City",
                                      is_mobile=width < 800, has_touch=width < 800)
            page = ctx.new_page()
            where = {"where": ""}
            watch(page, where)
            for path in PUBLIC:
                where["where"] = f"{width}px {path}"
                page.goto(f"{BASE}{path}", wait_until="load")
                page.wait_for_timeout(1200)
                audit(page, where["where"])
            # Staff area, every tab.
            where["where"] = f"{width}px /admin login"
            page.goto(f"{BASE}/admin/login", wait_until="load")
            page.get_by_label("Correo electrónico").fill(OWNER["email"])
            page.get_by_label("Contraseña").fill(OWNER["password"])
            page.get_by_role("button", name="Entrar").click()
            page.wait_for_url(re.compile(r"/admin(?!/login)"), timeout=20000)
            for tab in ADMIN_TABS:
                where["where"] = f"{width}px /admin › {tab}"
                # Phones switch sections with a dropdown; wider screens use the sidebar.
                picker = page.locator(".admin-mobile-header select")
                if picker.is_visible():
                    picker.select_option(value={"Agenda": "agenda", "Mensajes": "messages", "Servicios": "services", "Galería": "gallery", "Equipo": "team", "Clientes": "customers", "Configuración": "settings", "Personal": "staff"}[tab])
                else:
                    button = page.locator(".admin-tabs").get_by_role("button", name=re.compile(rf"^{tab}( \d+ por enviar)?$"))
                    if not button.count():
                        problems.append(f"{where['where']}: tab missing")
                        continue
                    button.click()
                page.wait_for_timeout(1500)
                audit(page, where["where"])
            ctx.close()
        browser.close()

    unique = list(dict.fromkeys(problems))
    print(f"{len(unique)} problems")
    for problem in unique:
        print(" -", problem)
    sys.exit(1 if unique else 0)


if __name__ == "__main__":
    main()
