import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(resolve(root, path), "utf8");
const packageJson = JSON.parse(read("package.json"));
const route = read("app/api/admin/appointments/reschedule/route.ts");
const service = read("lib/booking/appointment-service.ts");
const client = read("components/admin/AdminAgenda.tsx");

const failures = [];
const requireText = (source, fragment, message) => {
  if (!source.includes(fragment)) failures.push(message);
};

if (packageJson.name !== "blackrococcov1") {
  failures.push(`package name is ${packageJson.name}; expected blackrococcov1`);
}

requireText(
  route,
  'layout: z.enum(["SEQUENTIAL", "PARALLEL"])',
  "reschedule route is missing the visit layout schema",
);
requireText(
  route,
  "items: z.array(itemSchema).min(1).max(6)",
  "reschedule route is missing the multi-service item schema",
);
requireText(
  route,
  "const { id, layout, items, reason } = parsed.data",
  "reschedule route is not mapping validated fields explicitly",
);
requireText(route, "appointmentId: id", "reschedule route is not passing appointmentId correctly");
requireText(route, "layout,", "reschedule route is not passing layout");
requireText(route, "items,", "reschedule route is not passing visit items");
requireText(service, "layout: VisitLayout;", "reschedule service is missing VisitLayout");
requireText(service, "items: VisitPlanRequestItem[];", "reschedule service is missing visit items");
requireText(client, "items: plan.items.map", "admin reschedule UI is missing the multi-service payload");

if (failures.length) {
  console.error(`Source coherence check failed for ${packageJson.name}@${packageJson.version}.`);
  console.error("An older Luna Nails release appears to have been mixed with Blackrococcov1.");
  for (const failure of failures) console.error(`- ${failure}`);
  console.error("Replace the Git repository contents from a clean archive and rebuild the latest commit.");
  process.exit(1);
}

console.log(`BUILD SOURCE VERIFIED: Blackrococcov1 ${packageJson.version}`);
console.log("Reschedule contract verified: layout + multi-service items.");
