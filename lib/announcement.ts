import { localToday } from "./timezone";

/**
 * 1.19: the announcement line at the top of the site ("Agenda de enero abierta", a holiday
 * date). It shows only while it has text and its end date (salon time, inclusive) has not passed,
 * so an old offer never stays up by mistake.
 */
export function activeAnnouncement(
  settings: { announcementText?: string | null; announcementLink?: string | null; announcementUntil?: string | null; timezone?: string } | null,
  now = new Date(),
) {
  const text = settings?.announcementText?.trim();
  if (!text) return null;
  const until = settings?.announcementUntil;
  if (until && localToday(settings?.timezone || "America/Mexico_City", now) > until) return null;
  return { text, link: settings?.announcementLink?.trim() || null };
}

/** 4200 → "4.2 mil", 950 → "950", 12500 → "12.5 mil" (es-MX). */
export function shortCount(value: number) {
  if (value < 1000) return value.toLocaleString("es-MX");
  const thousands = Math.floor(value / 100) / 10;
  return `${thousands.toLocaleString("es-MX", { maximumFractionDigits: 1 })} mil`;
}
