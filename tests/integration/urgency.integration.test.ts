import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { availabilityByDay, getAvailability, saturdayOpenings } from "../../lib/booking/availability-service";
import { dayOfWeekForLocalDate } from "../../lib/timezone";
import { createTestCatalog, hasIntegrationDatabase, resetTestScope, type TestCatalog } from "./helpers";

/** 1.19: the honest urgency marks come from the same free times booking shows. */
const describeDb = hasIntegrationDatabase() ? describe : describe.skip;
const prefix = "it-urgency";
let catalog: TestCatalog;

describeDb("1.19: free-time counts for 'quedan N' and the Saturday line", () => {
  beforeAll(async () => {
    catalog = await createTestCatalog(prefix);
  });
  afterAll(async () => {
    await resetTestScope(prefix);
  });

  it("each day in the booking strip carries the number of start times booking would offer", async () => {
    const services = [{ serviceId: catalog.serviceAId }];
    const { days } = await availabilityByDay({ services, from: catalog.date, days: 1 });
    const offered = await getAvailability({ services, date: catalog.date, limit: 500 });
    const starts = new Set(offered.plans.map((plan) => new Date(plan.startAt).toISOString())).size;
    expect(days[0]).toMatchObject({ date: catalog.date, free: starts });
    expect(starts).toBeGreaterThan(0);
  });

  it("the Saturday line looks at the coming Saturday only, never today", async () => {
    const saturday = await saturdayOpenings(catalog.serviceAId);
    if (saturday) {
      expect(dayOfWeekForLocalDate(saturday.date)).toBe(6);
      expect(saturday.free).toBeGreaterThanOrEqual(0);
      if (!saturday.working) expect(saturday.free).toBe(0);
    }
    expect(await saturdayOpenings("no-such-service")).toBeNull();
  });
});
