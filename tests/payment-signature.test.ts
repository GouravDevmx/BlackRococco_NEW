import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { verifyMercadoPagoSignature } from "../lib/payments/provider";

describe("Mercado Pago webhook signature verification", () => {
  it("accepts an authentic, fresh signature and rejects tampering", () => {
    const secret = "webhook-secret-for-tests";
    const dataId = "123456";
    const requestId = "request-abc";
    const timestamp = 1_786_560_000;
    const manifest = `id:${dataId};request-id:${requestId};ts:${timestamp};`;
    const signature = createHmac("sha256", secret).update(manifest).digest("hex");
    const header = `ts=${timestamp},v1=${signature}`;

    expect(
      verifyMercadoPagoSignature({
        signature: header,
        requestId,
        dataId,
        secret,
        now: timestamp * 1000,
      }),
    ).toBe(true);
    expect(
      verifyMercadoPagoSignature({
        signature: header,
        requestId: "different-request",
        dataId,
        secret,
        now: timestamp * 1000,
      }),
    ).toBe(false);
    expect(
      verifyMercadoPagoSignature({
        signature: header,
        requestId,
        dataId,
        secret,
        now: (timestamp + 301) * 1000,
      }),
    ).toBe(false);
  });
});
