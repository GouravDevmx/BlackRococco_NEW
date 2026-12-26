import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

describe("repository contracts", () => {
  it("keeps the admin reschedule API on the multi-service contract", () => {
    const route = readFileSync(
      resolve("app/api/admin/appointments/reschedule/route.ts"),
      "utf8",
    );
    expect(route).toContain("items: z.array(itemSchema).min(1).max(6)");
    expect(route).not.toContain("const schema = z.object({\n  id: z.string().min(1),\n  technicianId:");
  });

  it("uses Prisma config instead of the deprecated package seed field", () => {
    const pkg = JSON.parse(readFileSync(resolve("package.json"), "utf8")) as {
      prisma?: unknown;
    };
    const config = readFileSync(resolve("prisma.config.ts"), "utf8");
    expect(pkg.prisma).toBeUndefined();
    expect(config).toContain('seed: "tsx prisma/seed.ts"');
  });

  it("does not migrate or seed the database during the application build", () => {
    const pkg = JSON.parse(readFileSync(resolve("package.json"), "utf8")) as {
      scripts: Record<string, string>;
    };
    expect(pkg.scripts.build).not.toMatch(/migrate|seed/);
  });

  it("ships segment-level overlap protection for multi-service visits", () => {
    const migration = readFileSync(
      resolve("prisma/migrations/202608120002_product_completeness/migration.sql"),
      "utf8",
    );
    expect(migration).toContain('DROP CONSTRAINT IF EXISTS "Appointment_no_technician_overlap"');
    expect(migration).toContain('CONSTRAINT "AppointmentItem_no_technician_overlap"');
    expect(migration).toContain('"technicianId" WITH =');
    expect(migration).toContain("tsrange(\"startAt\", \"endAt\", '[)') WITH &&");
    expect(migration).toContain('WHERE ("blocksSchedule" = true)');
  });

  it("requires an explicit, test-named database for integration tests", () => {
    const helpers = readFileSync(resolve("tests/integration/helpers.ts"), "utf8");
    const workflow = readFileSync(resolve(".github/workflows/ci.yml"), "utf8");
    const config = readFileSync(resolve("vitest.config.ts"), "utf8");
    expect(helpers).toContain('RUN_DATABASE_TESTS !== "true"');
    expect(helpers).toContain("/test/i.test(databaseName)");
    expect(workflow).toContain('RUN_DATABASE_TESTS: "true"');
    expect(config).toContain("fileParallelism: false");
    expect(config).toContain("maxWorkers: 1");
  });

  it("keeps production seeding opt-in and preserves existing catalogue edits", () => {
    const seed = readFileSync(resolve("prisma/seed.ts"), "utf8");
    const workflow = readFileSync(resolve(".github/workflows/database-release.yml"), "utf8");
    expect(seed.match(/update: \{\}/g)?.length).toBeGreaterThanOrEqual(5);
    expect(workflow).toContain("default: false");
    expect(workflow).toContain("run_seed");
  });

  it("requires an explicitly supplied administrator password", () => {
    const seed = readFileSync(resolve("prisma/seed.ts"), "utf8");
    expect(seed).toContain("INITIAL_ADMIN_PASSWORD");
    expect(seed).not.toMatch(/initialAdminPassword\s*=\s*['"][^'"]+['"]/);
  });
});
