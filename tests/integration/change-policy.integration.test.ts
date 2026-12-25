import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "../../lib/db";
import { appointmentInclude, publicAppointmentDto } from "../../lib/dto";
import { createBooking } from "../../lib/booking/booking-service";
import { cancelAppointmentForCustomer } from "../../lib/booking/appointment-service";
import { getSalonSettings } from "../../lib/settings";
import { atLocal, createTestCatalog, hasIntegrationDatabase, resetTestScope, type TestCatalog } from "./helpers";

/** BR-03: changing the cutoff in settings changes both what clients read and the next server decision. */

const describeDb = hasIntegrationDatabase() ? describe : describe.skip;
const prefix = "it-change";
let catalog: TestCatalog;

describeDb("BR-03 cancellation cutoff from settings", () => {
  beforeAll(async () => {
    Object.assign(process.env, { PAYMENT_PROVIDER: "manual", NOTIFICATION_PROVIDER: "none", CALENDAR_PROVIDER: "none" });
    catalog = await createTestCatalog(prefix);
  });
  afterAll(async () => {
    await db.salonSettings.update({ where: { id: "primary" }, data: { cancellationCutoffHours: 0 } });
    await resetTestScope(prefix);
    await db.customer.deleteMany({ where: { phoneE164: "+523314400001" } });
  });

  it("a settings update is reflected in the policy shown and in the next cancellation decision", async () => {
    const managementToken = `${randomUUID()}${randomUUID()}`;
    const created = await createBooking({
      name: "Clienta Cambio",
      phone: "+523314400001",
      idempotencyKey: randomUUID(),
      managementToken,
      layout: "SEQUENTIAL",
      items: [{ position: 0, serviceId: catalog.serviceAId, technicianId: catalog.technicianAId, startAt: atLocal(catalog.date, 600) }],
    });
    expect(created.appointment.canCancel).toBe(true);

    // The visit is 14 days away. A 720-hour (30-day) cutoff closes online cancellation.
    await db.salonSettings.update({ where: { id: "primary" }, data: { cancellationCutoffHours: 720 } });
    const record = await db.appointment.findUniqueOrThrow({ where: { reference: created.appointment.reference }, include: appointmentInclude });
    const dto = publicAppointmentDto(record, await getSalonSettings());
    expect(dto.cancellationCutoffHours).toBe(720);
    expect(dto.canCancel).toBe(false);
    await expect(cancelAppointmentForCustomer({ managementToken })).rejects.toMatchObject({ code: "CANCELLATION_CUTOFF" });

    await db.salonSettings.update({ where: { id: "primary" }, data: { cancellationCutoffHours: 1 } });
    const cancelled = await cancelAppointmentForCustomer({ managementToken, reason: "Cambio de planes" });
    expect(cancelled.appointment.status).toBe("CANCELLED");
    // A second cancel is refused, not repeated.
    await expect(cancelAppointmentForCustomer({ managementToken })).rejects.toMatchObject({ code: "CANCELLATION_NOT_ALLOWED" });
  });
});
