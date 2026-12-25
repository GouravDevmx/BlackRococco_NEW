import { cookies } from "next/headers";
import { SignJWT, jwtVerify } from "jose";
import type { Role } from "@prisma/client";
import { db } from "./db";
import { AppError } from "./errors";
import { hasPermission, type Permission } from "./permissions";

const COOKIE = "salon_session";
const SESSION_HOURS = 12;

function secret() {
  const value = process.env.SESSION_SECRET;
  if (!value || value.length < 32) {
    throw new Error("SESSION_SECRET must be at least 32 characters");
  }
  return new TextEncoder().encode(value);
}

export type SessionPayload = {
  id: string;
  email: string;
  role: Role;
  /** Milliseconds since epoch when the token was signed. */
  issuedAt?: number;
};

/** Signing time in milliseconds: our own `iat_ms` claim, or the standard `iat` for older tokens. */
export function tokenIssuedAtMs(payload: { iat?: number; iat_ms?: unknown }) {
  if (typeof payload.iat_ms === "number") return payload.iat_ms;
  return typeof payload.iat === "number" ? payload.iat * 1000 : undefined;
}

/** A token signed before the account's last logout or password change is dead. */
export function sessionRevoked(issuedAtMs: number | undefined, ...cutoffs: (Date | null | undefined)[]) {
  if (!issuedAtMs) return true;
  return cutoffs.some((cutoff) => cutoff && cutoff.getTime() >= issuedAtMs);
}

export async function createSession(user: SessionPayload) {
  const token = await new SignJWT({ email: user.email, role: user.role, iat_ms: Date.now() })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(user.id)
    .setIssuedAt()
    .setExpirationTime(`${SESSION_HOURS}h`)
    .sign(secret());
  (await cookies()).set(COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * SESSION_HOURS,
  });
}

export async function clearSession() {
  const session = await getSession();
  if (session) {
    await db.staffUser.updateMany({ where: { id: session.id }, data: { sessionsRevokedAt: new Date() } });
  }
  (await cookies()).delete(COOKIE);
}

export async function getSession(): Promise<SessionPayload | null> {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secret());
    if (!payload.sub || typeof payload.email !== "string" || typeof payload.role !== "string") return null;
    return { id: payload.sub, email: payload.email, role: payload.role as Role, issuedAt: tokenIssuedAtMs(payload) };
  } catch {
    return null;
  }
}

export async function requireStaff() {
  const session = await getSession();
  if (!session) return null;
  const user = await db.staffUser.findFirst({
    where: { id: session.id, active: true },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      technicianId: true,
      mustChangePassword: true,
      passwordChangedAt: true,
      sessionsRevokedAt: true,
    },
  });
  if (!user || sessionRevoked(session.issuedAt, user.passwordChangedAt, user.sessionsRevokedAt)) return null;
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    technicianId: user.technicianId,
    mustChangePassword: user.mustChangePassword,
  };
}

export async function requirePermission(permission: Permission) {
  const user = await requireStaff();
  if (!user) throw new AppError("Inicia sesión para continuar.", 401, "UNAUTHORIZED");
  if (user.mustChangePassword) {
    throw new AppError(
      "Cambia la contraseña temporal antes de continuar.",
      403,
      "PASSWORD_CHANGE_REQUIRED",
    );
  }
  if (!hasPermission(user.role, permission)) {
    throw new AppError("No tienes permiso para realizar esta acción.", 403, "FORBIDDEN");
  }
  return user;
}

export async function createAppointmentAccessToken(
  appointmentId: string,
  expiresInSeconds = 30 * 60,
): Promise<string> {
  const safeExpiresInSeconds = Math.min(Math.max(Math.floor(expiresInSeconds), 5 * 60), 24 * 60 * 60);
  return new SignJWT({ scope: "appointment:manage" })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(appointmentId)
    .setIssuedAt()
    .setExpirationTime(Math.floor(Date.now() / 1000) + safeExpiresInSeconds)
    .sign(secret());
}

export async function verifyAppointmentAccessToken(token: string): Promise<string | null> {
  try {
    const { payload } = await jwtVerify(token, secret());
    if (payload.scope !== "appointment:manage" || !payload.sub) return null;
    return payload.sub;
  } catch {
    return null;
  }
}


export async function createWaitlistAccessToken(
  waitlistEntryId: string,
  expiresInSeconds = 30 * 60,
): Promise<string> {
  const safeExpiresInSeconds = Math.min(Math.max(Math.floor(expiresInSeconds), 5 * 60), 24 * 60 * 60);
  return new SignJWT({ scope: "waitlist:booking" })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(waitlistEntryId)
    .setIssuedAt()
    .setExpirationTime(Math.floor(Date.now() / 1000) + safeExpiresInSeconds)
    .sign(secret());
}

export async function verifyWaitlistAccessToken(token: string): Promise<string | null> {
  try {
    const { payload } = await jwtVerify(token, secret());
    if (payload.scope !== "waitlist:booking" || !payload.sub) return null;
    return payload.sub;
  } catch {
    return null;
  }
}
