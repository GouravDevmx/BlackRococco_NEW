import { z } from "zod";
import { requirePermission } from "@/lib/auth";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";
import { getSalonSettings } from "@/lib/settings";
import { localToday } from "@/lib/timezone";

const STATUS_LABELS = { WAITING: "Esperando", NOTIFIED: "Avisada", BOOKED: "Ya reservó", CLOSED: "Cerrada" } as const;

/** NAIL-503: who is waiting for a time, from today on. */
export async function GET(request: Request) {
  return apiHandler(request, async () => {
    await requirePermission("messages:send");
    const settings = await getSalonSettings();
    const today = localToday(settings.timezone);
    const entries = await db.waitlistEntry.findMany({
      where: { date: { gte: today }, status: { in: ["WAITING", "NOTIFIED", "BOOKED"] } },
      orderBy: [{ date: "asc" }, { createdAt: "asc" }],
      take: 100,
      include: { technician: { select: { name: true } } },
    });
    const services = await db.service.findMany({ where: { id: { in: [...new Set(entries.flatMap((entry) => entry.serviceIds))] } }, select: { id: true, name: true } });
    return jsonResponse({
      entries: entries.map((entry) => ({
        id: entry.id,
        name: entry.name,
        phone: entry.phone,
        phoneDigits: entry.phoneE164.replace(/\D/g, ""),
        date: entry.date,
        services: entry.serviceIds.map((id) => services.find((service) => service.id === id)?.name ?? "").filter(Boolean).join(" + "),
        technician: entry.technician?.name ?? null,
        status: entry.status,
        statusLabel: STATUS_LABELS[entry.status],
        createdAt: entry.createdAt.toISOString(),
      })),
    });
  });
}

const deleteSchema = z.object({ id: z.string().min(1).max(100) });

/** Takes a request off the list (she found another time, or asked to stop). */
export async function DELETE(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    await requirePermission("messages:send");
    const parsed = deleteSchema.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("Datos inválidos.", 400, "INVALID_INPUT");
    await db.waitlistEntry.updateMany({ where: { id: parsed.data.id }, data: { status: "CLOSED" } });
    return jsonResponse({ ok: true });
  });
}
