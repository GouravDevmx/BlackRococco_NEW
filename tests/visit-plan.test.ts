import { describe, expect, it } from "vitest";
import { buildVisitPlans } from "../lib/booking/visit-plan";
import { dayOfWeekForLocalDate, zonedDateTimeToUtc } from "../lib/timezone";

const date = "2026-09-15";
const timezone = "America/Mexico_City";
const dayOfWeek = dayOfWeekForLocalDate(date);
const services = [
  {
    id: "manicure",
    name: "Manicure",
    category: "Manos",
    priceCents: 45000,
    durationMinutes: 120,
    depositCents: 0,
  },
  {
    id: "pedicure",
    name: "Pedicure",
    category: "Pies",
    priceCents: 55000,
    durationMinutes: 60,
    depositCents: 0,
  },
];
const schedules = [{ dayOfWeek, startMinutes: 540, endMinutes: 1080 }];
const technicians = [
  { id: "ana", name: "Ana", serviceIds: ["manicure", "pedicure"], schedules, timeOff: [] },
  { id: "bea", name: "Bea", serviceIds: ["manicure", "pedicure"], schedules, timeOff: [] },
];
const minimumStart = zonedDateTimeToUtc(date, 0, timezone);

function input(): Parameters<typeof buildVisitPlans>[0] {
  return {
    date,
    timezone,
    dayOfWeek,
    slotMinutes: 30,
    minimumStart,
    requests: [{ serviceId: "manicure" }, { serviceId: "pedicure" }],
    services,
    technicians,
    busy: [],
    limit: 10,
  };
}

describe("multi-service visit planning", () => {
  it("builds one continuous sequential visit", () => {
    const [plan] = buildVisitPlans(input());
    expect(plan).toBeDefined();
    expect(plan.items).toHaveLength(2);
    expect(plan.items[1].startAt).toEqual(plan.items[0].endAt);
    expect(plan.visitDurationMinutes).toBe(180);
    expect(plan.totalPriceCents).toBe(100000);
  });

  it("does not book one technician twice: a taken slot moves the visit to the other one or later", () => {
    const start = zonedDateTimeToUtc(date, 540, timezone);
    const [plan] = buildVisitPlans({ ...input(), busy: [{ technicianId: "ana", startAt: start, endAt: zonedDateTimeToUtc(date, 720, timezone) }] });
    expect(plan.startAt).toEqual(start);
    expect(plan.items.every((item) => item.technicianId === "bea")).toBe(true);
  });

  it("honours time off and existing busy intervals", () => {
    const start = zonedDateTimeToUtc(date, 540, timezone);
    const end = zonedDateTimeToUtc(date, 660, timezone);
    const plans = buildVisitPlans({
      ...input(),
      technicians: [
        { ...technicians[0], timeOff: [{ startAt: start, endAt: end }] },
        technicians[1],
      ],
      busy: [{ technicianId: "bea", startAt: start, endAt: end }],
    });
    expect(plans.every((plan) => plan.startAt >= end)).toBe(true);
  });
});
