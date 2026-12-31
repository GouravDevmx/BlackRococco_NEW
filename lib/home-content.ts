import { z } from "zod";
import type { Lang } from "@/lib/i18n";

/**
 * 1.20 (GS, 28 Dec 18:21): the home page, edited from Admin › Página de inicio section by
 * section, in Spanish and English. Stored as one JSON value on SalonSettings.homeContent and
 * always read through `homeContent()`, which fills anything missing with the defaults below,
 * so an empty value is simply the standard page.
 *
 * The Spanish hero title/subtitle, the story and the announcement stay in their own columns
 * (heroTitle, heroSubtitle, aboutTitle, aboutText, announcementText); their English versions
 * live here.
 */

const short = (max: number) => z.string().trim().max(max);
export const textPair = (max: number) => z.object({ es: short(max), en: short(max) });
export type TextPair = { es: string; en: string };

const highlight = z.object({ value: short(16), label: textPair(70) });
const titled = (titleMax: number, textMax: number) => z.object({ title: textPair(titleMax), text: textPair(textMax) });

export const SECTION_KEYS = ["promos", "services", "craft", "steps", "why", "work", "reviews", "groups", "faq", "visit"] as const;
export type SectionKey = (typeof SECTION_KEYS)[number];

export const homeContentSchema = z.object({
  english: z.object({
    heroTitle: short(90),
    heroSubtitle: short(220),
    aboutTitle: short(90),
    aboutText: short(1200),
    announcementText: short(120),
  }),
  highlights: z.array(highlight).max(4),
  showGoogleRating: z.boolean(),
  facts: z.array(textPair(70)).max(4),
  craftTitle: textPair(60),
  craftNote: textPair(160),
  promosTitle: textPair(60),
  promosNote: textPair(160),
  servicesTitle: textPair(60),
  servicesNote: textPair(160),
  stepsTitle: textPair(60),
  steps: z.array(titled(50, 160)).max(4),
  pillars: z.array(titled(50, 220)).max(4),
  groupsTitle: textPair(60),
  groupsText: textPair(320),
  groupsCta: textPair(40),
  reviewsTitle: textPair(60),
  reviewsInvite: textPair(200),
  sections: z.object(Object.fromEntries(SECTION_KEYS.map((key) => [key, z.boolean()])) as Record<SectionKey, z.ZodBoolean>),
});

export type HomeContent = z.infer<typeof homeContentSchema>;

/** The standard page (also what Admin shows before the salon changes anything). */
export const DEFAULT_HOME: HomeContent = {
  english: {
    heroTitle: "Flawless nails that last for weeks",
    heroSubtitle: "Russian dry manicure, gel polish and spa pedicures in Guadalajara. Never rushed, by appointment only.",
    aboutTitle: "A small studio, on purpose",
    aboutText:
      "We book few appointments a day so every client gets our full attention for her whole service. Before we start, we agree on shape, length and shade with you, and we use the Russian dry technique for a clean finish that lasts.",
    announcementText: "",
  },
  // GS's own figures and wording (28 Dec): edit them in Admin › Página de inicio.
  highlights: [
    { value: "4,000+", label: { es: "clientas satisfechas", en: "happy clients" } },
    { value: "", label: { es: "El estudio favorito de turistas y profesionales", en: "A favorite of travelers and professionals" } },
  ],
  showGoogleRating: true,
  facts: [
    { es: "Instrumental esterilizado en cada cita", en: "Sterilized tools at every appointment" },
    { es: "Ves el precio final antes de reservar", en: "You see the final price before you book" },
    { es: "Cancelas en línea", en: "Cancel online" },
  ],
  craftTitle: { es: "Así se construye tu gelish", en: "How your gel manicure is built" },
  craftNote: { es: "Tres capas finas sobre tu uña, una por una. Por eso se ve natural.", en: "Three thin layers over your own nail, one at a time. That is why it looks natural." },
  promosTitle: { es: "Paquetes y promociones", en: "Packages and offers" },
  promosNote: { es: "Manos y pies al mismo tiempo, con dos especialistas: pagas menos y terminas antes.", en: "Hands and feet at the same time, with two specialists: pay less and finish sooner." },
  servicesTitle: { es: "Servicios y precios", en: "Services and prices" },
  servicesNote: { es: "Toca un servicio para ver qué incluye. Reserva cuando estés lista.", en: "Tap a service to see what's included. Book when you're ready." },
  stepsTitle: { es: "Tu cita en tres pasos", en: "Your appointment in three steps" },
  steps: [
    { title: { es: "Elige servicio y horario", en: "Choose a service and time" }, text: { es: "Ves los horarios libres en tiempo real y el precio total.", en: "See open times live, with the total price." } },
    { title: { es: "Deja tu nombre y WhatsApp", en: "Leave your name and WhatsApp" }, text: { es: "Sin cuenta ni contraseña. Ves el total exacto antes de reservar.", en: "No account or password. You see the exact total before you book." } },
    { title: { es: "Llega y relájate", en: "Arrive and relax" }, text: { es: "Te enviamos la confirmación y un recordatorio un día antes.", en: "We send your confirmation and a reminder the day before." } },
  ],
  pillars: [
    { title: { es: "Higiene de clínica", en: "Clinic-level hygiene" }, text: { es: "Instrumental esterilizado y limas nuevas en cada cita.", en: "Sterilized tools and new files at every appointment." } },
    { title: { es: "Técnica rusa en seco", en: "Russian dry technique" }, text: { es: "Cutícula limpia con fresa de precisión y un esmaltado más fino que dura.", en: "A clean cuticle with a precision drill, and a thinner polish that lasts." } },
    { title: { es: "Sin prisas", en: "Never rushed" }, text: { es: "Pocas citas al día: tu especialista te dedica el servicio completo.", en: "Few appointments a day: your specialist is all yours for the whole service." } },
    { title: { es: "Puntual y a tu medida", en: "On time, made for you" }, text: { es: "Empezamos a tiempo y definimos contigo forma, largo y tono.", en: "We start on time and agree on shape, length and shade with you." } },
  ],
  groupsTitle: { es: "Eventos, empresas y regalos", en: "Events, companies and gifts" },
  groupsText: {
    es: "Atendemos grupos para novias, despedidas y eventos de empresa, y preparamos tarjetas de regalo. Escríbenos con la fecha y cuántas personas son, y te enviamos una propuesta.",
    en: "We host bridal parties, celebrations and company events, and prepare gift cards. Message us with the date and the number of guests and we'll send you a proposal.",
  },
  groupsCta: { es: "Pedir propuesta por WhatsApp", en: "Ask for a proposal on WhatsApp" },
  reviewsTitle: { es: "Lo que dicen nuestras clientas", en: "What our clients say" },
  reviewsInvite: { es: "¿Nos visitaste? Cuéntanos cómo te fue; tu opinión ayuda a otras clientas, también a quienes nos visitan de fuera.", en: "Visited us? Tell us how it went; your review helps other clients, including visitors from abroad." },
  sections: { promos: true, services: true, craft: true, steps: true, why: true, work: true, reviews: true, groups: true, faq: true, visit: true },
};

/** Stored value (any shape, maybe from an older version) → a complete HomeContent. */
export function homeContent(stored: unknown): HomeContent {
  const base = structuredClone(DEFAULT_HOME);
  if (!stored || typeof stored !== "object") return base;
  const value = stored as Record<string, unknown>;
  const merged: Record<string, unknown> = { ...base };
  for (const key of Object.keys(base) as (keyof HomeContent)[]) {
    if (!(key in value)) continue;
    const candidate = homeContentSchema.shape[key].safeParse(
      key === "english" || key === "sections" ? { ...(base[key] as object), ...(value[key] as object) } : value[key],
    );
    if (candidate.success) merged[key] = candidate.data;
  }
  return merged as HomeContent;
}

/** One side of a pair, falling back to Spanish when the English is empty. */
export function say(pair: TextPair, lang: Lang) {
  return lang === "en" && pair.en.trim() ? pair.en : pair.es;
}
