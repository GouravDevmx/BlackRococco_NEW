import bcrypt from "bcryptjs";
import type { Prisma, Role } from "@prisma/client";
import { z } from "zod";
import { requirePermission } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";
import { assertStrongPassword } from "@/lib/passwords";
import { lockStaffAdministration, withSerializableRetry } from "@/lib/transaction";

const roles = ["OWNER", "MANAGER", "RECEPTIONIST", "TECHNICIAN"] as const;
const createSchema = z.object({
  name: z.string().trim().min(2).max(100),
  email: z.string().trim().email().max(200),
  role: z.enum(roles),
  technicianId: z.union([z.string().min(1), z.literal(""), z.null()]).optional(),
  temporaryPassword: z.string().min(1).max(500),
});
const updateSchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(2).max(100).optional(),
  email: z.string().trim().email().max(200).optional(),
  role: z.enum(roles).optional(),
  technicianId: z.union([z.string().min(1), z.literal(""), z.null()]).optional(),
  active: z.boolean().optional(),
  temporaryPassword: z.string().min(1).max(500).optional(),
});

async function assertTechnicianLink(
  tx: Prisma.TransactionClient,
  role: Role,
  technicianId?: string | null,
) {
  if (role === "TECHNICIAN" && !technicianId) {
    throw new AppError("Vincula la cuenta con una especialista.", 400, "TECHNICIAN_LINK_REQUIRED");
  }
  if (technicianId && !await tx.technician.findUnique({ where: { id: technicianId }, select: { id: true } })) {
    throw new AppError("La especialista seleccionada no existe.", 400, "INVALID_TECHNICIAN_LINK");
  }
}

export async function GET(request: Request) {
  return apiHandler(request, async () => {
    await requirePermission("staff:write");
    const staff = await db.staffUser.findMany({
      orderBy: [{ active: "desc" }, { name: "asc" }],
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        active: true,
        technicianId: true,
        mustChangePassword: true,
        lastLoginAt: true,
        lockedUntil: true,
        technician: { select: { name: true } },
        createdAt: true,
      },
    });
    return jsonResponse({ staff });
  });
}

export async function POST(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    const actor = await requirePermission("staff:write");
    const parsed = createSchema.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("Revisa los datos de la cuenta.", 400, "INVALID_STAFF_INPUT");
    assertStrongPassword(parsed.data.temporaryPassword);
    const technicianId = parsed.data.role === "TECHNICIAN" ? parsed.data.technicianId || null : null;
    const passwordHash = await bcrypt.hash(parsed.data.temporaryPassword, 12);

    const staff = await withSerializableRetry(async (tx) => {
      await lockStaffAdministration(tx);
      await assertTechnicianLink(tx, parsed.data.role, technicianId);
      const created = await tx.staffUser.create({
        data: {
          name: parsed.data.name,
          email: parsed.data.email.toLowerCase(),
          role: parsed.data.role,
          technicianId,
          passwordHash,
          mustChangePassword: true,
          passwordChangedAt: null,
        },
        select: { id: true, name: true, email: true, role: true, active: true, technicianId: true, mustChangePassword: true },
      });
      await writeAudit(tx, {
        staffUserId: actor.id,
        action: "staff.create",
        entityType: "StaffUser",
        entityId: created.id,
        details: { email: created.email, role: created.role },
      });
      return created;
    });
    return jsonResponse({ staff }, { status: 201 });
  });
}

export async function PATCH(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    const actor = await requirePermission("staff:write");
    const parsed = updateSchema.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("Revisa los datos de la cuenta.", 400, "INVALID_STAFF_INPUT");

    let passwordHash: string | undefined;
    if (parsed.data.temporaryPassword) {
      assertStrongPassword(parsed.data.temporaryPassword);
      passwordHash = await bcrypt.hash(parsed.data.temporaryPassword, 12);
    }

    const staff = await withSerializableRetry(async (tx) => {
      await lockStaffAdministration(tx);
      const current = await tx.staffUser.findUnique({ where: { id: parsed.data.id } });
      if (!current) throw new AppError("Cuenta no encontrada.", 404, "STAFF_NOT_FOUND");
      if (current.id === actor.id && parsed.data.active === false) {
        throw new AppError("No puedes desactivar tu propia cuenta.", 409, "CANNOT_DEACTIVATE_SELF");
      }

      const nextRole = parsed.data.role ?? current.role;
      const requestedTechnicianId =
        parsed.data.technicianId === undefined ? current.technicianId : parsed.data.technicianId || null;
      const nextTechnicianId = nextRole === "TECHNICIAN" ? requestedTechnicianId : null;
      await assertTechnicianLink(tx, nextRole, nextTechnicianId);

      if (current.role === "OWNER" && (nextRole !== "OWNER" || parsed.data.active === false)) {
        const otherOwners = await tx.staffUser.count({
          where: { role: "OWNER", active: true, id: { not: current.id } },
        });
        if (otherOwners === 0) {
          throw new AppError("Debe quedar al menos una cuenta propietaria activa.", 409, "LAST_OWNER_REQUIRED");
        }
      }

      const updated = await tx.staffUser.update({
        where: { id: current.id },
        data: {
          name: parsed.data.name,
          email: parsed.data.email?.toLowerCase(),
          role: parsed.data.role,
          active: parsed.data.active,
          technicianId: nextTechnicianId,
          ...(passwordHash
            ? {
                passwordHash,
                mustChangePassword: true,
                passwordChangedAt: null,
                sessionsRevokedAt: new Date(),
                failedLoginCount: 0,
                lockedUntil: null,
              }
            : {}),
          ...(parsed.data.active === false || (parsed.data.role && parsed.data.role !== current.role) ? { sessionsRevokedAt: new Date() } : {}),
        },
        select: { id: true, name: true, email: true, role: true, active: true, technicianId: true, mustChangePassword: true },
      });
      await writeAudit(tx, {
        staffUserId: actor.id,
        action: "staff.update",
        entityType: "StaffUser",
        entityId: current.id,
        details: { role: updated.role, active: updated.active, passwordReset: Boolean(passwordHash) },
      });
      return updated;
    });
    return jsonResponse({ staff });
  });
}
