import { describe, expect, it } from "vitest";
import { withConnectionLimit } from "../lib/db-url";

const supabase = "postgresql://postgres.abcdefghijklmnop:S3guro2026x@aws-0-us-east-1.pooler.supabase.com:5432/postgres";

describe("database URL pool limits (Supabase shared pooler)", () => {
  it("adds a small pool and a wait time when the URL has none", () => {
    const url = new URL(withConnectionLimit(supabase, undefined)!);
    expect(url.searchParams.get("connection_limit")).toBe("5");
    expect(url.searchParams.get("pool_timeout")).toBe("20");
    expect(url.username).toBe("postgres.abcdefghijklmnop");
    expect(url.password).toBe("S3guro2026x");
    expect(url.host).toBe("aws-0-us-east-1.pooler.supabase.com:5432");
  });

  it("keeps whatever the URL already says, and other parameters", () => {
    const url = new URL(withConnectionLimit(`${supabase}?connection_limit=2&sslmode=require&schema=public`, "9")!);
    expect(url.searchParams.get("connection_limit")).toBe("2");
    expect(url.searchParams.get("sslmode")).toBe("require");
    expect(url.searchParams.get("schema")).toBe("public");
  });

  it("uses DB_POOL_SIZE when sensible, else 5", () => {
    expect(new URL(withConnectionLimit(supabase, "8")!).searchParams.get("connection_limit")).toBe("8");
    expect(new URL(withConnectionLimit(supabase, "0")!).searchParams.get("connection_limit")).toBe("5");
    expect(new URL(withConnectionLimit(supabase, "abc")!).searchParams.get("connection_limit")).toBe("5");
    expect(new URL(withConnectionLimit(supabase, "500")!).searchParams.get("connection_limit")).toBe("5");
  });

  it("keeps an encoded password intact", () => {
    const encoded = "postgresql://postgres.ref:p%40ss%23w%2Frd@host:5432/postgres";
    expect(new URL(withConnectionLimit(encoded, undefined)!).password).toBe("p%40ss%23w%2Frd");
  });

  it("leaves empty or malformed values for Prisma to report", () => {
    expect(withConnectionLimit(undefined, undefined)).toBeUndefined();
    expect(withConnectionLimit("not a url", undefined)).toBe("not a url");
  });
});
