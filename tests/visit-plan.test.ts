import { describe, expect, it } from "vitest";
import { depositFor, priceVisit, splitCents, visitMinutes } from "../lib/booking/pricing";
import { buildVisitPlans, visitGroups } from "../lib/booking/visit-plan";
import { guessBodyArea, isRemovalService, mainCategory, visitGroupKey } from "../lib/catalog";
import { dayOfWeekForLocalDate, zonedDateTimeToUtc } from "../lib/timezone";

const date = "2026-09-15";
const timezone = "America/Mexico_City";
const dayOfWeek = dayOfWeekForLocalDate(date);
const at = (minutes: number) => zonedDateTimeToUtc(date, minutes, timezone);
const service = (id: string, groupKey: string, durationMinutes: number, priceCents = 50000) => ({
  id, name: id, category: groupKey, priceCents, durationMinutes, depositCents: 0, groupKey, groupOrder: groupKey === "manos" ? 10 : 20,
});
const services = [
  service("gelish", "manos", 180, 60000),   // 3 h
  service("retiro", "manos", 30, 15000),
  service("pedicura", "pies", 120, 55000),  // 2 h
];
const schedules = [{ dayOfWeek, startMinutes: 540, endMinutes: 1080 }]; // 9:00–18:00
const all = ["gelish", "retiro", "pedicura"];
const technicians = [
  { id: "ana", name: "Ana", serviceIds: all, schedules, timeOff: [] },
  { id: "bea", name: "Bea", serviceIds: all, schedules, timeOff: [] },
];

function input(requests: { serviceId: string; technicianId?: string }[], extra: Partial<Parameters<typeof buildVisitPlans>[0]> = {}): Parameters<typeof buildVisitPlans>[0] {
  return { date, timezone, dayOfWeek, slotMinutes: 30, minimumStart: at(0), requests, services, technicians, busy: [], limit: 200, ...extra };
}

describe("smart visit planning", () => {
  it("a 3 h service only offers starts where all 3 hours fit before closing", () => {
    const plans = buildVisitPlans(input([{ serviceId: "gelish" }]));
    expect(plans[0].startAt).toEqual(at(540));
    expect(plans.at(-1)!.startAt).toEqual(at(900)); // 15:00 + 3 h = 18:00
    expect(plans.every((plan) => plan.visitDurationMinutes === 180)).toBe(true);
  });

  it("manos 3 h + pies 2 h: two specialists at the same time, the visit lasts 3 h", () => {
    const [plan] = buildVisitPlans(input([{ serviceId: "gelish" }, { serviceId: "pedicura" }]));
    expect(plan.visitDurationMinutes).toBe(180);
    expect(plan.endAt.getTime() - plan.startAt.getTime()).toBe(180 * 60_000);
    const [manos, pies] = plan.items;
    expect(manos.startAt).toEqual(plan.startAt);
    expect(pies.startAt).toEqual(plan.startAt);
    expect(manos.technicianId).not.toBe(pies.technicianId);
    expect(plan.totalPriceCents).toBe(115000);
  });

  it("two services of the same hands follow one another", () => {
    const [plan] = buildVisitPlans(input([{ serviceId: "retiro" }, { serviceId: "gelish" }]));
    expect(plan.visitDurationMinutes).toBe(210);
    expect(plan.items[1].startAt).toEqual(plan.items[0].endAt);
    expect(plan.items[0].technicianId).toBe(plan.items[1].technicianId); // same specialist goes on
  });

  it("pies may start later when its specialist is finishing another client, still inside the 3 h", () => {
    // Bea is busy until 10:00; Ana does manos 9:00–12:00, Bea does pies 10:00–12:00.
    const plans = buildVisitPlans(input([{ serviceId: "gelish" }, { serviceId: "pedicura" }], {
      technicians: [technicians[0], technicians[1]],
      busy: [{ technicianId: "bea", startAt: at(480), endAt: at(600) }],
    }));
    const nine = plans.filter((plan) => plan.startAt.getTime() === at(540).getTime());
    expect(nine.length).toBeGreaterThan(0);
    const best = nine[0];
    expect(best.visitDurationMinutes).toBe(180);
    expect(best.endAt).toEqual(at(720));
    const pies = best.items.find((item) => item.serviceId === "pedicura")!;
    // Either pies starts at 9:00 with Ana (manos with Bea later is impossible) or later with Bea.
    expect(pies.endAt.getTime()).toBeLessThanOrEqual(at(720).getTime());
  });

  it("staggered: Bea finishes another client at 10:00 and still does pies inside the 3 h visit", () => {
    const plans = buildVisitPlans(input([{ serviceId: "gelish" }, { serviceId: "pedicura" }], {
      technicians: [{ ...technicians[0], serviceIds: ["gelish"] }, { ...technicians[1], serviceIds: ["pedicura"] }],
      busy: [{ technicianId: "bea", startAt: at(540), endAt: at(600) }],
    }));
    const [first] = plans;
    expect(first.startAt).toEqual(at(540));
    expect(first.visitDurationMinutes).toBe(180);
    expect(first.waitMinutes).toBe(60);
    expect(first.items[0]).toMatchObject({ serviceId: "gelish", technicianId: "ana", startAt: at(540), endAt: at(720) });
    expect(first.items[1]).toMatchObject({ serviceId: "pedicura", technicianId: "bea", startAt: at(600), endAt: at(720) });
  });

  it("never offers a time that would need one specialist for both parts at once", () => {
    const plans = buildVisitPlans(input([{ serviceId: "gelish" }, { serviceId: "pedicura" }], { technicians: [technicians[0]] }));
    expect(plans).toEqual([]);
  });

  it("a part that cannot fit inside the longest one is not offered at that time", () => {
    // Bea is busy 9:00–11:30: pies (2 h) would end 13:30, after manos ends at 12:00.
    const plans = buildVisitPlans(input([{ serviceId: "gelish" }, { serviceId: "pedicura" }], {
      busy: [{ technicianId: "bea", startAt: at(540), endAt: at(690) }, { technicianId: "ana", startAt: at(540), endAt: at(690) }],
    }));
    expect(plans.every((plan) => plan.startAt >= at(690))).toBe(true);
    expect(plans.every((plan) => plan.visitDurationMinutes === 180)).toBe(true);
  });

  it("everything-together comes first among options at the same time", () => {
    const plans = buildVisitPlans(input([{ serviceId: "gelish" }, { serviceId: "pedicura" }]));
    const atNine = plans.filter((plan) => plan.startAt.getTime() === at(540).getTime());
    expect(atNine[0].waitMinutes).toBe(0);
  });

  it("a chosen specialist does her part; the other part goes to someone else", () => {
    const plans = buildVisitPlans(input([{ serviceId: "gelish", technicianId: "bea" }, { serviceId: "pedicura" }]));
    expect(plans.length).toBeGreaterThan(0);
    for (const plan of plans) {
      expect(plan.items[0].technicianId).toBe("bea");
      expect(plan.items[1].technicianId).toBe("ana");
    }
  });

  it("honours time off", () => {
    const plans = buildVisitPlans(input([{ serviceId: "pedicura" }], {
      technicians: [{ ...technicians[0], timeOff: [{ startAt: at(540), endAt: at(660) }] }],
    }));
    expect(plans.every((plan) => plan.startAt >= at(660))).toBe(true);
  });
});

describe("parts of a visit come from the body area, not the category (1.11)", () => {
  // Live on 26 Dec: "Retiro de gel" sat in a different category from "Manicura rusa con gelish",
  // so both were booked at 13:00 with two specialists, on the same hands.
  const manos = { id: "cat-manos", sortOrder: 10, area: "HANDS" as const };
  const extras = { id: "cat-additional", sortOrder: 30, area: "HANDS" as const };
  const pies = { id: "cat-pies", sortOrder: 20, area: "FEET" as const };
  const cabello = { id: "cat-cabello", sortOrder: 40, area: "OTHER" as const };
  const real = (id: string, name: string, category: typeof manos | typeof pies | typeof cabello, durationMinutes: number) => ({
    id, name, category: id, priceCents: 40000, durationMinutes, depositCents: 0, ...mainCategory(category),
  });
  const catalog = [
    real("rusa", "Manicura rusa con gelish", manos, 90),
    real("retiro", "Retiro De color", extras, 30),
    real("spa", "Pedicura spa", pies, 75),
    real("corte", "Corte de cabello", cabello, 45),
  ];
  const team = technicians.map((technician) => ({ ...technician, serviceIds: catalog.map((item) => item.id) }));
  const plan = (requests: { serviceId: string }[]) => buildVisitPlans(input(requests, { services: catalog, technicians: team }));

  it("Manos and an extras category of the same hands are one part: one after the other, removal first, same specialist", () => {
    const [first] = plan([{ serviceId: "rusa" }, { serviceId: "retiro" }]); // she picked the removal second
    const [rusa, retiro] = first.items; // items keep her order…
    expect(retiro.startAt).toEqual(first.startAt); // …but the removal is done first
    expect(rusa.startAt).toEqual(retiro.endAt);
    expect(rusa.technicianId).toBe(retiro.technicianId);
    expect(first.visitDurationMinutes).toBe(120);
  });

  it("Manos with Pies still run at the same time with two specialists, whatever the categories are called", () => {
    const [first] = plan([{ serviceId: "retiro" }, { serviceId: "rusa" }, { serviceId: "spa" }]);
    const spa = first.items.find((item) => item.serviceId === "spa")!;
    const hands = first.items.filter((item) => item.serviceId !== "spa");
    expect(spa.startAt).toEqual(first.startAt);
    expect(hands.every((item) => item.technicianId !== spa.technicianId)).toBe(true);
    expect(first.visitDurationMinutes).toBe(120);
  });

  it("another area (cabello) runs alongside manos", () => {
    const [first] = plan([{ serviceId: "rusa" }, { serviceId: "corte" }]);
    expect(first.items[0].startAt).toEqual(first.items[1].startAt);
    expect(first.items[0].technicianId).not.toBe(first.items[1].technicianId);
  });

  it("group keys, names and removals", () => {
    expect(visitGroupKey(manos)).toBe(visitGroupKey(extras));
    expect(visitGroupKey(pies)).not.toBe(visitGroupKey(manos));
    expect(visitGroupKey({ id: "x" })).toBe("area:HANDS"); // unknown area is treated as hands: never two people on them
    expect(visitGroupKey(cabello)).toBe("other:cat-cabello");
    expect(["Manos", "pies", "Pedicura", "Additional", "Cabello", "Pestañas", "Uñas esculturales", "Feet"].map(guessBodyArea))
      .toEqual(["HANDS", "FEET", "FEET", "HANDS", "OTHER", "OTHER", "HANDS", "FEET"]);
    expect(["Retiro de gel", "Retiro De color", "Remoción de acrílico", "Gelish liso", "Pedicura spa"].map(isRemovalService))
      .toEqual([true, true, true, false, false]);
    const groups = visitGroups([
      { position: 0, service: { groupKey: "area:HANDS", groupOrder: 10, durationMinutes: 60, name: "Gelish liso" } },
      { position: 1, service: { groupKey: "area:HANDS", groupOrder: 10, durationMinutes: 30, name: "Retiro de gel" } },
    ]);
    expect(groups[0].items.map((item) => item.position)).toEqual([1, 0]);
  });
});

describe("prices and deposits", () => {
  const rule = { depositMode: "NONE", depositPercent: 0, depositFixedCents: 0 };

  it("splits amounts exactly", () => {
    expect(splitCents(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(splitCents(75000, [60000, 55000]).reduce((a, b) => a + b, 0)).toBe(75000);
    expect(splitCents(10, [0, 0])).toEqual([5, 5]);
  });

  it("a bundle shares its price among its services; other services keep their price", () => {
    const priced = priceVisit(
      [{ serviceId: "gelish", priceCents: 60000, bundleId: "b" }, { serviceId: "pedicura", priceCents: 55000, bundleId: "b" }, { serviceId: "retiro", priceCents: 15000 }],
      [{ id: "b", priceCents: 100000 }],
      rule,
    );
    expect(priced.prices[0] + priced.prices[1]).toBe(100000);
    expect(priced.prices[2]).toBe(15000);
    expect(priced.totalPriceCents).toBe(115000);
    expect(priced.totalDepositCents).toBe(0);
  });

  it("deposit rule: percent rounded up to $10, or fixed, never above the total", () => {
    expect(depositFor(52500, { ...rule, depositMode: "PERCENT", depositPercent: 30 })).toBe(16000);
    expect(depositFor(20000, { ...rule, depositMode: "FIXED", depositFixedCents: 30000 })).toBe(20000);
    expect(depositFor(20000, rule)).toBe(0);
    const priced = priceVisit([{ serviceId: "a", priceCents: 30000 }, { serviceId: "b", priceCents: 10000 }], [], { ...rule, depositMode: "FIXED", depositFixedCents: 20000 });
    expect(priced.deposits).toEqual([15000, 5000]);
  });

  it("visit length: same hands add up, hands and feet run together", () => {
    expect(visitMinutes([{ durationMinutes: 180, groupKey: "manos" }, { durationMinutes: 120, groupKey: "pies" }])).toBe(180);
    expect(visitMinutes([{ durationMinutes: 30, groupKey: "manos" }, { durationMinutes: 60, groupKey: "manos" }, { durationMinutes: 75, groupKey: "pies" }])).toBe(90);
  });
});
