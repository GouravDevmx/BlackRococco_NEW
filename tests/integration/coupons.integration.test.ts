import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cancelAppointmentForAuthenticatedCustomer } from "../../lib/booking/appointment-service";
import { createBooking } from "../../lib/booking/booking-service";
import { issueCoupon, issueWelcomeCoupon } from "../../lib/coupons/service";
import { db } from "../../lib/db";
import { atLocal, createTestCatalog, hasIntegrationDatabase, resetTestScope, type TestCatalog } from "./helpers";

const describeDb = hasIntegrationDatabase() ? describe : describe.skip;
const prefix = "it-coupons";
let catalog: TestCatalog;

function booking(input: { suffix: string; phone: string; minute: number; customerId?: string; customerCouponId?: string; promoCode?: string }) {
  return {
    name: `Coupon Customer ${input.suffix}`,
    phone: input.phone,
    email: `${prefix}-${input.suffix}@example.test`,
    idempotencyKey: randomUUID(),
    managementToken: `${randomUUID()}${randomUUID()}`,
    layout: "SEQUENTIAL" as const,
    items: [{ position: 0, serviceId: catalog.serviceAId, technicianId: catalog.technicianAId, startAt: atLocal(catalog.date, input.minute) }],
    authenticatedCustomerId: input.customerId,
    customerCouponId: input.customerCouponId,
    promoCode: input.promoCode,
  };
}

describeDb("coupons", () => {
  beforeAll(async () => {
    process.env.PAYMENT_PROVIDER = "manual";
    process.env.NOTIFICATION_PROVIDER = "none";
    process.env.CALENDAR_PROVIDER = "none";
    catalog = await createTestCatalog(prefix);
  });

  afterAll(async () => {
    await resetTestScope(prefix);
    await db.customerCoupon.deleteMany({ where: { couponId: { startsWith: `${prefix}-` } } });
    await db.coupon.deleteMany({ where: { id: { startsWith: `${prefix}-` } } });
  });

  it("issues the welcome coupon once, applies it at booking and gives it back on cancellation", async () => {
    await db.coupon.create({
      data: { id: `${prefix}-welcome`, name: "Bienvenida", kind: "PERCENT", value: 10, trigger: "WELCOME", validDays: 60 },
    });
    const customer = await db.customer.create({
      data: { name: "Coupon Owner", phone: "+523312340101", phoneE164: "+523312340101", email: `${prefix}-owner@example.test`, registeredAt: new Date() },
    });
    const first = await db.$transaction((tx) => issueWelcomeCoupon(tx, customer.id));
    const second = await db.$transaction((tx) => issueWelcomeCoupon(tx, customer.id));
    expect(first?.id).toBeTruthy();
    expect(second?.id).toBe(first?.id);

    const created = await createBooking(
      booking({ suffix: "owner", phone: "+523312340101", minute: 540, customerId: customer.id, customerCouponId: first!.id }),
    );
    const appointment = await db.appointment.findUniqueOrThrow({ where: { reference: created.appointment.reference } });
    expect(appointment.couponDiscountCents).toBe(4500);
    expect(appointment.discountCents).toBe(4500);
    const used = await db.customerCoupon.findUniqueOrThrow({ where: { id: first!.id } });
    expect(used.usedAt).not.toBeNull();
    expect(used.appointmentId).toBe(appointment.id);

    await expect(
      createBooking(booking({ suffix: "owner", phone: "+523312340101", minute: 660, customerId: customer.id, customerCouponId: first!.id })),
    ).rejects.toMatchObject({ code: "COUPON_UNAVAILABLE" });

    await cancelAppointmentForAuthenticatedCustomer({ appointmentId: appointment.id, customerId: customer.id, reason: "Integration cancellation" });
    const restored = await db.customerCoupon.findUniqueOrThrow({ where: { id: first!.id } });
    expect(restored.usedAt).toBeNull();
    expect(restored.appointmentId).toBeNull();
  });

  it("requires the client's session for wallet coupons", async () => {
    const coupon = await db.coupon.create({
      data: { id: `${prefix}-staff`, name: "Regalo", kind: "FIXED", value: 10000 },
    });
    const customer = await db.customer.create({
      data: { name: "Guest Owner", phone: "+523312340202", phoneE164: "+523312340202", email: `${prefix}-guest@example.test` },
    });
    const { customerCoupon } = await db.$transaction((tx) =>
      issueCoupon(tx, { customerId: customer.id, coupon, source: "STAFF", issueKey: "staff:test" }),
    );
    await expect(
      createBooking(booking({ suffix: "guest", phone: "+523312340202", minute: 660, customerCouponId: customerCoupon.id })),
    ).rejects.toMatchObject({ code: "CUSTOMER_SESSION_REQUIRED" });
  });

  it("lets a promo code be used once per client and respects the global limit", async () => {
    await db.coupon.create({
      data: { id: `${prefix}-promo`, name: "Navidad", code: "ITNAVIDAD", kind: "FIXED", value: 5000, maxRedemptions: 2 },
    });
    const a = await createBooking(booking({ suffix: "promo-a", phone: "+523312340303", minute: 780, promoCode: "itnavidad" }));
    const appointment = await db.appointment.findUniqueOrThrow({ where: { reference: a.appointment.reference } });
    expect(appointment.couponDiscountCents).toBe(5000);

    await expect(
      createBooking(booking({ suffix: "promo-a", phone: "+523312340303", minute: 900, promoCode: "ITNAVIDAD" })),
    ).rejects.toMatchObject({ code: "COUPON_ALREADY_USED" });

    await createBooking(booking({ suffix: "promo-b", phone: "+523312340404", minute: 900, promoCode: "ITNAVIDAD" }));
    await expect(
      createBooking(booking({ suffix: "promo-c", phone: "+523312340505", minute: 1020, promoCode: "ITNAVIDAD" })),
    ).rejects.toMatchObject({ code: "COUPON_LIMIT_REACHED" });
  });
});
