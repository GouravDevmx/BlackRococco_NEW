import { describe, expect, it } from "vitest";
import { AppError } from "../lib/errors";
import { validateScheduleWindows } from "../lib/schedules";

describe("work schedule validation", () => {
  it("supports split shifts and sorts them", () => {
    expect(
      validateScheduleWindows([
        { dayOfWeek: 1, startMinutes: 900, endMinutes: 1140 },
        { dayOfWeek: 1, startMinutes: 600, endMinutes: 840 },
      ]),
    ).toEqual([
      { dayOfWeek: 1, startMinutes: 600, endMinutes: 840 },
      { dayOfWeek: 1, startMinutes: 900, endMinutes: 1140 },
    ]);
  });

  it("rejects overlapping or invalid shifts", () => {
    expect(() =>
      validateScheduleWindows([
        { dayOfWeek: 1, startMinutes: 600, endMinutes: 900 },
        { dayOfWeek: 1, startMinutes: 840, endMinutes: 1000 },
      ]),
    ).toThrow(AppError);
    expect(() =>
      validateScheduleWindows([{ dayOfWeek: 7, startMinutes: 600, endMinutes: 900 }]),
    ).toThrow(AppError);
  });
});
