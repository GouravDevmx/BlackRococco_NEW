import { z } from "zod";
import { requireCustomerSession } from "@/lib/customer-auth";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";

const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

const schema = z
  .object({
    name: z.string().trim().min(2).max(100).optional(),
    allergies: z.string().trim().max(500).nullable().optional(),
    drinkOptionId: z.string().trim().min(1).max(100).nullable().optional(),
    birthMonth: z.number().int().min(1).max(12).nullable().optional(),
    birthDay: z.number().int().min(1).max(31).nullable().optional(),
  })
  .refine((value) => (value.birthMonth == null) === (value.birthDay == null), { message: "birthday" })
  .refine((value) => !value.birthMonth || !value.birthDay || value.birthDay <= DAYS_IN_MONTH[value.birthMonth - 1], { message: "birthday" });

export async function PATCH(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    const customer = await requireCustomerSession();
    const parsed = schema.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("Revisa los datos de tu perfil.", 400, "INVALID_PROFILE_INPUT");
    const input = parsed.data;

    if (input.drinkOptionId) {
      const drink = await db.drinkOption.findFirst({ where: { id: input.drinkOptionId, active: true } });
      if (!drink) throw new AppError("Esa bebida ya no está en el menú.", 409, "DRINK_UNAVAILABLE");
    }
    // The birthday unlocks a yearly gift, so clients set it once; changes go through the salon.
    const birthdayLocked = customer.birthMonth !== null;
    if (birthdayLocked && input.birthMonth !== undefined && (input.birthMonth !== customer.birthMonth || input.birthDay !== customer.birthDay)) {
      throw new AppError("Para cambiar tu cumpleaños escríbenos por WhatsApp.", 409, "BIRTHDAY_LOCKED");
    }

    const updated = await db.customer.update({
      where: { id: customer.id },
      data: {
        ...(input.name ? { name: input.name } : {}),
        ...(input.allergies !== undefined ? { allergies: input.allergies || null } : {}),
        ...(input.drinkOptionId !== undefined ? { drinkOptionId: input.drinkOptionId } : {}),
        ...(!birthdayLocked && input.birthMonth && input.birthDay ? { birthMonth: input.birthMonth, birthDay: input.birthDay } : {}),
      },
    });
    return jsonResponse({
      customer: {
        name: updated.name,
        allergies: updated.allergies,
        drinkOptionId: updated.drinkOptionId,
        birthMonth: updated.birthMonth,
        birthDay: updated.birthDay,
      },
    });
  });
}
