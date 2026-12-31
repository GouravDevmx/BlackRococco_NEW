import { z } from "zod";
import { localToday } from "./timezone";
import type { Lang } from "./i18n";

/**
 * 1.25 (GS, 31 Dec): the salon's offers (Navidad, Año Nuevo, primera cita…), shown on the first
 * screen of the home page. Nothing shows until the salon adds one in Admin › Página de inicio, and
 * each one starts and ends by itself on its dates (salon time, both days included).
 */
export const OFFER_KINDS = ["first", "christmas", "newyear", "valentine", "mothers", "birthday", "other"] as const;
export type OfferKind = (typeof OFFER_KINDS)[number];
export const MAX_OFFERS = 6;
/** How many fit on the first screen at the same time (the first ones in the list). */
export const SHOWN_OFFERS = 3;

const pair = (max: number) => z.object({ es: z.string().trim().max(max), en: z.string().trim().max(max) });
const day = z.union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/), z.literal("")]);

export const offerSchema = z.object({
  id: z.string().regex(/^[a-z0-9]{6,24}$/),
  kind: z.enum(OFFER_KINDS),
  active: z.boolean(),
  /** The big words in gold: "15 %", "2 x 1", "Gratis". Optional. */
  value: pair(14),
  title: pair(44),
  /** The condition, in one line. */
  detail: pair(90),
  from: day,
  until: day,
  /** Where the ticket leads: the booking page, one package or one service. */
  target: z.string().regex(/^(booking|(bundle|service):[A-Za-z0-9_-]{1,100})$/),
});
export type Offer = z.infer<typeof offerSchema>;

export type OfferState = "live" | "waiting" | "ended" | "off" | "incomplete";

export function offerState(offer: Offer, today: string): OfferState {
  if (!offer.active) return "off";
  if (!offer.title.es.trim()) return "incomplete";
  if (offer.until && offer.until < today) return "ended";
  if (offer.from && offer.from > today) return "waiting";
  return "live";
}

/** The offers running today, in the salon's order. */
export function liveOffers(offers: Offer[], timezone: string, now = new Date()) {
  const today = localToday(timezone, now);
  return offers.filter((offer) => offerState(offer, today) === "live").slice(0, SHOWN_OFFERS);
}

const side = (value: { es: string; en: string }, lang: Lang) => (lang === "en" && value.en.trim() ? value.en : value.es);

/** One offer as her page shows it. */
export function offerText(offer: Offer, lang: Lang) {
  return { id: offer.id, kind: offer.kind, value: side(offer.value, lang), title: side(offer.title, lang), detail: side(offer.detail, lang), until: offer.until };
}

/** What the team reads in the visit's note, always in Spanish. */
export function offerNote(offer: Offer) {
  return `Oferta: ${[offer.value.es, offer.title.es].filter((part) => part.trim()).join(" ")}${offer.detail.es.trim() ? ` (${offer.detail.es.trim()})` : ""}`;
}

export function offerHref(offer: Offer, booking: string) {
  const [type, id] = offer.target.split(":");
  const query = new URLSearchParams();
  if (type === "bundle") query.set("paquete", id);
  if (type === "service") query.set("service", id);
  query.set("oferta", offer.id);
  return `${booking}?${query}`;
}
