import { db } from "./db";
import { utcTimestamp } from "./sql-time";
import { AppError } from "./errors";
import { clientAddress } from "./http";
import { hashToken } from "./security";

function rateLimitSalt(): string {
  const configured = process.env.RATE_LIMIT_SALT?.trim();
  if (configured) {
    if (process.env.NODE_ENV === "production" && configured.length < 32) {
      throw new AppError(
        "La protección contra abuso no está configurada correctamente.",
        500,
        "RATE_LIMIT_CONFIGURATION_ERROR",
      );
    }
    return configured;
  }

  if (process.env.NODE_ENV !== "production") {
    return process.env.SESSION_SECRET?.trim() || "local-development-salt";
  }

  throw new AppError(
    "La protección contra abuso no está configurada correctamente.",
    500,
    "RATE_LIMIT_CONFIGURATION_ERROR",
  );
}

export async function enforceRateLimit(
  request: Request,
  scope: string,
  limit: number,
  windowMs: number,
  subject?: string,
): Promise<void> {
  const identity = `${clientAddress(request)}|${request.headers.get("user-agent") || "unknown"}|${subject || ""}`;
  await hit(scope, identity, limit, windowMs);
}

/**
 * Limit keyed only by the thing being targeted (a phone number, an email, a code
 * request). Changing IP address or browser does not reset it, so it stops
 * someone spamming WhatsApp codes to one number or guessing one account.
 */
export async function enforceTargetRateLimit(scope: string, target: string, limit: number, windowMs: number): Promise<void> {
  await hit(`${scope}:target`, target.trim().toLowerCase(), limit, windowMs);
}

async function hit(scope: string, identity: string, limit: number, windowMs: number): Promise<void> {
  const salt = rateLimitSalt();
  const key = hashToken(`${salt}|${scope}|${identity}`);
  const now = new Date();
  const cutoff = new Date(now.getTime() - windowMs);

  const rows = await db.$queryRaw<Array<{ count: number; windowStart: Date }>>`
    INSERT INTO "RateLimitBucket" ("key", "count", "windowStart", "updatedAt")
    VALUES (${key}, 1, ${utcTimestamp(now)}, ${utcTimestamp(now)})
    ON CONFLICT ("key") DO UPDATE SET
      "count" = CASE
        WHEN "RateLimitBucket"."windowStart" < ${utcTimestamp(cutoff)} THEN 1
        ELSE "RateLimitBucket"."count" + 1
      END,
      "windowStart" = CASE
        WHEN "RateLimitBucket"."windowStart" < ${utcTimestamp(cutoff)} THEN ${utcTimestamp(now)}
        ELSE "RateLimitBucket"."windowStart"
      END,
      "updatedAt" = ${utcTimestamp(now)}
    RETURNING "count", "windowStart"
  `;

  const bucket = rows[0];
  if (bucket && bucket.count > limit) {
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((bucket.windowStart.getTime() + windowMs - now.getTime()) / 1000),
    );
    throw new AppError(
      "Demasiados intentos. Espera un momento y vuelve a intentar.",
      429,
      "RATE_LIMITED",
      { retryAfterSeconds },
    );
  }
}

export async function pruneRateLimits(before = new Date(Date.now() - 24 * 60 * 60 * 1000)) {
  return db.rateLimitBucket.deleteMany({ where: { updatedAt: { lt: before } } });
}
