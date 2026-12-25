import bcrypt from "bcryptjs";
import { z } from "zod";
import { createSession } from "@/lib/auth";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";
import { enforceRateLimit, enforceTargetRateLimit } from "@/lib/rate-limit";

const schema = z.object({
  email: z.string().trim().email().max(200),
  password: z.string().min(1).max(500),
});
const dummyHashPromise = bcrypt.hash("not-a-real-user-password", 12);
const LOCK_AFTER = 5;
const LOCK_MINUTES = 15;

export async function POST(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    const parsed = schema.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("Revisa el correo y la contraseña.", 400, "INVALID_LOGIN_INPUT");
    const email = parsed.data.email.toLowerCase();
    await enforceRateLimit(request, "staff-login", 12, 15 * 60_000, email);
    await enforceTargetRateLimit("staff-login", email, 20, 15 * 60_000);

    const user = await db.staffUser.findUnique({ where: { email } });
    const now = new Date();
    const passwordMatches = await bcrypt.compare(
      parsed.data.password,
      user?.passwordHash ?? (await dummyHashPromise),
    );

    if (!user || !user.active || !passwordMatches) {
      if (user?.active) {
        // Atomic increment, so parallel wrong guesses cannot all read the same count and dodge the lock.
        const counted = await db.staffUser.update({
          where: { id: user.id },
          data: { failedLoginCount: { increment: 1 } },
          select: { failedLoginCount: true },
        });
        if (counted.failedLoginCount >= LOCK_AFTER) {
          await db.staffUser.update({
            where: { id: user.id },
            data: { failedLoginCount: 0, lockedUntil: new Date(now.getTime() + LOCK_MINUTES * 60_000) },
          });
        }
      }
      throw new AppError("Correo o contraseña incorrectos.", 401, "INVALID_CREDENTIALS");
    }

    if (user.lockedUntil && user.lockedUntil > now) {
      throw new AppError(
        "La cuenta está bloqueada temporalmente por varios intentos fallidos.",
        429,
        "ACCOUNT_LOCKED",
        { retryAfterSeconds: Math.ceil((user.lockedUntil.getTime() - now.getTime()) / 1000) },
      );
    }

    await db.staffUser.update({
      where: { id: user.id },
      data: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: now },
    });
    await createSession({ id: user.id, email: user.email, role: user.role });
    return jsonResponse({ ok: true, mustChangePassword: user.mustChangePassword });
  });
}
