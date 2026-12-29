import type { Prisma, PrismaClient, SalonSettings } from "@prisma/client";
import { db } from "./db";
import { salonEnvironmentDefaults } from "./salon-config";

export type DbWithSettings = PrismaClient | Prisma.TransactionClient;

/** 1.18: home page photos and text, Google profile and calendar: empty until set in Configuración. */
export function emptyHomeSettings() {
  return {
    heroPhotoPath: null, heroPhotoWidth: null, heroPhotoHeight: null, heroTitle: null, heroSubtitle: null,
    aboutPhotoPath: null, aboutPhotoWidth: null, aboutPhotoHeight: null, aboutTitle: null, aboutText: null,
    googleReviewsUrl: null, googleRating: null, googleReviewCount: null, reviewsOpen: true, googleCalendarId: null,
    announcementText: null, announcementLink: null, announcementUntil: null, instagramFollowers: null,
  homeContent: null,
  };
}

export function fallbackSettings(): SalonSettings {
  const now = new Date();
  return {
    id: "primary",
    ...salonEnvironmentDefaults(),
    bufferBeforeClose: true,
    depositSmart: false,
    depositSmartMinutes: 90,
    pedicureChairs: null,
    manicureTables: null,
    ...emptyHomeSettings(),
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * Settings are read on almost every request. In production they are kept in memory for a few
 * seconds (the database is a network trip away); saving settings forgets the copy at once.
 * Pass `fresh` where the latest row matters (the settings screen and its save).
 */
const SETTINGS_TTL_MS = 15_000;
// On globalThis: Next.js bundles pages and API routes separately, so a module variable would
// give each its own copy and a save in the API would not reach the pages.
const memory = globalThis as unknown as { __salonSettings?: { at: number; value: SalonSettings } | null };
const cacheOn = () => process.env.NODE_ENV === "production" && process.env.SETTINGS_CACHE !== "off";

export async function getSalonSettings(client: DbWithSettings = db, options: { fresh?: boolean } = {}): Promise<SalonSettings> {
  const remembered = memory.__salonSettings;
  if (!options.fresh && cacheOn() && remembered && Date.now() - remembered.at < SETTINGS_TTL_MS) return remembered.value;
  const settings = (await client.salonSettings.findUnique({ where: { id: "primary" } })) ?? fallbackSettings();
  // Only rows read outside a transaction are remembered (a transaction client has no $transaction).
  if (cacheOn() && "$transaction" in client) memory.__salonSettings = { at: Date.now(), value: settings };
  return settings;
}

/** Forget the in-memory copy (after settings change). */
export function forgetSalonSettings() {
  memory.__salonSettings = null;
}
