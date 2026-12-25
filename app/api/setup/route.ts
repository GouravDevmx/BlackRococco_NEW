import bcrypt from "bcryptjs";
import { z } from "zod";
import { createSession } from "@/lib/auth";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";
import { assertStrongPassword } from "@/lib/passwords";
import { enforceRateLimit } from "@/lib/rate-limit";
import { safeEqualText } from "@/lib/security";
import { withSerializableRetry } from "@/lib/transaction";

const schema = z.object({
  name: z.string().trim().min(2).max(100),
  email: z.string().trim().email().max(200),
  password: z.string().min(1).max(500),
  bootstrapToken: z.string().min(1).max(500),
});

export async function GET(request: Request) {
  return apiHandler(request, async () => {
    const configured = (await db.staffUser.count()) > 0;
    return jsonResponse({ configured, bootstrapRequired: true });
  });
}

export async function POST(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    await enforceRateLimit(request, "initial-setup", 5, 60 * 60_000);
    const parsed = schema.safeParse(await readJson(request));
    if (!parsed.success) {
      throw new AppError("Revisa los datos de configuración.", 400, "INVALID_SETUP_INPUT");
    }

    const expected = process.env.ADMIN_BOOTSTRAP_TOKEN;
    if (!expected || expected.length < 32) {
      throw new AppError(
        "Configura ADMIN_BOOTSTRAP_TOKEN con al menos 32 caracteres antes de crear la cuenta inicial.",
        503,
        "BOOTSTRAP_TOKEN_NOT_CONFIGURED",
      );
    }
    if (!safeEqualText(parsed.data.bootstrapToken, expected)) {
      throw new AppError("El token de configuración no es válido.", 401, "INVALID_BOOTSTRAP_TOKEN");
    }

    assertStrongPassword(parsed.data.password);
    const passwordHash = await bcrypt.hash(parsed.data.password, 12);
    const email = parsed.data.email.toLowerCase();

    const owner = await withSerializableRetry(async (tx) => {
      // Serialize the one-time bootstrap across all application instances.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"blackrococcov1-initial-setup"}))`;
      if ((await tx.staffUser.count()) > 0) {
        throw new AppError("La configuración inicial ya fue completada.", 409, "SETUP_ALREADY_COMPLETE");
      }
      const created = await tx.staffUser.create({
        data: {
          name: parsed.data.name,
          email,
          passwordHash,
          role: "OWNER",
          mustChangePassword: false,
          passwordChangedAt: new Date(),
        },
      });
      await tx.auditLog.create({
        data: {
          staffUserId: created.id,
          action: "setup.owner_created",
          entityType: "StaffUser",
          entityId: created.id,
        },
      });
      return created;
    });

    await createSession({ id: owner.id, email: owner.email, role: owner.role });
    return jsonResponse({ ok: true }, { status: 201 });
  });
}
