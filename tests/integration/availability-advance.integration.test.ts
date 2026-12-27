import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getAvailability } from "../../lib/booking/availability-service";
import { addLocalDays } from "../../lib/timezone";
import { createTestCatalog, hasIntegrationDatabase, resetTestScope, type TestCatalog } from "./helpers";

/** A day with nothing free answers with the next day that has times, in the same request. */
const describeDb = hasIntegrationDatabase() ? describe : describe.skip;
const prefix = "it-advance";
let catalog: TestCatalog;

describeDb("free times when the day asked is full or closed", () => {
  beforeAll(async () => {
    catalog = await createTestCatalog(prefix);
  });
  afterAll(async () => {
    await resetTestScope(prefix);
  });

  it("with advance, the first day with times comes back at once; without it, only the suggestions", async () => {
    const closed = addLocalDays(catalog.date, -1); // the test team works one weekday only
    const services = [{ serviceId: catalog.serviceBId }];
    const plain = await getAvailability({ date: closed, services, suggestNextDates: true });
    expect(plain.plans).toEqual([]);
    expect(plain.nextDates[0]).toBe(catalog.date);
    const advanced = await getAvailability({ date: closed, services, suggestNextDates: true, advance: true });
    expect(advanced).toMatchObject({ date: catalog.date, advancedFrom: closed, nextDates: [] });
    expect(advanced.plans.length).toBeGreaterThan(0);
    // A day that has times is answered as asked.
    const open = await getAvailability({ date: catalog.date, services, suggestNextDates: true, advance: true });
    expect(open.date).toBe(catalog.date);
    expect(open.advancedFrom).toBeUndefined();
  });
});
