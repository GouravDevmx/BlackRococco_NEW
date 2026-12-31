import { describe, expect, it, vi } from "vitest";
import { whenAwake } from "@/lib/db-wake";

describe("test site database waking up", () => {
  it("asks again while the database wakes, then answers", async () => {
    const ask = vi.fn().mockRejectedValueOnce(new Error("Can't reach database server at `x`")).mockResolvedValue("menu");
    await expect(whenAwake(ask, "findMany", [1, 1])).resolves.toBe("menu");
    expect(ask).toHaveBeenCalledTimes(2);
  });
  it("also waits while it says it is starting up", async () => {
    const ask = vi.fn().mockRejectedValueOnce(new Error("FATAL: the database system is starting up")).mockResolvedValue("ok");
    await expect(whenAwake(ask, "create", [1])).resolves.toBe("ok");
  });
  it("after a dropped connection repeats reads, never writes", async () => {
    const dropped = new Error("Server has closed the connection.");
    const read = vi.fn().mockRejectedValueOnce(dropped).mockResolvedValue("menu");
    await expect(whenAwake(read, "findMany", [1])).resolves.toBe("menu");
    const write = vi.fn().mockRejectedValue(dropped);
    await expect(whenAwake(write, "create", [1])).rejects.toThrow("closed");
    expect(write).toHaveBeenCalledTimes(1);
  });
  it("never repeats any other error", async () => {
    const ask = vi.fn().mockRejectedValue(new Error("Unique constraint failed"));
    await expect(whenAwake(ask, "findMany", [1, 1])).rejects.toThrow("Unique");
    expect(ask).toHaveBeenCalledTimes(1);
  });
});
