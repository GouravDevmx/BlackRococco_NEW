import { z } from "zod";
import type { Prisma, WaitlistStatus } from "@prisma/client";
import { requirePermission } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";
import { updateWaitlistStatus } from "@/lib/waitlist/service";
import { withSerializableRetry } from "@/lib/transaction";

const querySchema = z.object({
  status: z.enum(["ACTIVE", "CONTACTED", "BOOKED", "EXPIRED", "CANCELLED", "ALL"]).default("ACTIVE"),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(10).max(100).default(30),
});
const patchSchema = z.object({
  id: z.string().trim().min(1).max(100),
  status: z.enum(["ACTIVE", "CONTACTED", "BOOKED", "EXPIRED", "CANCELLED"]),
});

export async function GET(request: Request) {
  return apiHandler(request, async () => {
    await requirePermission("waitlist:write");
    const url = new URL(request.url);
    const parsed = querySchema.safeParse({
      status: url.searchParams.get("status") || "ACTIVE",
      page: url.searchParams.get("page") || "1",
      pageSize: url.searchParams.get("pageSize") || "30",
    });
    if (!parsed.success) throw new AppError("Consulta de lista de espera inválida.", 400, "INVALID_WAITLIST_QUERY");
    const where: Prisma.WaitlistEntryWhereInput = parsed.data.status === "ALL" ? {} : { status: parsed.data.status as WaitlistStatus };
    const skip = (parsed.data.page - 1) * parsed.data.pageSize;
    const [entries, total] = await Promise.all([
      db.waitlistEntry.findMany({
        where,
        orderBy: [{ status: "asc" }, { createdAt: "asc" }],
        skip,
        take: parsed.data.pageSize,
        include: {
          customer: true,
          services: { orderBy: { position: "asc" }, include: { service: true, technician: true } },
        },
      }),
      db.waitlistEntry.count({ where }),
    ]);
    return jsonResponse({
      entries: entries.map((entry) => ({
        id: entry.id,
        status: entry.status,
        layout: entry.layout,
        dateFrom: entry.dateFrom,
        dateTo: entry.dateTo,
        preferredStartMinutes: entry.preferredStartMinutes,
        preferredEndMinutes: entry.preferredEndMinutes,
        notes: entry.notes,
        lastContactedAt: entry.lastContactedAt?.toISOString() ?? null,
        expiresAt: entry.expiresAt?.toISOString() ?? null,
        createdAt: entry.createdAt.toISOString(),
        customer: { id: entry.customer.id, name: entry.customer.name, phone: entry.customer.phoneDisplay || entry.customer.phone, email: entry.customer.email },
        services: entry.services.map((item) => ({ serviceId: item.serviceId, serviceName: item.service.name, technicianId: item.technicianId, technicianName: item.technician?.name ?? null })),
      })),
      pagination: { page: parsed.data.page, pageSize: parsed.data.pageSize, total, pages: Math.max(1, Math.ceil(total / parsed.data.pageSize)) },
    });
  });
}

export async function PATCH(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    const user = await requirePermission("waitlist:write");
    const parsed = patchSchema.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("Estado de lista de espera inválido.", 400, "INVALID_WAITLIST_STATUS");
    const entry = await withSerializableRetry(async (tx) => {
      const updated = await updateWaitlistStatus(parsed.data.id, parsed.data.status, tx);
      await writeAudit(tx, { staffUserId: user.id, action: "waitlist.status", entityType: "WaitlistEntry", entityId: updated.id, details: { status: updated.status } });
      return updated;
    });
    return jsonResponse({ entry });
  });
}
