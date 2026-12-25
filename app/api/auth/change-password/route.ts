import bcrypt from "bcryptjs";
import { z } from "zod";
import { createSession, requireStaff } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";
import { assertStrongPassword } from "@/lib/passwords";

const schema = z.object({
  currentPassword: z.string().min(1).max(500),
  newPassword: z.string().min(1).max(500),
});

export async function POST(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    const staff = await requireStaff();
    if (!staff) throw new AppError("Inicia sesión para continuar.", 401, "UNAUTHORIZED");
    const parsed = schema.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("Revisa las contraseñas.", 400, "INVALID_PASSWORD_INPUT");
    assertStrongPassword(parsed.data.newPassword);
    if (parsed.data.currentPassword === parsed.data.newPassword) {
      throw new AppError("La nueva contraseña debe ser diferente.", 400, "PASSWORD_UNCHANGED");
    }

    const user = await db.staffUser.findUnique({ where: { id: staff.id } });
    if (!user || !(await bcrypt.compare(parsed.data.currentPassword, user.passwordHash))) {
      throw new AppError("La contraseña actual no es correcta.", 401, "INVALID_CURRENT_PASSWORD");
    }
    const passwordHash = await bcrypt.hash(parsed.data.newPassword, 12);
    await db.$transaction(async (tx) => {
      await tx.staffUser.update({
        where: { id: staff.id },
        data: {
          passwordHash,
          mustChangePassword: false,
          passwordChangedAt: new Date(),
          failedLoginCount: 0,
          lockedUntil: null,
        },
      });
      await writeAudit(tx, {
        staffUserId: staff.id,
        action: "staff.password_change",
        entityType: "StaffUser",
        entityId: staff.id,
      });
    });
    // The password change ends older sessions; give this device a fresh one.
    await createSession({ id: staff.id, email: staff.email, role: staff.role });
    return jsonResponse({ ok: true });
  });
}
