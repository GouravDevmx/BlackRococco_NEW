"""HTTP-level security checks against a running production build.

Usage: python3 e2e/security_probe.py http://localhost:3100
Needs: CUSTOMER_AUTH_CHANNEL=console on the server (codes are read from the
NotificationOutbox table) and the bootstrap token in E2E_BOOTSTRAP_TOKEN.
"""

import json
import os
import re
import subprocess
import sys
import uuid

import requests

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:3100"
TOKEN = os.environ.get("E2E_BOOTSTRAP_TOKEN", "e2e-bootstrap-token-0123456789abcdefghij")
CRON = os.environ.get("E2E_CRON_SECRET", "e2e-cron-secret-0123456789abcdefghijklm")
# E2E_DB_URL (CI) or the local disposable cluster on port 5433.
PSQL = (["psql", os.environ["E2E_DB_URL"], "-tAc"] if os.environ.get("E2E_DB_URL")
        else ["psql", "-h", "127.0.0.1", "-p", "5433", "-U", "postgres", "-d", os.environ.get("E2E_DB", "blackrococcov1_e2e"), "-tAc"])
OWNER = {"name": "Probe Owner", "email": "probe-owner@blackrococo.test", "password": "Rococo-Segura-2026!"}
results = []


def sql(query):
    return subprocess.run(PSQL + [query], capture_output=True, text=True, check=True).stdout.strip()


def check(name, ok, detail=""):
    results.append((name, bool(ok), detail))
    print(f"  {'PASS' if ok else 'FAIL'}  {name}" + (f"  [{detail}]" if detail and not ok else ""))


def call(method, path, body=None, cookie=None, headers=None, raw=None):
    h = {"origin": BASE, "user-agent": f"probe-{uuid.uuid4()}", "x-forwarded-for": f"10.9.{uuid.uuid4().int % 250}.{uuid.uuid4().int % 250}"}
    if body is not None or raw is not None:
        h["content-type"] = "application/json"
    if cookie:
        h["cookie"] = cookie
    h.update(headers or {})
    return requests.request(method, BASE + path, data=raw if raw is not None else (json.dumps(body) if body is not None else None), headers=h, allow_redirects=False, timeout=30)


def session_cookie(response):
    raw = response.headers.get("set-cookie", "")
    match = re.search(r"([a-z_]+session[a-z_]*)=([^;]+)", raw, re.I)
    return (f"{match.group(1)}={match.group(2)}", raw) if match else (None, raw)


def staff_login(email, password):
    response = call("POST", "/api/auth/login", {"email": email, "password": password})
    return response, session_cookie(response)[0]


def latest_code(phone_digits):
    return sql(
        "SELECT payload->>'buttonParameter' FROM \"NotificationOutbox\" WHERE type='CUSTOMER_LOGIN_CODE' "
        f"AND recipient LIKE '%{phone_digits}' ORDER BY \"createdAt\" DESC LIMIT 1"
    )


print("\n1. Security headers")
home = requests.get(BASE + "/", timeout=30)
for header in ["X-Frame-Options", "X-Content-Type-Options", "Referrer-Policy", "Strict-Transport-Security", "Content-Security-Policy"]:
    check(f"header {header} present", header in home.headers)
check("no X-Powered-By leak", "X-Powered-By" not in home.headers)
api = requests.get(BASE + "/api/customer/me", timeout=30)
check("API responses are not cached", "no-store" in api.headers.get("cache-control", ""), api.headers.get("cache-control", ""))

print("\n2. Owner setup")
setup = call("POST", "/api/setup", {**OWNER, "bootstrapToken": TOKEN})
check("first owner can be created with the token", setup.status_code in (200, 201, 409), setup.status_code)
again = call("POST", "/api/setup", {**OWNER, "email": "intruder@blackrococo.test", "bootstrapToken": TOKEN})
check("setup cannot be replayed once an owner exists", again.status_code in (403, 409), again.status_code)
wrong = call("POST", "/api/setup", {**OWNER, "email": "x@y.test", "bootstrapToken": "nope"})
check("setup rejects a wrong token", wrong.status_code in (401, 403, 409), wrong.status_code)
login, owner_cookie = staff_login(OWNER["email"], OWNER["password"])
check("owner can log in", login.status_code == 200 and owner_cookie, login.status_code)
_, raw_cookie = session_cookie(login)
check("staff cookie is HttpOnly", "httponly" in raw_cookie.lower(), raw_cookie)
check("staff cookie is Secure in production", "secure" in raw_cookie.lower(), raw_cookie)
check("staff cookie is SameSite", "samesite=lax" in raw_cookie.lower() or "samesite=strict" in raw_cookie.lower(), raw_cookie)

print("\n3. Every admin endpoint refuses anonymous callers")
admin_routes = sorted(
    "/" + os.path.relpath(root, "app").replace(os.sep, "/")
    for root, _, files in os.walk("app/api/admin")
    if "route.ts" in files
)
leaks = []
for route in admin_routes:
    for method in ["GET", "POST", "PATCH", "DELETE"]:
        response = call(method, route, {} if method != "GET" else None)
        if response.status_code not in (401, 403, 405):
            leaks.append(f"{method} {route} -> {response.status_code}")
check(f"{len(admin_routes)} admin routes x 4 methods: all 401/403/405", not leaks, "; ".join(leaks[:5]))

print("\n4. A technician cannot reach owner tools")
techs = call("GET", "/api/admin/technicians", cookie=owner_cookie)
technician_id = (techs.json().get("technicians") or [{}])[0].get("id") if techs.ok else None
tech_email = f"probe-tech-{uuid.uuid4().hex[:6]}@blackrococo.test"
created = call("POST", "/api/admin/staff", {"name": "Probe Tech", "email": tech_email, "role": "TECHNICIAN", "technicianId": technician_id, "temporaryPassword": "Temporal-Segura-2026!"}, cookie=owner_cookie)
check("owner creates a technician account", created.status_code in (200, 201), f"{created.status_code} {created.text[:120]}")
_, tech_cookie = staff_login(tech_email, "Temporal-Segura-2026!")
changed = call("POST", "/api/auth/change-password", {"currentPassword": "Temporal-Segura-2026!", "newPassword": "Tecnica-Nueva-2026!"}, cookie=tech_cookie)
_, tech_cookie = staff_login(tech_email, "Tecnica-Nueva-2026!")
check("technician can log in after changing the temporary password", changed.status_code == 200 and tech_cookie, changed.status_code)
# GET /api/admin/settings is open to every staff role on purpose: the agenda needs
# the salon's time zone and hours. Changing settings is owner-only and checked below.
# Specialists read the menu and the team (the agenda needs them) but change neither.
closed = [("GET", "/api/admin/staff"), ("GET", "/api/admin/customers"), ("PATCH", "/api/admin/customers"), ("GET", "/api/admin/notifications"), ("PATCH", "/api/admin/notifications"),
          ("PATCH", "/api/admin/settings"), ("POST", "/api/admin/categories"), ("DELETE", "/api/admin/categories"), ("POST", "/api/admin/subcategories"), ("PATCH", "/api/admin/subcategories"), ("DELETE", "/api/admin/subcategories"), ("POST", "/api/admin/services"), ("DELETE", "/api/admin/services"), ("POST", "/api/admin/services/photos"),
          ("POST", "/api/admin/gallery"), ("DELETE", "/api/admin/gallery"),
          ("POST", "/api/admin/bundles"), ("PATCH", "/api/admin/bundles"), ("DELETE", "/api/admin/bundles"),
          ("POST", "/api/admin/extras"), ("PATCH", "/api/admin/extras"), ("DELETE", "/api/admin/extras"),
          ("GET", "/api/admin/reviews"), ("PATCH", "/api/admin/reviews"), ("DELETE", "/api/admin/reviews"),
          ("POST", "/api/admin/settings/photo"), ("DELETE", "/api/admin/settings/photo"), ("GET", "/api/admin/calendar"), ("POST", "/api/admin/calendar"),
          ("POST", "/api/admin/technicians"), ("POST", "/api/admin/time-off"), ("POST", "/api/admin/staff")]
open_doors = []
for method, route in closed:
    response = call(method, route, None if method == "GET" else {}, cookie=tech_cookie)
    if response.status_code not in (403, 405):
        open_doors.append(f"{method} {route} -> {response.status_code}")
check("technician gets 403 on staff, clients, messages, settings, home page, reviews, calendar, menu, bundles, extras, gallery and team changes", not open_doors, "; ".join(open_doors))
promote = call("PATCH", "/api/admin/staff", {"id": "self", "role": "OWNER"}, cookie=tech_cookie)
check("technician cannot promote themselves", promote.status_code in (403, 405), promote.status_code)

print("\n5. Session handling")
forged = call("GET", "/api/admin/staff", cookie="salon_session=eyJhbGciOiJub25lIn0.eyJzdWIiOiJ4In0.")
check("unsigned (alg=none) staff token is rejected", forged.status_code in (401, 403), forged.status_code)
logout = call("POST", "/api/auth/logout", {}, cookie=tech_cookie)
after = call("GET", "/api/admin/appointments", cookie=tech_cookie)
check("a logged-out staff session cannot be reused", after.status_code in (401, 403), f"logout {logout.status_code}, reuse {after.status_code}")
deactivate = call("PATCH", "/api/admin/staff", {"id": sql(f"SELECT id FROM \"StaffUser\" WHERE email='{tech_email}'"), "active": False}, cookie=owner_cookie)
_, tech_cookie2 = staff_login(tech_email, "Tecnica-Nueva-2026!")
check("a deactivated staff account cannot log in", deactivate.ok and not tech_cookie2, deactivate.status_code)

print("\n6. Staff lockout")
victim = f"probe-lock-{uuid.uuid4().hex[:6]}@blackrococo.test"
call("POST", "/api/admin/staff", {"name": "Lock Test", "email": victim, "role": "RECEPTIONIST", "temporaryPassword": "Bloqueo-Segura-2026!"}, cookie=owner_cookie)
statuses = [staff_login(victim, f"wrong-{i}")[0].status_code for i in range(5)]
correct, cookie = staff_login(victim, "Bloqueo-Segura-2026!")
check("5 wrong passwords lock the account, even the right password is then refused", correct.status_code in (423, 429, 403) and not cookie, f"{statuses} then {correct.status_code}")
check("lock answer says when to retry", "retry" in correct.text.lower() or correct.headers.get("retry-after"), correct.text[:120])
same_answer = staff_login("nobody-here@blackrococo.test", "whatever")[0]
check("unknown email and wrong password get the same answer (no account enumeration)", same_answer.status_code == 401 and statuses[0] == 401, f"{same_answer.status_code} vs {statuses[0]}")

print("\n7. Cron and health")
check("cron without secret is refused", call("POST", "/api/cron/notifications").status_code == 401)
check("cron with wrong secret is refused", call("POST", "/api/cron/maintenance", headers={"authorization": "Bearer nope"}).status_code == 401)
check("cron with the right secret runs", call("POST", "/api/cron/notifications", headers={"authorization": f"Bearer {CRON}"}).status_code == 200)
check("calendar job without secret is refused", call("POST", "/api/cron/calendar").status_code == 401)
calendar_job = call("POST", "/api/cron/calendar", headers={"authorization": f"Bearer {CRON}"})
check("calendar job with the secret runs and does nothing until Google is connected", calendar_job.status_code == 200 and calendar_job.json().get("connected") is False, calendar_job.text[:120])
health = requests.get(BASE + "/api/health", timeout=10)
check("health endpoint leaks no secrets", not re.search(r"postgres://|secret|password", health.text, re.I), health.text[:80])

print("\n8. Malformed and oversized requests")
check("broken JSON -> 400", call("POST", "/api/customer/auth/signup", raw="{name:").status_code == 400)
check("JSON array instead of object -> 400", call("POST", "/api/public/appointments", raw="[]").status_code == 400)
big = call("POST", "/api/customer/auth/signup", raw=json.dumps({"name": "A" * 2_000_000, "phone": "3312345678"}))
check("2 MB body -> 400/413, not 500", big.status_code in (400, 413), big.status_code)
wrong_type = requests.post(BASE + "/api/customer/auth/signup", data="name=x", headers={"origin": BASE, "content-type": "application/x-www-form-urlencoded"}, timeout=10)
check("form-encoded body -> 4xx", 400 <= wrong_type.status_code < 500, wrong_type.status_code)
cross = requests.post(BASE + "/api/customer/auth/signup", json={"name": "x", "phone": "3312345678"}, headers={"sec-fetch-site": "cross-site"}, timeout=10)
check("browser POST marked cross-site is refused even without Origin", cross.status_code == 403, cross.status_code)
evil = call("POST", "/api/auth/login", {"email": OWNER["email"], "password": OWNER["password"]}, headers={"origin": "https://evil.example"})
check("login from another site's origin is refused", evil.status_code == 403, evil.status_code)
errors = [call("GET", p) for p in ["/api/public/appointments/lookup?reference=%27%20OR%201=1--", "/api/public/availability?date=2026-13-45&serviceIds=x"]]
check("bad query strings -> 4xx without stack traces", all(400 <= r.status_code < 500 and "at " not in r.text and "prisma" not in r.text.lower() for r in errors), [r.status_code for r in errors])

print("\n9. Stored XSS: hostile text is shown as text")
xss_name = '<img src=x onerror="window.__xss=1">Ana'
xss_phone = f"33{uuid.uuid4().int % 10**8:08d}"
signup = call("POST", "/api/customer/auth/signup", {"name": xss_name, "phone": xss_phone, "acceptPrivacy": True})
check("sign-up accepts the hostile name as plain text", signup.status_code == 200, f"{signup.status_code} {signup.text[:120]}")
code = latest_code(xss_phone[-8:])
verify = call("POST", "/api/customer/auth/verify", {"requestId": signup.json().get("requestId"), "code": code})
client_cookie, raw_client = session_cookie(verify)
print(f"    (code {'found' if code else 'missing'}, verify {verify.status_code})")
check("client cookie is HttpOnly + Secure + SameSite", all(flag in raw_client.lower() for flag in ["httponly", "secure", "samesite"]), raw_client)
call("PATCH", "/api/customer/profile", {"name": xss_name, "allergies": "<script>window.__xss=2</script>látex", "birthMonth": None, "birthDay": None}, cookie=client_cookie)
for path, cookie in [("/customer", client_cookie), ("/admin", owner_cookie)]:
    html = call("GET", path, cookie=cookie).text
    check(f"{path}: hostile markup is escaped in the server HTML", "<img src=x onerror" not in html and "<script>window.__xss" not in html)

print("\n10. Client logout ends the session everywhere")
me_before = call("GET", "/api/customer/me", cookie=client_cookie).status_code
call("POST", "/api/customer/auth/logout", {}, cookie=client_cookie)
me_after = call("GET", "/api/customer/me", cookie=client_cookie)
check("a logged-out client token cannot be reused", me_before == 200 and me_after.status_code == 401, f"{me_before} -> {me_after.status_code}")

print(f"\n{sum(ok for _, ok, _ in results)}/{len(results)} checks passed")
sys.exit(0 if all(ok for _, ok, _ in results) else 1)
