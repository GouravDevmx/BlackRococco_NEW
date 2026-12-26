import { requireCustomerSession } from "@/lib/customer-auth";
import { db } from "@/lib/db";
import { appointmentInclude, publicAppointmentDto } from "@/lib/dto";
import { apiHandler, jsonResponse } from "@/lib/http";
import { getSalonSettings } from "@/lib/settings";

export async function GET(request: Request) {
  return apiHandler(request, async () => {
    const customer = await requireCustomerSession();
    const [settings, appointments] = await Promise.all([
      getSalonSettings(),
      db.appointment.findMany({
        where: { customerId: customer.id },
        orderBy: { startAt: "desc" },
        take: 50,
        include: appointmentInclude,
      }),
    ]);
    return jsonResponse({
      customer: {
        name: customer.name,
        phone: customer.phoneDisplay || customer.phone,
        birthMonth: customer.birthMonth,
        birthDay: customer.birthDay,
        allergies: customer.allergies,
      },
      appointments: appointments.map((appointment) => ({ id: appointment.id, ...publicAppointmentDto(appointment, settings) })),
    });
  });
}
