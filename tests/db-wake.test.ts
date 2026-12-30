import { describe, expect, it, vi } from "vitest";
import { whenAwake } from "@/lib/db-wake";

describe("test site database waking up", () => {
  it("asks again while the database wakes, then answers", async () => {
    const ask = vi.fn().mockRejectedValueOnce(new Error("Can't reach database server at `x`")).mockResolvedValue("menu");
    await expect(whenAwake(ask, [1, 1])).resolves.toBe("menu");
    expect(ask).toHaveBeenCalledTimes(2);
  });
  it("never repeats any other error", async () => {
    const ask = vi.fn().mockRejectedValue(new Error("Unique constraint failed"));
    await expect(whenAwake(ask, [1, 1])).rejects.toThrow("Unique");
    expect(ask).toHaveBeenCalledTimes(1);
  });
});
