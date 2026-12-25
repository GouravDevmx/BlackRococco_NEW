import { afterEach, describe, expect, it } from "vitest";
import { assertSameOrigin } from "../lib/http";

const original = process.env.NEXT_PUBLIC_APP_URL;

function request(headers: Record<string, string>) {
  return new Request("http://internal:3000/api/public/holds", { method: "POST", headers });
}

describe("assertSameOrigin", () => {
  afterEach(() => {
    if (original === undefined) delete process.env.NEXT_PUBLIC_APP_URL;
    else process.env.NEXT_PUBLIC_APP_URL = original;
  });

  it("accepts the configured public origin", () => {
    process.env.NEXT_PUBLIC_APP_URL = "https://blackrococo.mx";
    expect(() => assertSameOrigin(request({ origin: "https://blackrococo.mx" }))).not.toThrow();
  });

  it("accepts the public host forwarded by the hosting proxy", () => {
    process.env.NEXT_PUBLIC_APP_URL = "https://blackrococo.mx";
    expect(() =>
      assertSameOrigin(
        request({
          origin: "https://blackrococo.up.railway.app",
          "x-forwarded-host": "blackrococo.up.railway.app",
          "x-forwarded-proto": "https",
        }),
      ),
    ).not.toThrow();
  });

  it("rejects an unrelated origin", () => {
    process.env.NEXT_PUBLIC_APP_URL = "https://blackrococo.mx";
    expect(() =>
      assertSameOrigin(
        request({
          origin: "https://attacker.example",
          "x-forwarded-host": "blackrococo.mx",
          "x-forwarded-proto": "https",
        }),
      ),
    ).toThrow("Solicitud rechazada.");
  });

  it("rejects a browser request marked cross-site even without an Origin header", () => {
    process.env.NEXT_PUBLIC_APP_URL = "https://blackrococo.mx";
    expect(() => assertSameOrigin(request({ "sec-fetch-site": "cross-site" }))).toThrow("Solicitud rechazada.");
    expect(() => assertSameOrigin(request({ "sec-fetch-site": "same-origin" }))).not.toThrow();
  });
});
