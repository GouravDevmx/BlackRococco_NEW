import { describe, expect, it } from "vitest";
import { sameVisit, type VisitRef } from "../lib/booking/visit-match";

const at = (iso: string) => iso;
const visit: VisitRef = {
  items: [
    { position: 0, serviceId: "gel", technicianId: "mariana", startAt: at("2026-12-23T16:00:00.000Z") },
    { position: 1, serviceId: "pedi", technicianId: "mariana", startAt: at("2026-12-23T17:00:00.000Z") },
  ],
};

describe("sameVisit: the held visit is the one on screen", () => {
  it("matches the same visit, whatever the item order or time format", () => {
    const reordered = { ...visit, items: [visit.items[1], visit.items[0]] };
    expect(sameVisit(visit, reordered)).toBe(true);
    const asDates = { ...visit, items: visit.items.map((item) => ({ ...item, startAt: new Date(item.startAt) })) };
    expect(sameVisit(visit, asDates)).toBe(true);
    const withOffset = { ...visit, items: [{ ...visit.items[0], startAt: "2026-12-23T10:00:00-06:00" }, { ...visit.items[1], startAt: "2026-12-23T11:00:00-06:00" }] };
    expect(sameVisit(visit, withOffset)).toBe(true); // same instants written in salon time
  });

  it("any difference in time, specialist, service or count is a different visit", () => {
    const change = (patch: Partial<VisitRef["items"][number]>, index = 0) => ({ ...visit, items: visit.items.map((item, i) => (i === index ? { ...item, ...patch } : item)) });
    expect(sameVisit(visit, change({ startAt: "2026-12-23T16:30:00.000Z" }))).toBe(false);
    expect(sameVisit(visit, change({ startAt: "2026-12-23T16:00:00.001Z" }))).toBe(false);
    expect(sameVisit(visit, change({ technicianId: "sofia" }, 1))).toBe(false);
    expect(sameVisit(visit, change({ serviceId: "acri" }))).toBe(false);
    expect(sameVisit(visit, change({ position: 2 }, 1))).toBe(false);
    expect(sameVisit(visit, { ...visit, items: visit.items.slice(0, 1) })).toBe(false);
  });

  it("missing, empty or unreadable visits never match", () => {
    expect(sameVisit(null, visit)).toBe(false);
    expect(sameVisit(visit, undefined)).toBe(false);
    expect(sameVisit({ items: [] }, { items: [] })).toBe(false);
    const bad = { ...visit, items: visit.items.map((item) => ({ ...item, startAt: "not a date" })) };
    expect(sameVisit(bad, bad)).toBe(false);
  });
});
