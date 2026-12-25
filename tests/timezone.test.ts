import { describe, expect, it } from "vitest";
import {
  addLocalDays,
  dateStringInTimeZone,
  isValidLocalDate,
  localDayBounds,
  localToday,
  minutesInTimeZone,
  zonedDateTimeToUtc,
} from "../lib/timezone";

const timezone = "America/Mexico_City";

describe("salon timezone handling", () => {
  it("uses the salon's local date rather than the UTC date", () => {
    const instant = new Date("2026-08-13T01:00:00.000Z");
    expect(localToday(timezone, instant)).toBe("2026-08-12");
    expect(dateStringInTimeZone(instant, timezone)).toBe("2026-08-12");
    expect(minutesInTimeZone(instant, timezone)).toBe(19 * 60);
  });

  it("converts a local wall-clock booking time to its canonical UTC instant", () => {
    expect(zonedDateTimeToUtc("2026-08-12", 19 * 60, timezone).toISOString()).toBe(
      "2026-08-13T01:00:00.000Z",
    );
  });

  it("rejects impossible calendar dates", () => {
    expect(isValidLocalDate("2026-02-28")).toBe(true);
    expect(isValidLocalDate("2026-02-31")).toBe(false);
    expect(isValidLocalDate("not-a-date")).toBe(false);
  });

  it("calculates local day boundaries and date arithmetic", () => {
    const bounds = localDayBounds("2026-08-12", timezone);
    expect(bounds.start.toISOString()).toBe("2026-08-12T06:00:00.000Z");
    expect(bounds.end.toISOString()).toBe("2026-08-13T06:00:00.000Z");
    expect(addLocalDays("2026-12-31", 1)).toBe("2027-01-01");
  });
});
