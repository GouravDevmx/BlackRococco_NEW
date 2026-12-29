import type { SalonSettings } from "@prisma/client";
import { z } from "zod";
import { photoUrl } from "@/lib/photo-storage";
import { homeContent, homeContentSchema } from "@/lib/home-content";
import { formatWhatsapp, instagramHandle, validWhatsappDigits } from "@/lib/contact";
import { isSupportedCurrency } from "@/lib/format-money";
import { requirePermission, requireStaff } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";
import { forgetSalonSettings, getSalonSettings } from "@/lib/settings";
import { lockSalonConfiguration, withSerializableRetry } from "@/lib/transaction";

const optionalText = (max: number) => z.union([z.string().trim().max(max), z.literal(""), z.null()]).optional();

const schema = z.object({
  name: z.string().trim().min(2).max(120),
  address: z.string().trim().max(300),
  phone: z.union([z.string().trim().max(30), z.literal(""), z.null()]).optional(),
  whatsapp: z.union([z.string().trim().max(30), z.literal(""), z.null()]).optional(),
  timezone: z.string().trim().min(3).max(100),
  currency: z
    .string()
    .trim()
    .regex(/^[A-Za-z]{3}$/, "Usa un código ISO de tres letras, por ejemplo MXN.")
    .transform((value) => value.toUpperCase())
    .refine(isSupportedCurrency, "Solo se admiten monedas con centavos (dos decimales), por ejemplo MXN o USD."),
  locale: z.string().trim().min(2).max(20),
  slotMinutes: z.number().int().min(5).max(120),
  bookingHorizonDays: z.number().int().min(1).max(365),
  /** 1.12: the cleanup after a service must fit before a specialist's hours end. */
  bufferBeforeClose: z.boolean().optional(),
  /** 1.12: pedicure chairs / manicure tables in the studio (null = no limit). */
  pedicureChairs: z.number().int().min(1).max(20).nullable().optional(),
  manicureTables: z.number().int().min(1).max(20).nullable().optional(),
  minLeadMinutes: z.number().int().min(0).max(10_080),
  cancellationCutoffHours: z.number().int().min(0).max(720),
  paymentHoldMinutes: z.number().int().min(5).max(10_080),
  customerLoginCodeMinutes: z.number().int().min(5).max(60),
  manualPaymentInstructions: z.union([z.string().trim().max(1000), z.literal(""), z.null()]).optional(),
  instagram: z.union([z.string().trim().max(100), z.literal(""), z.null()]).optional(),
  depositMode: z.enum(["NONE", "PERCENT", "FIXED"]).optional(),
  depositPercent: z.number().int().min(0).max(100).optional(),
  depositFixedCents: z.number().int().min(0).max(10_000_000).optional(),
  /** 1.14 (NAIL-501): the deposit only for long visits or two specialists at once. */
  depositSmart: z.boolean().optional(),
  depositSmartMinutes: z.number().int().min(30).max(480).optional(),
  /** 1.18: home page text (empty = the built-in text) and the Google profile. */
  heroTitle: optionalText(90),
  heroSubtitle: optionalText(220),
  aboutTitle: optionalText(90),
  aboutText: optionalText(1200),
  googleReviewsUrl: optionalText(500),
  googleRating: z.number().min(1).max(5).nullable().optional(),
  googleReviewCount: z.number().int().min(0).max(1_000_000).nullable().optional(),
  reviewsOpen: z.boolean().optional(),
  googleCalendarId: optionalText(200),
  /** 1.19: the announcement at the top of the site and the Instagram follower count. */
  announcementText: optionalText(120),
  announcementLink: optionalText(300),
  announcementUntil: z.union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/), z.literal(""), z.null()]).optional(),
  instagramFollowers: z.number().int().min(0).max(100_000_000).nullable().optional(),
  /** 1.20: home page sections, highlights and English texts (left as they are when not sent). */
  homeContent: homeContentSchema.optional(),
});

/** Only https links to Google (Maps, search, g.page) are accepted for the reviews button. */
function googleLink(raw: string) {
  try {
    const url = new URL(raw.trim());
    const host = url.hostname.toLowerCase();
    const google = host === "g.page" || host === "maps.app.goo.gl" || host === "goo.gl" || /(^|\.)google\.[a-z.]+$/.test(host);
    return url.protocol === "https:" && google ? url.toString() : null;
  } catch {
    return null;
  }
}

/** The settings row as the screen needs it: photo paths become their public addresses. */
function settingsView(settings: SalonSettings) {
  const { heroPhotoPath, aboutPhotoPath, ...rest } = settings;
  return { ...rest, homeContent: homeContent(rest.homeContent), heroPhotoUrl: heroPhotoPath ? photoUrl(heroPhotoPath) : null, aboutPhotoUrl: aboutPhotoPath ? photoUrl(aboutPhotoPath) : null };
}

function assertTimezone(timezone: string) {
  try {
    new Intl.DateTimeFormat("es-MX", { timeZone: timezone }).format(new Date());
  } catch {
    throw new AppError("La zona horaria no es válida.", 400, "INVALID_TIMEZONE");
  }
}

function assertLocale(locale: string) {
  try {
    const supported = Intl.DateTimeFormat.supportedLocalesOf([locale]);
    if (!supported.length) throw new Error("unsupported locale");
    new Intl.DateTimeFormat(locale).format(new Date());
  } catch {
    throw new AppError("La configuración regional no es válida.", 400, "INVALID_LOCALE");
  }
}

export async function GET(request: Request) {
  return apiHandler(request, async () => {
    if (!await requireStaff()) {
      throw new AppError("Inicia sesión para continuar.", 401, "UNAUTHORIZED");
    }
    return jsonResponse({ settings: settingsView(await getSalonSettings(undefined, { fresh: true })) });
  });
}

export async function PATCH(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    await requirePermission("settings:write");
    const parsed = schema.safeParse(await readJson(request));
    if (!parsed.success) {
      throw new AppError("Revisa la configuración del salón.", 400, "INVALID_SETTINGS_INPUT", {
        fields: parsed.error.flatten().fieldErrors,
      });
    }
    assertTimezone(parsed.data.timezone);
    assertLocale(parsed.data.locale);
    if (parsed.data.whatsapp && !validWhatsappDigits(parsed.data.whatsapp)) {
      throw new AppError("Escribe el WhatsApp con código de país, por ejemplo +52 33 1234 5678.", 400, "INVALID_WHATSAPP");
    }
    if (parsed.data.depositMode === "PERCENT" && !parsed.data.depositPercent) {
      throw new AppError("Escribe el porcentaje del anticipo, de 1 a 100.", 400, "INVALID_DEPOSIT_RULE");
    }
    if (parsed.data.depositMode === "FIXED" && !parsed.data.depositFixedCents) {
      throw new AppError("Escribe el monto del anticipo.", 400, "INVALID_DEPOSIT_RULE");
    }
    const instagram = parsed.data.instagram ? instagramHandle(parsed.data.instagram) : null;
    const googleReviewsUrl = parsed.data.googleReviewsUrl ? googleLink(parsed.data.googleReviewsUrl) : null;
    if (parsed.data.googleReviewsUrl && !googleReviewsUrl) {
      throw new AppError("Pega el enlace de tu perfil de Google (empieza con https:// y es de Google).", 400, "INVALID_GOOGLE_LINK");
    }
    const googleCalendarId = parsed.data.googleCalendarId ? parsed.data.googleCalendarId.trim() : null;
    if (googleCalendarId && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(googleCalendarId)) {
      throw new AppError("Escribe el correo de tu Google Calendar, por ejemplo blackrococo@gmail.com.", 400, "INVALID_CALENDAR_ID");
    }
    const announcementLink = parsed.data.announcementLink?.trim() || null;
    if (announcementLink && !/^\/[^/\\]/.test(announcementLink) && announcementLink !== "/" && !/^https:\/\/\S+$/.test(announcementLink)) {
      throw new AppError("El enlace del aviso debe empezar con / (una página de tu sitio) o con https://.", 400, "INVALID_ANNOUNCEMENT_LINK");
    }
    const homeText = {
      announcementText: parsed.data.announcementText || null,
      announcementLink,
      announcementUntil: parsed.data.announcementUntil || null,
      instagramFollowers: parsed.data.instagramFollowers ?? null,
      heroTitle: parsed.data.heroTitle || null,
      heroSubtitle: parsed.data.heroSubtitle || null,
      aboutTitle: parsed.data.aboutTitle || null,
      aboutText: parsed.data.aboutText || null,
      googleReviewsUrl,
      googleRating: parsed.data.googleRating == null ? null : Math.round(parsed.data.googleRating * 10) / 10,
      googleReviewCount: parsed.data.googleReviewCount ?? null,
      googleCalendarId,
    };
    if (parsed.data.instagram && !instagram) {
      throw new AppError("Escribe tu usuario de Instagram, por ejemplo blackrococo.gdl.", 400, "INVALID_INSTAGRAM");
    }

    const settings = await withSerializableRetry(async (tx) => {
      await lockSalonConfiguration(tx);
      const current = await getSalonSettings(tx, { fresh: true });
      if (current.timezone !== parsed.data.timezone || current.currency !== parsed.data.currency) {
        const appointmentCount = await tx.appointment.count();
        if (appointmentCount > 0) {
          if (current.timezone !== parsed.data.timezone) {
            throw new AppError(
              "No se puede cambiar la zona horaria después de crear citas. Esto alteraría sus horas históricas.",
              409,
              "TIMEZONE_LOCKED_BY_APPOINTMENTS",
            );
          }
          throw new AppError(
            "No se puede cambiar la moneda después de crear citas. Esto alteraría sus importes históricos.",
            409,
            "CURRENCY_LOCKED_BY_APPOINTMENTS",
          );
        }
      }

      const updated = await tx.salonSettings.upsert({
        where: { id: "primary" },
        create: {
          id: "primary",
          ...parsed.data,
          phone: parsed.data.phone || null,
          whatsapp: formatWhatsapp(parsed.data.whatsapp),
          manualPaymentInstructions: parsed.data.manualPaymentInstructions || null,
          instagram,
          ...homeText,
        },
        update: {
          ...parsed.data,
          phone: parsed.data.phone || null,
          whatsapp: formatWhatsapp(parsed.data.whatsapp),
          manualPaymentInstructions: parsed.data.manualPaymentInstructions || null,
          instagram,
          ...homeText,
        },
      });
      return updated;
    });
    forgetSalonSettings();
    return jsonResponse({ settings: settingsView(settings) });
  });
}
