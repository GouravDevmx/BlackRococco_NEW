import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "../../lib/db";
import {
  enqueueCustomNotification,
  processNotificationOutbox,
} from "../../lib/notifications/service";
import { hasIntegrationDatabase } from "./helpers";

const describeDb = hasIntegrationDatabase() ? describe : describe.skip;
const dedupeKey = "it-email:delivery";

describeDb("email notification delivery", () => {
  beforeAll(async () => {
    process.env.RESEND_API_KEY = "re_test_key";
    process.env.EMAIL_FROM = "Black Rococó <citas@example.test>";
    await db.notificationOutbox.deleteMany({ where: { dedupeKey } });
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    await db.notificationOutbox.deleteMany({ where: { dedupeKey } });
  });

  it("sends the declared EMAIL channel through Resend and marks it sent", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response(JSON.stringify({ id: "email_123" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    await enqueueCustomNotification({
      type: "CUSTOMER_LOGIN_CODE",
      channel: "EMAIL",
      recipient: "client@example.test",
      subject: "Código de acceso",
      message: "Tu código es 123456.",
      dedupeKey,
    });

    const result = await processNotificationOutbox(20);
    expect(result.sent).toBeGreaterThanOrEqual(1);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.resend.com/emails",
      expect.objectContaining({ method: "POST" }),
    );
    const [, init] = fetchMock.mock.calls.find(
      ([url]) => url === "https://api.resend.com/emails",
    )!;
    const headers = new Headers((init as RequestInit).headers);
    expect(headers.get("Idempotency-Key")).toBe(dedupeKey);
    const body = JSON.parse(String((init as RequestInit).body)) as {
      to: string[];
      subject: string;
      text: string;
    };
    expect(body.to).toEqual(["client@example.test"]);
    expect(body.subject).toBe("Código de acceso");
    expect(body.text).toContain("123456");

    const row = await db.notificationOutbox.findUnique({ where: { dedupeKey } });
    expect(row?.status).toBe("SENT");
    expect(row?.sentAt).not.toBeNull();
  });
});
