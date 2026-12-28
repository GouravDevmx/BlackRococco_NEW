// Built-in scheduler: runs the background jobs inside the same container, so no
// separate cron service is needed. It calls the app's own job endpoints on localhost
// with CRON_SECRET, exactly as an outside scheduler would.
//   notifications - reminders and message retries   every NOTIFICATIONS_EVERY_SECONDS (120)
//   maintenance   - expire unpaid bookings, holds, waitlist offers, birthday coupons
//                                                    every MAINTENANCE_EVERY_SECONDS (300)
//   calendar      - confirmed citas to Google Calendar  every CALENDAR_EVERY_SECONDS (60)
// Turn off with RUN_SCHEDULER=false (for example if you add an external cron instead).

const port = process.env.PORT || "3000";
const base = `http://127.0.0.1:${port}`;
const secret = process.env.CRON_SECRET || "";
const every = (name, fallback) => {
  const value = Number.parseInt(process.env[name] || "", 10);
  return Number.isFinite(value) && value >= 30 ? value : fallback;
};
const jobs = [
  { path: "/api/cron/notifications", seconds: every("NOTIFICATIONS_EVERY_SECONDS", 120) },
  { path: "/api/cron/maintenance", seconds: every("MAINTENANCE_EVERY_SECONDS", 300) },
  // 1.18: confirmed citas to the salon's Google Calendar (does nothing until it is connected).
  { path: "/api/cron/calendar", seconds: every("CALENDAR_EVERY_SECONDS", 60) },
];
const log = (message) => console.log(`scheduler: ${message}`);

if (process.env.RUN_SCHEDULER === "false") {
  log("off (RUN_SCHEDULER=false)");
  process.exit(0);
}
if (secret.length < 32) {
  log("not started: CRON_SECRET is missing or shorter than 32 characters");
  process.exit(0);
}

async function waitForApp() {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    try {
      const response = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(5000) });
      if (response.ok) return true;
    } catch {
      // not listening yet
    }
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  return false;
}

const running = new Set();
const failures = new Map();

async function run(job) {
  if (running.has(job.path)) return; // never overlap the same job
  running.add(job.path);
  try {
    const response = await fetch(`${base}${job.path}`, {
      method: "POST",
      headers: { authorization: `Bearer ${secret}` },
      signal: AbortSignal.timeout(110_000),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    if (failures.get(job.path)) log(`${job.path} working again`);
    else if (!failures.has(job.path)) log(`${job.path} ok`); // first run, so the logs show the jobs work
    failures.set(job.path, 0);
  } catch (error) {
    const count = (failures.get(job.path) || 0) + 1;
    failures.set(job.path, count);
    // Log the first failure and then every tenth, so a long outage does not flood the logs.
    if (count === 1 || count % 10 === 0) log(`${job.path} failed (${count}x): ${error instanceof Error ? error.message : error}`);
  } finally {
    running.delete(job.path);
  }
}

const ready = await waitForApp();
if (!ready) {
  log("app did not answer /api/health; jobs not started");
  process.exit(0);
}
log(`started: ${jobs.map((job) => `${job.path} every ${job.seconds}s`).join(", ")}`);
for (const job of jobs) {
  void run(job);
  setInterval(() => void run(job), job.seconds * 1000).unref?.();
}
// Keep the process alive while the timers run.
setInterval(() => {}, 1 << 30);
