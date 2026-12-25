import { appOrigin } from "@/lib/app-url";
import { createHmac } from "node:crypto";
import { AppError } from "../errors";
import { safeEqualHex } from "../security";

export type PaymentProviderName = "manual" | "mock" | "mercadopago";

export type PaymentInitializationInput = {
  provider?: PaymentProviderName;
  appointmentId: string;
  reference: string;
  idempotencyKey: string;
  returnAccessFragment: string;
  serviceName: string;
  customerName: string;
  customerEmail?: string | null;
  amountCents: number;
  currency: string;
  expiresAt: Date;
};

export type PaymentInitializationResult = {
  status: "PAID" | "PENDING";
  externalId: string;
  checkoutUrl?: string | null;
  providerStatus?: string | null;
};

export type ProviderPayment = {
  id: string;
  status: "PAID" | "PENDING" | "FAILED" | "REFUNDED";
  providerStatus: string;
  appointmentId?: string | null;
  reference?: string | null;
  amountCents?: number | null;
};

export function paymentProviderName(): PaymentProviderName {
  const value = (process.env.PAYMENT_PROVIDER || "manual").toLowerCase();
  if (value === "manual" || value === "mock" || value === "mercadopago") return value;
  throw new AppError(`Proveedor de pago no soportado: ${value}`, 500, "INVALID_PAYMENT_PROVIDER");
}

function appUrl() {
  return appOrigin();
}

function mercadoPagoToken() {
  const token = process.env.MERCADOPAGO_ACCESS_TOKEN;
  if (!token) throw new AppError("Falta MERCADOPAGO_ACCESS_TOKEN.", 500, "PAYMENT_CONFIGURATION_ERROR");
  return token;
}

async function mercadoPagoRequest<T>(
  path: string,
  init: RequestInit = {},
  idempotencyKey?: string,
): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${mercadoPagoToken()}`);
  headers.set("Content-Type", "application/json");
  if (idempotencyKey) headers.set("X-Idempotency-Key", idempotencyKey.slice(0, 64));

  let response: Response;
  try {
    response = await fetch(`https://api.mercadopago.com${path}`, {
      ...init,
      headers,
      signal: AbortSignal.timeout(12_000),
      cache: "no-store",
    });
  } catch (error) {
    throw new AppError(
      "No fue posible comunicarse con Mercado Pago.",
      502,
      "PAYMENT_PROVIDER_UNAVAILABLE",
      { cause: error instanceof Error ? error.message : "network_error" },
    );
  }

  const text = await response.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  if (!response.ok) {
    throw new AppError(
      "Mercado Pago rechazó la operación.",
      502,
      "PAYMENT_PROVIDER_ERROR",
      { status: response.status, response: body },
    );
  }
  return body as T;
}

export async function initializeDepositPayment(
  input: PaymentInitializationInput,
): Promise<PaymentInitializationResult> {
  const provider = input.provider ?? paymentProviderName();
  if (input.amountCents <= 0) {
    throw new AppError("No se debe iniciar un pago de importe cero.", 500, "ZERO_AMOUNT_PAYMENT");
  }

  if (provider === "manual") {
    return {
      status: "PENDING",
      externalId: `manual-${input.appointmentId}`,
      providerStatus: "awaiting_manual_confirmation",
    };
  }

  if (provider === "mock") {
    if (process.env.NODE_ENV === "production" && process.env.ALLOW_MOCK_PAYMENTS !== "true") {
      throw new AppError(
        "Los pagos simulados están deshabilitados en producción.",
        500,
        "MOCK_PAYMENTS_DISABLED",
      );
    }
    return {
      status: "PAID",
      externalId: `mock-${input.appointmentId}`,
      providerStatus: "approved",
    };
  }

  const baseUrl = appUrl();
  const manageUrl = `${baseUrl}/appointment/manage#${encodeURIComponent(input.returnAccessFragment)}`;
  const preference = await mercadoPagoRequest<{
    id: string;
    init_point?: string;
    sandbox_init_point?: string;
  }>(
    "/checkout/preferences",
    {
      method: "POST",
      body: JSON.stringify({
        items: [
          {
            id: input.reference,
            title: `Depósito — ${input.serviceName}`,
            description: `Reserva ${input.reference}`,
            quantity: 1,
            currency_id: input.currency,
            unit_price: input.amountCents / 100,
          },
        ],
        payer: {
          name: input.customerName,
          ...(input.customerEmail ? { email: input.customerEmail } : {}),
        },
        external_reference: input.appointmentId,
        metadata: {
          appointment_id: input.appointmentId,
          booking_reference: input.reference,
        },
        notification_url: `${baseUrl}/api/webhooks/mercadopago`,
        back_urls: {
          success: manageUrl,
          pending: manageUrl,
          failure: manageUrl,
        },
        auto_return: "approved",
        expires: true,
        expiration_date_from: new Date().toISOString(),
        expiration_date_to: input.expiresAt.toISOString(),
      }),
    },
    input.idempotencyKey,
  );

  const useSandbox = process.env.MERCADOPAGO_USE_SANDBOX === "true";
  const checkoutUrl = useSandbox
    ? preference.sandbox_init_point || preference.init_point
    : preference.init_point || preference.sandbox_init_point;
  if (!preference.id || !checkoutUrl) {
    throw new AppError("Mercado Pago no devolvió un enlace de pago.", 502, "INVALID_PAYMENT_RESPONSE");
  }
  return {
    status: "PENDING",
    externalId: preference.id,
    checkoutUrl,
    providerStatus: "preference_created",
  };
}

function mapMercadoPagoStatus(status: string): ProviderPayment["status"] {
  if (status === "approved") return "PAID";
  if (status === "refunded" || status === "charged_back") return "REFUNDED";
  if (["rejected", "cancelled"].includes(status)) return "FAILED";
  return "PENDING";
}

export async function fetchMercadoPagoPayment(paymentId: string): Promise<ProviderPayment> {
  const payment = await mercadoPagoRequest<{
    id: number | string;
    status: string;
    external_reference?: string | null;
    transaction_amount?: number;
    metadata?: { appointment_id?: string; booking_reference?: string };
  }>(`/v1/payments/${encodeURIComponent(paymentId)}`);
  return {
    id: String(payment.id),
    status: mapMercadoPagoStatus(payment.status),
    providerStatus: payment.status,
    appointmentId: payment.metadata?.appointment_id || payment.external_reference || null,
    reference: payment.metadata?.booking_reference || null,
    amountCents:
      typeof payment.transaction_amount === "number"
        ? Math.round(payment.transaction_amount * 100)
        : null,
  };
}

export async function refundProviderPayment(input: {
  provider: string;
  providerPaymentId?: string | null;
  appointmentId: string;
  amountCents: number;
}): Promise<{ externalId: string; providerStatus: string }> {
  if (input.provider === "manual") {
    throw new AppError(
      "El reembolso de un pago manual debe confirmarse después de devolver el dinero.",
      409,
      "MANUAL_REFUND_REQUIRED",
    );
  }
  if (input.provider === "mock") {
    return {
      externalId: `refund-mock-${input.appointmentId}`,
      providerStatus: "approved",
    };
  }
  if (input.provider !== "mercadopago" || !input.providerPaymentId) {
    throw new AppError("No hay un pago reembolsable configurado.", 409, "PAYMENT_NOT_REFUNDABLE");
  }
  const result = await mercadoPagoRequest<{ id: number | string; status: string }>(
    `/v1/payments/${encodeURIComponent(input.providerPaymentId)}/refunds`,
    { method: "POST", body: "{}" },
    `refund-${input.appointmentId}`,
  );
  return { externalId: String(result.id), providerStatus: result.status };
}

export function verifyMercadoPagoSignature(input: {
  signature: string;
  requestId: string;
  dataId: string;
  secret: string;
  now?: number;
  toleranceSeconds?: number;
}): boolean {
  const entries = input.signature.split(",").map((part) => part.trim().split("=", 2));
  const values = Object.fromEntries(entries);
  const ts = values.ts;
  const signature = values.v1;
  if (!ts || !signature || !/^\d+$/.test(ts)) return false;

  const numericTimestamp = Number(ts);
  const now = input.now ?? Date.now();
  const timestampMs = numericTimestamp < 10_000_000_000 ? numericTimestamp * 1000 : numericTimestamp;
  const toleranceMs = (input.toleranceSeconds ?? 300) * 1000;
  if (Math.abs(now - timestampMs) > toleranceMs) return false;

  const dataId = /[a-z]/i.test(input.dataId) ? input.dataId.toLowerCase() : input.dataId;
  const manifest = `id:${dataId};request-id:${input.requestId};ts:${ts};`;
  const expected = createHmac("sha256", input.secret).update(manifest).digest("hex");
  return safeEqualHex(expected, signature);
}
