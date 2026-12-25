import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { apiHandler, jsonResponse } from "@/lib/http";
import { hashPayload } from "@/lib/security";
import {
  fetchMercadoPagoPayment,
  verifyMercadoPagoSignature,
} from "@/lib/payments/provider";
import { applyProviderPayment } from "@/lib/payments/webhook-service";

export async function POST(request: Request) {
  return apiHandler(request, async () => {
    const rawBody = await request.text();
    let body: {
      id?: string | number;
      type?: string;
      action?: string;
      data?: { id?: string | number };
    };
    try {
      body = JSON.parse(rawBody);
    } catch {
      throw new AppError("Webhook inválido.", 400, "INVALID_WEBHOOK_JSON");
    }

    const url = new URL(request.url);
    const dataId = String(url.searchParams.get("data.id") || body.data?.id || "");
    const signature = request.headers.get("x-signature") || "";
    const requestId = request.headers.get("x-request-id") || "";
    const secret = process.env.MERCADOPAGO_WEBHOOK_SECRET;
    if (!secret) throw new AppError("Falta MERCADOPAGO_WEBHOOK_SECRET.", 503, "WEBHOOK_CONFIGURATION_ERROR");
    if (!dataId || !requestId || !verifyMercadoPagoSignature({ signature, requestId, dataId, secret })) {
      throw new AppError("Firma de webhook inválida.", 401, "INVALID_WEBHOOK_SIGNATURE");
    }

    const eventType = url.searchParams.get("type") || url.searchParams.get("topic") || body.type;
    if (eventType !== "payment") return jsonResponse({ ok: true, ignored: true });

    const dedupeKey = `${body.id || requestId}:${body.action || "payment"}:${dataId}`;
    const payloadHash = hashPayload(rawBody);
    let claimed = false;
    try {
      await db.webhookEvent.create({
        data: {
          provider: "mercadopago",
          dedupeKey,
          payloadHash,
          status: "PROCESSING",
        },
      });
      claimed = true;
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") {
        throw error;
      }
      const staleBefore = new Date(Date.now() - 10 * 60_000);
      const retry = await db.webhookEvent.updateMany({
        where: {
          dedupeKey,
          OR: [
            { status: "FAILED" },
            { status: "RECEIVED" },
            { status: "PROCESSING", updatedAt: { lte: staleBefore } },
          ],
        },
        data: {
          status: "PROCESSING",
          payloadHash,
          lastError: null,
          processedAt: null,
        },
      });
      claimed = retry.count > 0;
    }

    if (!claimed) return jsonResponse({ ok: true, duplicate: true });

    try {
      const providerPayment = await fetchMercadoPagoPayment(dataId);
      const result = await applyProviderPayment(providerPayment);
      await db.webhookEvent.update({
        where: { dedupeKey },
        data: { status: "PROCESSED", processedAt: new Date(), lastError: null },
      });
      return jsonResponse({ ok: true, ...result });
    } catch (error) {
      await db.webhookEvent.update({
        where: { dedupeKey },
        data: {
          status: "FAILED",
          lastError: error instanceof Error ? error.message.slice(0, 1000) : "Unknown webhook error",
        },
      });
      throw error;
    }
  });
}
