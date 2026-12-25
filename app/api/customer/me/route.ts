import { requireCustomerSession } from "@/lib/customer-auth";
import { db } from "@/lib/db";
import { appointmentInclude, publicAppointmentDto } from "@/lib/dto";
import { apiHandler, jsonResponse } from "@/lib/http";
import { getSalonSettings } from "@/lib/settings";
import { walletForCustomer } from "@/lib/coupons/service";

export async function GET(request: Request) {
  return apiHandler(request, async () => {
    const customer = await requireCustomerSession();
    const [settings, appointments, loyalty, plans, waitlist, coupons, photos, drinks] = await Promise.all([
      getSalonSettings(),
      db.appointment.findMany({
        where: { customerId: customer.id },
        orderBy: { startAt: "desc" },
        take: 100,
        include: appointmentInclude,
      }),
      db.loyaltyAccount.findUnique({ where: { customerId: customer.id } }),
      db.customerPlan.findMany({
        where: { customerId: customer.id },
        orderBy: { createdAt: "desc" },
        include: {
          offerPlan: { include: { services: { include: { service: true } } } },
          credits: { include: { service: true } },
        },
      }),
      db.waitlistEntry.findMany({
        where: { customerId: customer.id },
        orderBy: { createdAt: "desc" },
        take: 30,
        include: { services: { orderBy: { position: "asc" }, include: { service: true, technician: true } } },
      }),
      walletForCustomer(customer.id),
      db.appointmentPhoto.findMany({
        where: { appointment: { customerId: customer.id } },
        orderBy: { createdAt: "desc" },
        take: 60,
        include: { appointment: { select: { reference: true, startAt: true, bookedServiceName: true } } },
      }),
      db.drinkOption.findMany({ where: { active: true }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }] }),
    ]);
    return jsonResponse({
      customer: {
        id: customer.id,
        name: customer.name,
        phone: customer.phoneDisplay || customer.phone,
        email: customer.email,
        birthMonth: customer.birthMonth,
        birthDay: customer.birthDay,
        allergies: customer.allergies,
        drinkOptionId: customer.drinkOptionId,
        memberSince: (customer.registeredAt ?? customer.createdAt).toISOString(),
      },
      coupons,
      photos: photos.map((photo) => ({
        id: photo.id,
        imageUrl: photo.imageUrl,
        caption: photo.caption,
        createdAt: photo.createdAt.toISOString(),
        reference: photo.appointment.reference,
        visitDate: photo.appointment.startAt.toISOString(),
        serviceName: photo.appointment.bookedServiceName,
      })),
      drinks: drinks.map((drink) => ({ id: drink.id, name: drink.name, description: drink.description })),
      loyalty: loyalty || { points: 0, lifetimeEarned: 0, lifetimeRedeemed: 0 },
      plans: plans.map((plan) => ({
        id: plan.id,
        status:
          plan.status === "ACTIVE" && plan.expiresAt && plan.expiresAt <= new Date()
            ? "EXPIRED"
            : plan.status,
        startsAt: plan.startsAt.toISOString(),
        expiresAt: plan.expiresAt?.toISOString() ?? null,
        autoRenew: plan.autoRenew,
        offer: {
          id: plan.offerPlan.id,
          type: plan.offerPlan.type,
          name: plan.offerPlan.name,
          description: plan.offerPlan.description,
          discountPercent: plan.offerPlan.discountPercent,
        },
        credits: plan.credits.map((credit) => ({
          serviceId: credit.serviceId,
          serviceName: credit.service.name,
          totalUses: credit.totalUses,
          remainingUses: credit.remainingUses,
        })),
      })),
      appointments: appointments.map((appointment) => ({ id: appointment.id, ...publicAppointmentDto(appointment, settings) })),
      waitlist: waitlist.map((entry) => ({
        id: entry.id,
        status: entry.status,
        layout: entry.layout,
        dateFrom: entry.dateFrom,
        dateTo: entry.dateTo,
        preferredStartMinutes: entry.preferredStartMinutes,
        preferredEndMinutes: entry.preferredEndMinutes,
        services: entry.services.map((item) => ({
          serviceId: item.serviceId,
          serviceName: item.service.name,
          technicianName: item.technician?.name ?? null,
        })),
      })),
    });
  });
}
