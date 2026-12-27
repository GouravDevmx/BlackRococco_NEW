import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Runs before every build: refuses a tree that mixes files from different releases
// (for example a partial browser upload over an older version).
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(resolve(root, path), "utf8");
const packageJson = JSON.parse(read("package.json"));
const failures = [];
const requireText = (path, fragment, message) => {
  if (!read(path).includes(fragment)) failures.push(message);
};

if (packageJson.name !== "blackrococcov1") failures.push(`package name is ${packageJson.name}; expected blackrococcov1`);
if (!read("lib/version.ts").includes(`"${packageJson.version}"`)) failures.push("lib/version.ts does not match package.json");

// 1.5-1.6: categories, service photos, staff-sent WhatsApp messages and the gallery are present…
for (const path of ["lib/public-catalog.ts", "lib/photo-storage.ts", "app/api/admin/categories/route.ts", "app/api/admin/services/photos/route.ts", "components/admin/AdminMessages.tsx", "app/api/admin/gallery/route.ts", "app/galeria/page.tsx", "components/WhatsAppButton.tsx", "app/api/admin/bundles/route.ts", "lib/booking/pricing.ts", "components/admin/AdminCategories.tsx", "app/api/admin/subcategories/route.ts", "components/admin/AgendaCalendar.tsx", "components/admin/NewVisit.tsx", "components/Ornament.tsx", "lib/after-response.ts", "app/sitemap.ts", "app/servicios/page.tsx", "lib/seo.ts"]) {
  if (!existsSync(resolve(root, path))) failures.push(`${path} is missing`);
}
// …and the features removed in 1.5 are gone.
for (const path of ["lib/coupons", "lib/loyalty", "lib/waitlist", "lib/inventory", "lib/audit.ts", "app/api/webhooks", "app/gallery"]) {
  if (existsSync(resolve(root, path))) failures.push(`${path} belongs to an older release`);
}
requireText("app/api/admin/appointments/reschedule/route.ts", "items: z.array(itemSchema).min(1).max(6)", "reschedule route is missing the multi-service item schema");
requireText("lib/booking/appointment-service.ts", "items: VisitPlanRequestItem[];", "reschedule service is missing visit items");
requireText("components/admin/AdminAgenda.tsx", "items: plan.items.map", "admin reschedule UI is missing the multi-service payload");

if (failures.length) {
  console.error(`Source coherence check failed for ${packageJson.name}@${packageJson.version}.`);
  for (const failure of failures) console.error(`- ${failure}`);
  console.error("Replace the Git repository contents from one release and rebuild.");
  process.exit(1);
}
console.log(`BUILD SOURCE VERIFIED: Blackrococcov1 ${packageJson.version}`);
