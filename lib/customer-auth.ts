import { randomInt } from "node:crypto";
import type { CustomerAuthChannel } from "@prisma/client";
import { cookies } from "next/headers";
import { SignJWT, jwtVerify } from "jose";
import { sessionRevoked, tokenIssuedAtMs } from "./auth";
import { db } from "./db";
import { AppError } from "./errors";
import { enqueueCustomNotification, processNotificationOutbox } from "./notifications/service";
import { maskedPhone, normalizePhone } from "./phone";
import { hashToken, randomToken, safeEqualHex } from "./security";
import { getSalonSettings } from "./settings";
import { withSerializableRetry } from "./transaction";
import { issueWelcomeCoupon } from "./coupons/service";

const COOKIE = "salon_customer_session";
const SESSION_DAYS = 30;

function secret() {
  const value = process.env.SESSION_SECRET;
  if (!value || value.length < 32) throw new Error("SESSION_SECRET must be at least 32 characters");
  return new TextEncoder().encode(value);
}

function codeHash(challengeId: string, code: string) {
  return hashToken(`${challengeId}:${code}:${process.env.SESSION_SECRET || ""}`);
}

export async function createCustomerSession(customerId: string) {
  const token = await new SignJWT({ scope: "customer:portal", iat_ms: Date.now() })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(customerId)
    .setIssuedAt()
    .setExpirationTime(`${SESSION_DAYS}d`)
    .sign(secret());
  (await cookies()).set(COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_DAYS * 24 * 60 * 60,
  });
}

export async function clearCustomerSession() {
  const id = await getCustomerSessionId();
  if (id) await db.customer.updateMany({ where: { id }, data: { sessionsRevokedAt: new Date() } });
  (await cookies()).delete(COOKIE);
}

export async function getCustomerSessionId(): Promise<string | null> {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secret());
    if (payload.scope !== "customer:portal" || !payload.sub) return null;
    const customer = await db.customer.findUnique({ where: { id: payload.sub }, select: { sessionsRevokedAt: true } });
    if (!customer || sessionRevoked(tokenIssuedAtMs(payload), customer.sessionsRevokedAt)) return null;
    return payload.sub;
  } catch {
    return null;
  }
}

export async function requireCustomerSession() {
  const id = await getCustomerSessionId();
  if (!id) throw new AppError("Inicia sesión para continuar.", 401, "CUSTOMER_UNAUTHORIZED");
  const customer = await db.customer.findUnique({ where: { id } });
  if (!customer) throw new AppError("La cuenta ya no existe.", 401, "CUSTOMER_UNAUTHORIZED");
  return customer;
}

type SignupData = { name: string; phoneDisplay: string; birthMonth: number | null; birthDay: number | null };

/**
 * Client codes go by WhatsApp (CUSTOMER_AUTH_CHANNEL=whatsapp). The console
 * channel only prints the code in server logs and is limited to development.
 */
function authChannel(): CustomerAuthChannel {
  const configured = (process.env.CUSTOMER_AUTH_CHANNEL || process.env.NOTIFICATION_PROVIDER || "console").toLowerCase();
  if (configured === "whatsapp") {
    // Say so before promising a code that cannot be sent (no token, number or login template yet).
    if (!whatsappLoginReady()) throw unavailable();
    return "WHATSAPP";
  }
  if (process.env.NODE_ENV !== "production" || process.env.ALLOW_CONSOLE_CUSTOMER_AUTH === "true") return "CONSOLE";
  throw unavailable();
}

function unavailable() {
  return new AppError(
    "El acceso de clientes por WhatsApp aún no está configurado. Puedes reservar sin cuenta o escribirnos y te ayudamos.",
    503,
    "CUSTOMER_AUTH_CHANNEL_UNAVAILABLE",
  );
}

/** WhatsApp Cloud API credentials and the approved login-code template are all set. */
export function whatsappLoginReady() {
  return Boolean(
    process.env.WHATSAPP_ACCESS_TOKEN?.trim()
      && process.env.WHATSAPP_PHONE_NUMBER_ID?.trim()
      && process.env.WHATSAPP_GRAPH_VERSION?.trim()
      && process.env.WHATSAPP_TEMPLATE_CUSTOMER_LOGIN_CODE?.trim(),
  );
}

async function sendCode(input: {
  customerId: string | null;
  phoneE164: string;
  signupData?: SignupData;
}) {
  const settings = await getSalonSettings();
  const channel = authChannel();
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const challengeId = randomToken(18);
  const expiresAt = new Date(Date.now() + settings.customerLoginCodeMinutes * 60_000);
  await db.customerAuthChallenge.create({
    data: {
      id: challengeId,
      customerId: input.customerId,
      phoneE164: input.phoneE164,
      signupData: input.signupData ?? undefined,
      codeHash: codeHash(challengeId, code),
      channel,
      destination: input.phoneE164,
      expiresAt,
    },
  });
  await enqueueCustomNotification({
    type: "CUSTOMER_LOGIN_CODE",
    channel: channel === "WHATSAPP" ? "WHATSAPP" : "CONSOLE",
    recipient: input.phoneE164,
    subject: `${settings.name}: código de acceso`,
    message: `${code} es tu código de ${settings.name}. Vence en ${settings.customerLoginCodeMinutes} minutos.`,
    dedupeKey: `customer-login:${challengeId}`,
    payload: { parameters: [code], buttonParameter: code },
  });
  await processNotificationOutbox(1).catch(() => undefined);
  return {
    requestId: challengeId,
    accepted: true,
    destination: maskedPhone(input.phoneE164),
    ...(process.env.NODE_ENV !== "production" && process.env.EXPOSE_DEV_AUTH_CODE === "true"
      ? { debugCode: code }
      : {}),
  };
}

/**
 * Login by WhatsApp number (or the email on file). Unknown numbers get the same
 * response as known ones so the form cannot be used to discover clients.
 */
export async function requestCustomerLogin(identifierInput: string) {
  const identifier = identifierInput.trim().toLowerCase();
  let customer = null;
  if (identifier.includes("@")) {
    customer = await db.customer.findFirst({ where: { email: { equals: identifier, mode: "insensitive" } } });
  } else {
    try {
      customer = await db.customer.findUnique({ where: { phoneE164: normalizePhone(identifierInput).e164 } });
    } catch {
      customer = null;
    }
  }
  const phoneE164 = customer?.phoneE164 || null;
  if (!customer || !phoneE164) return { requestId: randomToken(18), accepted: true, destination: null };
  return sendCode({ customerId: customer.id, phoneE164 });
}

/**
 * Sign-up: nothing is stored on the client until the WhatsApp code is verified,
 * so nobody can register someone else's number. A number that already booked as
 * a guest keeps its history and is upgraded to a full account.
 */
export async function requestCustomerSignup(input: {
  name: string;
  phone: string;
  birthMonth?: number | null;
  birthDay?: number | null;
}) {
  const phone = normalizePhone(input.phone);
  const existing = await db.customer.findUnique({ where: { phoneE164: phone.e164 }, select: { id: true } });
  return sendCode({
    customerId: existing?.id ?? null,
    phoneE164: phone.e164,
    signupData: {
      name: input.name.trim(),
      phoneDisplay: phone.display,
      birthMonth: input.birthMonth ?? null,
      birthDay: input.birthDay ?? null,
    },
  });
}

function readSignupData(value: unknown): SignupData | null {
  if (!value || typeof value !== "object") return null;
  const data = value as Record<string, unknown>;
  if (typeof data.name !== "string" || typeof data.phoneDisplay !== "string") return null;
  const month = typeof data.birthMonth === "number" ? data.birthMonth : null;
  const day = typeof data.birthDay === "number" ? data.birthDay : null;
  return { name: data.name, phoneDisplay: data.phoneDisplay, birthMonth: month && day ? month : null, birthDay: month && day ? day : null };
}

export async function verifyCustomerLogin(requestId: string, code: string) {
  const now = new Date();
  const result = await withSerializableRetry(async (tx) => {
    const challenge = await tx.customerAuthChallenge.findUnique({ where: { id: requestId } });
    if (!challenge || challenge.usedAt || challenge.expiresAt <= now || challenge.attempts >= 6) {
      throw new AppError("El código no es válido o venció.", 401, "INVALID_CUSTOMER_LOGIN_CODE");
    }
    const expected = codeHash(challenge.id, code.trim());
    if (!safeEqualHex(challenge.codeHash, expected)) {
      // Record the failed attempt and COMMIT it. Throwing here would roll the
      // increment back, letting an attacker guess forever.
      await tx.customerAuthChallenge.updateMany({
        where: { id: challenge.id, usedAt: null, expiresAt: { gt: now }, attempts: { lt: 6 } },
        data: { attempts: { increment: 1 } },
      });
      return null;
    }
    const consumed = await tx.customerAuthChallenge.updateMany({
      where: { id: challenge.id, usedAt: null, expiresAt: { gt: now }, attempts: { lt: 6 } },
      data: { usedAt: now },
    });
    if (!consumed.count) {
      throw new AppError("El código no es válido o venció.", 401, "INVALID_CUSTOMER_LOGIN_CODE");
    }

    const signup = readSignupData(challenge.signupData);
    const phoneE164 = challenge.phoneE164;
    let customer = challenge.customerId
      ? await tx.customer.findUnique({ where: { id: challenge.customerId } })
      : phoneE164
        ? await tx.customer.findUnique({ where: { phoneE164 } })
        : null;
    const firstRegistration = !customer?.registeredAt;

    if (!customer) {
      if (!signup || !phoneE164) {
        throw new AppError("El código no es válido o venció.", 401, "INVALID_CUSTOMER_LOGIN_CODE");
      }
      customer = await tx.customer.create({
        data: {
          name: signup.name,
          phone: signup.phoneDisplay,
          phoneDisplay: signup.phoneDisplay,
          phoneE164,
          birthMonth: signup.birthMonth,
          birthDay: signup.birthDay,
          registeredAt: now,
          phoneVerifiedAt: now,
        },
      });
    } else {
      customer = await tx.customer.update({
        where: { id: customer.id },
        data: {
          registeredAt: customer.registeredAt ?? now,
          phoneVerifiedAt: now,
          ...(signup ? { name: signup.name } : {}),
          // A birthday is set once; later changes go through the salon.
          ...(signup?.birthMonth && customer.birthMonth === null
            ? { birthMonth: signup.birthMonth, birthDay: signup.birthDay }
            : {}),
        },
      });
    }

    const welcome = firstRegistration ? await issueWelcomeCoupon(tx, customer.id, now) : null;
    return { customerId: customer.id, newAccount: firstRegistration, welcomeCouponId: welcome?.id ?? null };
  });
  if (!result) throw new AppError("El código no es válido o venció.", 401, "INVALID_CUSTOMER_LOGIN_CODE");
  await createCustomerSession(result.customerId);
  return result;
}

export async function cleanupCustomerAuthChallenges(now = new Date()) {
  const usedBefore = new Date(now.getTime() - 24 * 60 * 60_000);
  const result = await db.customerAuthChallenge.deleteMany({
    where: {
      OR: [
        { expiresAt: { lte: now } },
        { usedAt: { not: null, lte: usedBefore } },
      ],
    },
  });
  return { deleted: result.count };
}
