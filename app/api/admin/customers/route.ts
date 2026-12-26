import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { requirePermission } from "@/lib/auth";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { apiHandler, jsonResponse } from "@/lib/http";

const querySchema = z.object({
  search: z.string().trim().max(100).default(""),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(10).max(100).default(30),
  id: z.string().trim().max(100).optional(),
});

export async function GET(request: Request) {
  return apiHandler(request, async () => {
    await requirePermission("customers:read");
    const url = new URL(request.url);
    const parsed = querySchema.safeParse({
      search: url.searchParams.get("search") || "",
      page: url.searchParams.get("page") || "1",
      pageSize: url.searchParams.get("pageSize") || "30",
      id: url.searchParams.get("id") || undefined,
    });
    if (!parsed.success) throw new AppError("Consulta de clientes inválida.", 400, "INVALID_CUSTOMER_QUERY");

    if (parsed.data.id) {
      const customer = await db.customer.findUnique({
        where: { id: parsed.data.id },
        include: {
          appointments: {
            orderBy: { startAt: "desc" },
            take: 50,
            select: {
              id: true,
              reference: true,
              startAt: true,
              status: true,
              bookedServiceName: true,
              bookedPriceCents: true,
              technician: { select: { name: true } },
            },
          },
        },
      });
      if (!customer) throw new AppError("Cliente no encontrado.", 404, "CUSTOMER_NOT_FOUND");
      return jsonResponse({ customer });
    }

    const search = parsed.data.search;
    const digits = search.replace(/\D/g, "");
    const where: Prisma.CustomerWhereInput = search
      ? {
          OR: [
            { name: { contains: search, mode: "insensitive" } },
            { email: { contains: search, mode: "insensitive" } },
            { phone: { contains: search } },
            ...(digits ? [{ phoneE164: { contains: digits } } as Prisma.CustomerWhereInput] : []),
          ],
        }
      : {};
    const skip = (parsed.data.page - 1) * parsed.data.pageSize;
    const [customers, total] = await Promise.all([
      db.customer.findMany({
        where,
        orderBy: { updatedAt: "desc" },
        skip,
        take: parsed.data.pageSize,
        include: {
          _count: { select: { appointments: true } },
          appointments: {
            orderBy: { startAt: "desc" },
            take: 1,
            select: { startAt: true, status: true, bookedServiceName: true },
          },
        },
      }),
      db.customer.count({ where }),
    ]);
    return jsonResponse({
      customers: customers.map((customer) => ({
        id: customer.id,
        name: customer.name,
        phone: customer.phoneDisplay || customer.phone,
        phoneE164: customer.phoneE164,
        email: customer.email,
        appointmentCount: customer._count.appointments,
        lastAppointment: customer.appointments[0]
          ? {
              ...customer.appointments[0],
              startAt: customer.appointments[0].startAt.toISOString(),
            }
          : null,
      })),
      pagination: {
        page: parsed.data.page,
        pageSize: parsed.data.pageSize,
        total,
        pages: Math.max(1, Math.ceil(total / parsed.data.pageSize)),
      },
    });
  });
}
