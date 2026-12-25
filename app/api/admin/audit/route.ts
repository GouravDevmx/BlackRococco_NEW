import { z } from "zod";
import { requirePermission } from "@/lib/auth";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { apiHandler, jsonResponse } from "@/lib/http";

const querySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(10).max(100).default(50),
});

export async function GET(request: Request) {
  return apiHandler(request, async () => {
    await requirePermission("audit:read");
    const url = new URL(request.url);
    const parsed = querySchema.safeParse({
      page: url.searchParams.get("page") || "1",
      pageSize: url.searchParams.get("pageSize") || "50",
    });
    if (!parsed.success) throw new AppError("Consulta inválida.", 400, "INVALID_AUDIT_QUERY");
    const where = {};
    const [items, total] = await Promise.all([
      db.auditLog.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (parsed.data.page - 1) * parsed.data.pageSize,
        take: parsed.data.pageSize,
        include: { staffUser: { select: { name: true, email: true } } },
      }),
      db.auditLog.count({ where }),
    ]);
    return jsonResponse({
      items,
      pagination: {
        page: parsed.data.page,
        pageSize: parsed.data.pageSize,
        total,
        pages: Math.max(1, Math.ceil(total / parsed.data.pageSize)),
      },
    });
  });
}
