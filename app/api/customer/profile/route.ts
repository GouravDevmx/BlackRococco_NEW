import { z } from "zod";
import { requireCustomerSession } from "@/lib/customer-auth";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";

const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

const schema = z
  .object({
    name: z.string().trim().min(2).max(100),
    allergies: z.string().trim().max(500).nullable(),
    birthMonth: z.number().int().min(1).max(12).nullable(),
    birthDay: z.number().int().min(1).max(31).nullable(),
  })
  .refine((value) => (value.birthMonth == null) === (value.birthDay == null), { message: "birthday" })
  .refine((value) => !value.birthMonth || !value.birthDay || value.birthDay <= DAYS_IN_MONTH[value.birthMonth - 1], { message: "birthday" });

export async function PATCH(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    const customer = await requireCustomerSession();
    const parsed = schema.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("Revisa los datos de tu perfil.", 400, "INVALID_PROFILE_INPUT");
    const { name, allergies, birthMonth, birthDay } = parsed.data;
    // 1.26: with a birthday discount, the date is the studio's to change (it decides when it applies).
    if (customer.birthMonth && (birthMonth !== customer.birthMonth || birthDay !== customer.birthDay)) {
      const gift = await db.customerDiscount.count({ where: { customerId: customer.id, kind: "BIRTHDAY", active: true } });
      if (gift) throw new AppError("Tu cumpleaños tiene un descuento: para cambiar la fecha, escríbenos.", 409, "BIRTHDAY_LOCKED");
    }
    const updated = await db.customer.update({
      where: { id: customer.id },
      data: { name, allergies: allergies || null, birthMonth, birthDay },
    });
    return jsonResponse({
      customer: { name: updated.name, allergies: updated.allergies, birthMonth: updated.birthMonth, birthDay: updated.birthDay },
    });
  });
}
