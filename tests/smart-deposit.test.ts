import { describe, expect, it } from "vitest";
import { depositApplies, depositFor, priceVisit, visitShape } from "../lib/booking/pricing";
import { depositLine, smartDepositCondition } from "../lib/deposit-copy";

const at = (hhmm: string) => `2027-01-11T${hhmm}:00.000Z`;
const percent = { depositMode: "PERCENT", depositPercent: 20, depositFixedCents: 0 };
const smart = { ...percent, depositSmart: true, depositSmartMinutes: 90 };

describe("smart deposit (NAIL-501)", () => {
  it("reads a visit's length and whether two specialists work at the same time", () => {
    expect(visitShape([{ technicianId: "a", startAt: at("10:00"), endAt: at("11:00") }])).toEqual({ minutes: 60, together: false });
    // Manos and pies at once: together.
    expect(visitShape([
      { technicianId: "a", startAt: at("10:00"), endAt: at("11:00") },
      { technicianId: "b", startAt: at("10:00"), endAt: at("10:45") },
    ])).toEqual({ minutes: 60, together: true });
    // One after the other with two people: not at the same time.
    expect(visitShape([
      { technicianId: "a", startAt: at("10:00"), endAt: at("10:30") },
      { technicianId: "b", startAt: at("10:30"), endAt: at("11:30") },
    ])).toEqual({ minutes: 90, together: false });
  });

  it("asks for the deposit only over 90 minutes or with two specialists at once", () => {
    expect(depositApplies(smart, { minutes: 60, together: false })).toBe(false);
    expect(depositApplies(smart, { minutes: 90, together: false })).toBe(false);
    expect(depositApplies(smart, { minutes: 95, together: false })).toBe(true);
    expect(depositApplies(smart, { minutes: 45, together: true })).toBe(true);
    // Off: every visit pays the rule, as before.
    expect(depositApplies(percent, { minutes: 30, together: false })).toBe(true);
    // 20% of $450 rounded up to tens of pesos = $90; nothing for the short visit.
    expect(depositFor(45000, smart, { minutes: 120, together: false })).toBe(9000);
    expect(depositFor(45000, smart, { minutes: 60, together: false })).toBe(0);
    expect(priceVisit([{ serviceId: "s", priceCents: 45000 }], [], smart, { minutes: 60, together: false })).toMatchObject({ totalDepositCents: 0, deposits: [0] });
  });

  it("tells clients which visits pay one", () => {
    expect(smartDepositCondition(smart)).toBe("solo en citas de más de 1 h 30 min o con dos especialistas al mismo tiempo");
    expect(depositLine(smart)).toBe("Para confirmar tu cita pedimos un anticipo del 20% del total, solo en citas de más de 1 h 30 min o con dos especialistas al mismo tiempo; tu servicio lo pagas en el estudio.");
    expect(depositLine(percent)).toBe("Para confirmar tu cita pedimos un anticipo del 20% del total; tu servicio lo pagas en el estudio.");
  });
});
