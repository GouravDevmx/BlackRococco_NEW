import autocannon from "autocannon";
import fs from "node:fs";
// Usage: npm i autocannon@7.15.0 && BASE_URL=... OWNER_COOKIE="salon_session=..." \
//        CLIENT_COOKIE="salon_customer_session=..." node e2e/load_test.mjs
// Only against a disposable copy: run e2e/volume_seed.sql first for realistic data.
const B = process.env.BASE_URL || "http://localhost:3100";
const owner = process.env.OWNER_COOKIE || "";
const client = process.env.CLIENT_COOKIE || "";
const date = new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10);
const rotate = (req) => { req.headers = { ...req.headers, "x-forwarded-for": `10.${Math.random()*250|0}.${Math.random()*250|0}.${Math.random()*250|0}` }; return req; };
const scenarios = [
  ["Homepage", "/", {}],
  ["Booking page", "/booking", {}],
  ["Services API", "/api/public/services", {}],
  ["Availability (many visitors)", `/api/public/availability?serviceId=seed-manicure-gel&date=${date}`, { rotate: true }],
  ["Client profile API (5k clients, 22k visits)", "/api/customer/me", { cookie: client }],
  ["Client account page", "/customer", { cookie: client }],
  ["Admin agenda, 7 days", "/api/admin/appointments", { cookie: owner }],
  ["Admin client search", "/api/admin/customers?search=Clienta%2012", { cookie: owner }],
  ["Admin coupons", "/api/admin/coupons", { cookie: owner }],
];
(async () => {
  const rows = [];
  for (const [name, path, opt] of scenarios) {
    const r = await autocannon({
      url: B + path, connections: 20, duration: 15,
      headers: opt.cookie ? { cookie: opt.cookie } : {},
      requests: opt.rotate ? [{ setupRequest: rotate }] : undefined,
    });
    rows.push({ name, rps: Math.round(r.requests.average), p50: r.latency.p50, p90: r.latency.p90, p99: r.latency.p99, max: r.latency.max, total: r.requests.total, non2xx: r.non2xx, errors: r.errors + r.timeouts });
    console.log(JSON.stringify(rows.at(-1)));
  }
  // One address hammering availability: the limiter should answer 429 instead of letting it through.
  const flood = await autocannon({ url: `${B}/api/public/availability?serviceId=seed-manicure-gel&date=${date}`, connections: 10, amount: 400, headers: { "x-forwarded-for": "10.200.200.200" } });
  console.log(JSON.stringify({ name: "Flood from one address", total: flood.requests.total, non2xx: flood.non2xx, status: flood.statusCodeStats }));
  fs.writeFileSync("results.json", JSON.stringify(rows, null, 1));
})();
