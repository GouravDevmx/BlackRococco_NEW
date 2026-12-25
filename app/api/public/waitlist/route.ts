import { z } from "zod";
import { createWaitlistEntry, cancelWaitlistEntry } from "@/lib/waitlist/service";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";
import { enforceRateLimit } from "@/lib/rate-limit";

const serviceSchema = z.object({
  serviceId: z.string().trim().min(1).max(100),
  technicianId: z.union([z.string().trim().min(1).max(100), z.literal(""), z.null()]).optional(),
});
const createSchema = z.object({
  managementToken: z.string().min(32).max(200),
  name: z.string().trim().min(2).max(100),
  phone: z.string().trim().min(7).max(30),
  email: z.union([z.string().trim().email(), z.literal(""), z.null()]).optional(),
  layout: z.enum(["SEQUENTIAL", "PARALLEL"]),
  dateFrom: z.string().trim(),
  dateTo: z.string().trim(),
  preferredStartMinutes: z.number().int().min(0).max(1439).optional().nullable(),
  preferredEndMinutes: z.number().int().min(1).max(1440).optional().nullable(),
  notes: z.union([z.string().trim().max(500), z.literal(""), z.null()]).optional(),
  services: z.array(serviceSchema).min(1).max(6),
});
const deleteSchema = z.object({ managementToken: z.string().min(32).max(200) });

export async function POST(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    await enforceRateLimit(request, "create-waitlist", 6, 15 * 60_000);
    const parsed = createSchema.safeParse(await readJson(request));
    if (!parsed.success) {
      throw new AppError("Revisa los datos de la lista de espera.", 400, "INVALID_WAITLIST_INPUT", { fields: parsed.error.flatten().fieldErrors });
    }
    const entry = await createWaitlistEntry({
      ...parsed.data,
      email: parsed.data.email || null,
      notes: parsed.data.notes || null,
      services: parsed.data.services.map((item) => ({ serviceId: item.serviceId, technicianId: item.technicianId || null })),
    });
    return jsonResponse({ entry, managementToken: parsed.data.managementToken }, { status: 201 });
  });
}

export async function DELETE(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    const parsed = deleteSchema.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("La clave de la lista no es válida.", 400, "INVALID_WAITLIST_TOKEN");
    await cancelWaitlistEntry(parsed.data.managementToken);
    return jsonResponse({ ok: true });
  });
}
