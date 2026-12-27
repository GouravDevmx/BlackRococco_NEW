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

  it("with one specialist, manos and pies come one after the other with no wait, never at once (NAIL-103)", () => {
    const plans = buildVisitPlans(input([{ serviceId: "gelish" }, { serviceId: "pedicura" }], { technicians: [technicians[0]] }));
    expect(plans.length).toBeGreaterThan(0);
    for (const plan of plans) {
      expect(plan.mode).toBe("sequential");
      expect(plan.visitDurationMinutes).toBe(300);
      const [first, second] = [...plan.items].sort((left, right) => left.startAt.getTime() - right.startAt.getTime());
      expect(second.startAt).toEqual(first.endAt); // zero wait
      expect(plan.savedMinutes).toBe(0);
    }
    expect(plans[0].startAt).toEqual(at(540));
    expect(plans.at(-1)!.endAt.getTime()).toBeLessThanOrEqual(at(1080).getTime());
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

describe("the salon's smart reservation spec (1.12)", () => {
  // Hand Gelish 120 m, Foot Gelish 90 m, Pedicura 45 m, Acrílicas 120 m (never in parallel), Retiro 30 m (first).
  const spec = [
    { ...service("hand", "area:HANDS", 120), name: "Gelish manos" },
    { ...service("foot", "area:FEET", 90), name: "Gelish pies" },
    { ...service("pedi", "area:FEET", 45), name: "Pedicura express" },
    { ...service("acrylic", "area:HANDS", 120), name: "Uñas acrílicas", parallelOk: false },
    { ...service("retiro", "area:HANDS", 30), name: "Retiro de gel", stage: 1 },
  ];
  const ids = spec.map((item) => item.id);
  const ana = { id: "ana", name: "Ana", serviceIds: ids, schedules, timeOff: [] };
  const bea = { id: "bea", name: "Bea", serviceIds: ids, schedules, timeOff: [] };
  const run = (requests: { serviceId: string; technicianId?: string }[], extra: Partial<Parameters<typeof buildVisitPlans>[0]> = {}) =>
    buildVisitPlans(input(requests, { services: spec, technicians: [ana, bea], ...extra }));
  const atTen = (plans: ReturnType<typeof run>) => plans.filter((plan) => plan.startAt.getTime() === at(600).getTime());

  it("NAIL-101: 2 h hands + 1.5 h feet together last 2 h, and the feet specialist is free 30 min early", () => {
    const [plan] = atTen(run([{ serviceId: "hand" }, { serviceId: "foot" }]));
    expect(plan.mode).toBe("together");
    expect(plan.visitDurationMinutes).toBe(120);
    expect(plan.savedMinutes).toBe(90);
    const foot = plan.items.find((item) => item.serviceId === "foot")!;
    expect(foot.endAt).toEqual(at(690));
    // Another client can book that specialist right when she is free.
    const next = buildVisitPlans(input([{ serviceId: "pedi", technicianId: foot.technicianId }], {
      services: spec, technicians: [ana, bea],
      busy: plan.items.map((item) => ({ technicianId: item.technicianId, startAt: item.startAt, endAt: item.endAt })),
    }));
    expect(next.some((option) => option.startAt.getTime() === at(660).getTime())).toBe(false); // still on the feet at 11:00…
    expect(next.some((option) => option.startAt.getTime() === at(690).getTime())).toBe(true); // …free for the next client at 11:30
  });

  it("NAIL-102: a specialist free at 10:45 joins a 2 h hand service started at 10:00; the visit is 2 h 15 min and saves 1 h 15 min", () => {
    const plans = run([{ serviceId: "hand" }, { serviceId: "foot" }], {
      technicians: [{ ...ana, serviceIds: ["hand"] }, { ...bea, serviceIds: ["foot"] }],
      busy: [{ technicianId: "bea", startAt: at(540), endAt: at(645) }],
    });
    const [plan] = atTen(plans);
    expect(plan.mode).toBe("staggered");
    expect(plan.items.find((item) => item.serviceId === "foot")!.startAt).toEqual(at(645));
    expect(plan.endAt).toEqual(at(735));
    expect(plan.visitDurationMinutes).toBe(135);
    expect(plan.savedMinutes).toBe(75);
  });

  it("NAIL-102 AC3: a 45 min pedicure joining a 2 h hand service anywhere in its first 75 min keeps the visit at 2 h", () => {
    const plans = run([{ serviceId: "hand" }, { serviceId: "pedi" }], {
      technicians: [{ ...ana, serviceIds: ["hand"] }, { ...bea, serviceIds: ["pedi"] }],
      busy: [{ technicianId: "bea", startAt: at(540), endAt: at(675) }],
    });
    const [plan] = atTen(plans);
    expect(plan.items.find((item) => item.serviceId === "pedi")!.startAt).toEqual(at(675)); // joins at 11:15 (75 min in)
    expect(plan.visitDurationMinutes).toBe(120);
  });

  it("NAIL-103: when nobody can join while the first part is under way, the second follows at once (zero wait)", () => {
    const plans = run([{ serviceId: "hand" }, { serviceId: "foot" }], {
      technicians: [{ ...ana, serviceIds: ["hand"] }, { ...bea, serviceIds: ["foot"] }],
      busy: [{ technicianId: "bea", startAt: at(540), endAt: at(720) }],
    });
    const [plan] = atTen(plans);
    expect(plan.mode).toBe("sequential");
    expect(plan.items.find((item) => item.serviceId === "foot")!.startAt).toEqual(at(720));
    expect(plan.visitDurationMinutes).toBe(210);
  });

  it("NAIL-203: cleanup keeps the specialist busy after the service, hidden from the client's times", () => {
    const withCleanup = spec.map((item) => (item.id === "pedi" ? { ...item, bufferMinutes: 15 } : item));
    const [first] = buildVisitPlans(input([{ serviceId: "pedi", technicianId: "ana" }], { services: withCleanup, technicians: [ana], minimumStart: at(600) }));
    expect(first.endAt).toEqual(at(645)); // the client sees 45 min
    expect(first.items[0].bufferMinutes).toBe(15);
    // Booked 10:00–10:45 (+15 cleanup): Ana's next free start is 11:00, not 10:45.
    const after = buildVisitPlans(input([{ serviceId: "pedi", technicianId: "ana" }], {
      services: withCleanup, technicians: [ana], minimumStart: at(600),
      busy: [{ technicianId: "ana", startAt: at(600), endAt: at(660) }], slotMinutes: 15,
    }));
    expect(after[0].startAt).toEqual(at(660));
  });

  it("NAIL-203: no cleanup between two services of the same client by the same specialist", () => {
    const withCleanup = spec.map((item) => ({ ...item, bufferMinutes: 10 }));
    const [plan] = buildVisitPlans(input([{ serviceId: "retiro" }, { serviceId: "hand" }], { services: withCleanup, technicians: [ana] }));
    const [retiro, hand] = plan.items;
    expect(retiro.bufferMinutes).toBe(0);
    expect(hand.bufferMinutes).toBe(10);
  });

  it("NAIL-601: the cleanup must fit before closing unless the salon allows it after", () => {
    const withCleanup = spec.map((item) => (item.id === "foot" ? { ...item, bufferMinutes: 15 } : item));
    const strict = buildVisitPlans(input([{ serviceId: "foot" }], { services: withCleanup, technicians: [ana] }));
    expect(strict.at(-1)!.startAt).toEqual(at(960)); // 16:00 + 1.5 h + 15 = 17:45; 16:30 would end its cleanup at 18:15
    const relaxed = buildVisitPlans(input([{ serviceId: "foot" }], { services: withCleanup, technicians: [ana], bufferBeforeClose: false }));
    expect(relaxed.at(-1)!.startAt).toEqual(at(990)); // 16:30 + 1.5 h = 18:00 sharp
  });

  it("NAIL-201: times that leave a useless gap are marked; flush times score higher", () => {
    // Ana is busy 12:00–13:00. A 90 min visit at 10:00 ends 11:30 and leaves 30 useless minutes before 12:00.
    const plans = run([{ serviceId: "foot", technicianId: "ana" }], { busy: [{ technicianId: "ana", startAt: at(720), endAt: at(780) }] });
    const tenAm = plans.find((plan) => plan.startAt.getTime() === at(600).getTime())!;
    const tenThirty = plans.find((plan) => plan.startAt.getTime() === at(630).getTime())!;
    expect(tenAm.leavesGap).toBe(true);
    expect(tenThirty.leavesGap).toBe(false); // 10:30–12:00 sits flush against the next visit
    expect(tenThirty.score).toBeGreaterThan(tenAm.score);
    // With a 30 min service on the menu, a 30 min gap can still be booked: not a useless gap.
    const withShort = run([{ serviceId: "foot", technicianId: "ana" }], { busy: [{ technicianId: "ana", startAt: at(720), endAt: at(780) }], minBookableMinutes: 30 });
    expect(withShort.find((plan) => plan.startAt.getTime() === at(600).getTime())!.leavesGap).toBe(false);
  });

  it("NAIL-202: one pedicure chair is never booked twice; manos during pies use the chair, the rest needs a table", () => {
    const stations = { chairs: 1, tables: 1, chairBusy: [{ startAt: at(600), endAt: at(660) }], tableBusy: [] };
    const pedis = run([{ serviceId: "pedi" }], { stations });
    expect(pedis.some((plan) => plan.startAt.getTime() === at(600).getTime())).toBe(false); // the chair is taken 10:00–11:00
    expect(pedis.some((plan) => plan.startAt.getTime() === at(660).getTime())).toBe(true);
    // Hands 2 h + pedicure 45 min at 9:00 with the only table busy 9:00–9:45: manos sit at the chair
    // while the pedicure lasts, then move to the table at 9:45.
    const duo = run([{ serviceId: "hand" }, { serviceId: "pedi" }], { stations: { chairs: 1, tables: 1, chairBusy: [], tableBusy: [{ startAt: at(540), endAt: at(585) }] } });
    const nine = duo.find((plan) => plan.startAt.getTime() === at(540).getTime() && plan.mode === "together");
    expect(nine).toBeDefined();
    // The same with the table busy until 10:00: manos would need it at 9:45, so not at 9:00 together.
    const blocked = run([{ serviceId: "hand" }, { serviceId: "pedi" }], { stations: { chairs: 1, tables: 1, chairBusy: [], tableBusy: [{ startAt: at(540), endAt: at(600) }] } });
    expect(blocked.some((plan) => plan.startAt.getTime() === at(540).getTime() && plan.items.every((item) => item.startAt.getTime() === at(540).getTime()))).toBe(false);
  });

  it("NAIL-801: each specialist's own time is used, and acrylics never run at the same time as pies", () => {
    const fastBea = { ...bea, durations: { hand: 90 } };
    const plans = run([{ serviceId: "hand", technicianId: "bea" }], { technicians: [ana, fastBea] });
    expect(plans[0].visitDurationMinutes).toBe(90);
    expect(plans[0].items[0].durationMinutes).toBe(90);
    const acrylic = run([{ serviceId: "acrylic" }, { serviceId: "pedi" }]);
    expect(acrylic.length).toBeGreaterThan(0);
    for (const plan of acrylic) {
      expect(plan.mode).toBe("sequential");
      const [a, b] = plan.items;
      expect(a.startAt < b.endAt && b.startAt < a.endAt).toBe(false);
    }
  });

  it("NAIL-802: a removal and the service after it are done by the same specialist, removal first", () => {
    // Bea is free first but busy 10:30–12:00, so she could do the removal and not the gelish.
    const plans = run([{ serviceId: "hand" }, { serviceId: "retiro" }], { busy: [{ technicianId: "bea", startAt: at(630), endAt: at(720) }] });
    for (const plan of plans) {
      const retiro = plan.items.find((item) => item.serviceId === "retiro")!;
      const hand = plan.items.find((item) => item.serviceId === "hand")!;
      expect(retiro.endAt).toEqual(hand.startAt);
      expect(retiro.technicianId).toBe(hand.technicianId);
    }
  });
});

