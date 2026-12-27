import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "../../lib/db";
import { hasIntegrationDatabase } from "./helpers";

vi.mock("@/lib/auth", async () => {
  const actual = await vi.importActual<typeof import("../../lib/auth")>("../../lib/auth");
  const owner = { id: "it-settings-owner", name: "Owner", email: "o@example.test", role: "OWNER", technicianId: null, mustChangePassword: false };
  return { ...actual, requirePermission: vi.fn(async () => owner), requireStaff: vi.fn(async () => owner) };
});

import { GET as settingsGet, PATCH as settingsPatch } from "../../app/api/admin/settings/route";

/** Configuración: the WhatsApp number must be usable and Instagram is stored as a plain handle. */
const describeDb = hasIntegrationDatabase() ? describe : describe.skip;
const ORIGIN = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
let original: Record<string, unknown>;

async function save(patch: Record<string, unknown>) {
  const response = await settingsPatch(new Request(`${ORIGIN}/api/admin/settings`, { method: "PATCH", headers: { "content-type": "application/json", origin: ORIGIN }, body: JSON.stringify({ ...original, ...patch }) }));
  return { status: response.status, body: (await response.json()) as { code?: string; settings?: { instagram: string | null; whatsapp: string | null } } };
}

describeDb("salon settings", () => {
  beforeAll(async () => {
    original = ((await (await settingsGet(new Request(`${ORIGIN}/api/admin/settings`))).json()) as { settings: Record<string, unknown> }).settings;
  });
  afterAll(async () => {
    await db.salonSettings.update({ where: { id: "primary" }, data: { instagram: (original.instagram as string | null) ?? null, whatsapp: (original.whatsapp as string | null) ?? null } });
  });

  it("stores Instagram as a handle whether pasted with @ or as a link, and clears it when empty", async () => {
    expect((await save({ instagram: "https://www.instagram.com/blackrococo.gdl/" })).body.settings?.instagram).toBe("blackrococo.gdl");
    expect((await save({ instagram: "@blackrococo.gdl" })).body.settings?.instagram).toBe("blackrococo.gdl");
    const bad = await save({ instagram: "black rococo" });
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe("INVALID_INSTAGRAM");
    expect((await save({ instagram: "" })).body.settings?.instagram).toBeNull();
  });

  it("refuses a WhatsApp number without the country code, so the WhatsApp button always works", async () => {
    const bad = await save({ whatsapp: "1234 5678" });
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe("INVALID_WHATSAPP");
    expect((await save({ whatsapp: "+52 33 1234 5678" })).body.settings?.whatsapp).toBe("+52 33 1234 5678");
    // Written the way people do in Guadalajara, without +52: saved with it, so the button reaches Mexico.
    expect((await save({ whatsapp: "33 1234 5678" })).body.settings?.whatsapp).toBe("+52 33 1234 5678");
    expect((await save({ whatsapp: "+1 (415) 555-0101" })).body.settings?.whatsapp).toBe("+14155550101");
    expect((await save({ whatsapp: "" })).body.settings?.whatsapp).toBeNull();
  });
});
