import type { HomeContent } from "@/lib/home-content";
export type Role = "OWNER" | "MANAGER" | "RECEPTIONIST" | "TECHNICIAN";

export type AdminSettings = {
  id: string;
  name: string;
  address: string;
  phone: string | null;
  whatsapp: string | null;
  timezone: string;
  currency: string;
  locale: string;
  slotMinutes: number;
  bookingHorizonDays: number;
  minLeadMinutes: number;
  cancellationCutoffHours: number;
  paymentHoldMinutes: number;
  customerLoginCodeMinutes: number;
  manualPaymentInstructions: string | null;
  instagram: string | null;
  depositMode: "NONE" | "PERCENT" | "FIXED";
  depositSmart?: boolean;
  depositSmartMinutes?: number;
  depositPercent: number;
  depositFixedCents: number;
  /** 1.12: cleanup must fit before a specialist's hours end; studio chairs and tables (null = no limit). */
  bufferBeforeClose?: boolean;
  pedicureChairs?: number | null;
  manicureTables?: number | null;
  /** 1.18: home page photos (read-only here; uploaded separately) and text. */
  heroPhotoUrl?: string | null;
  aboutPhotoUrl?: string | null;
  heroTitle?: string | null;
  heroSubtitle?: string | null;
  aboutTitle?: string | null;
  aboutText?: string | null;
  /** 1.18: the Google profile shown on the home page. */
  googleReviewsUrl?: string | null;
  googleRating?: number | null;
  googleReviewCount?: number | null;
  reviewsOpen?: boolean;
  /** 1.18: Google Calendar where confirmed citas appear. */
  googleCalendarId?: string | null;
  /** 1.19: announcement at the top of the site, and Instagram followers. */
  announcementText?: string | null;
  announcementLink?: string | null;
  announcementUntil?: string | null;
  instagramFollowers?: number | null;
  /** 1.20: home page sections, highlights and English texts (always complete when read). */
  homeContent?: HomeContent;
};

/** A main category (Manos, Pies). */
export type AdminCategory = {
  id: string;
  name: string;
  sortOrder: number;
  active: boolean;
  /** Body area: decides what a visit does at the same time (Manos with Pies) or one after another. */
  area?: "HANDS" | "FEET" | "OTHER";
};

/** A subcategory (Gelish, Manicura rusa): not tied to a category. */
export type AdminSubcategory = Omit<AdminCategory, "area">;

export type AdminPhoto = { id: string; url: string; width: number; height: number };

export type AdminService = {
  id: string;
  name: string;
  categoryId: string;
  subcategoryId: string | null;
  description: string | null;
  photos: AdminPhoto[];
  priceCents: number;
  durationMinutes: number;
  sortOrder: number;
  active: boolean;
  technicianIds: string[];
  /** 1.12: cleanup minutes after it (hidden from clients). */
  bufferMinutes?: number;
  /** 1.12: false when it can't run at the same time as another area. */
  parallelOk?: boolean;
  /** 1.12: 1 first (removal), 2 the service, 3 at the end (art). */
  stage?: number;
  rebookDays?: number | null;
  /** 1.12: specialists' own minutes for it, when they differ from the menu. */
  technicianDurations?: Record<string, number>;
};

export type AdminBundle = {
  id: string;
  name: string;
  description: string | null;
  priceCents: number;
  sortOrder: number;
  active: boolean;
  serviceIds: string[];
};

export type ScheduleWindow = {
  id?: string;
  dayOfWeek: number;
  startMinutes: number;
  endMinutes: number;
};

type TimeOff = {
  id: string;
  startAt: string;
  endAt: string;
  reason: string | null;
  active: boolean;
};

export type AdminTechnician = {
  id: string;
  name: string;
  active: boolean;
  services: { serviceId: string }[];
  serviceIds?: string[];
  schedules: ScheduleWindow[];
  timeOff: TimeOff[];
  staffUser?: { id: string; email: string; role: Role; active: boolean } | null;
};

type AppointmentServiceSnapshot = {
  id: string;
  name: string;
  category: string;
  durationMinutes: number;
  priceCents: number;
  depositCents: number;
  /** Booked as part of this bundle (its price is shared by the bundle's services). */
  bundleName?: string | null;
  /** 1.15: extras done with it, as sold; their price comes on top of priceCents. */
  extras?: { id: string; name: string; priceCents: number; minutes: number; wholeVisit: boolean }[];
  extrasPriceCents?: number;
};

type AppointmentItem = {
  id: string;
  position: number;
  startAt: string;
  endAt: string;
  /** 1.12: cleanup after it; the specialist is busy until blockedUntil. */
  bufferMinutes?: number;
  blockedUntil?: string;
  service: AppointmentServiceSnapshot;
  technician: { id: string; name: string };
};

export type AdminAppointment = {
  id: string;
  reference: string;
  status: string;
  paymentStatus: string;
  paymentExpiresAt: string | null;
  startAt: string;
  endAt: string;
  customer: {
    id: string;
    name: string;
    phone: string;
    phoneE164: string | null;
    email: string | null;
    allergies: string | null;
    birthMonth: number | null;
    birthDay: number | null;
    registered: boolean;
    /** 1.17: her anticipo and the optional profile. */
    anticipoPaid?: boolean;
    anticipoCents?: number;
    favoriteDrink?: string | null;
    nailShape?: string | null;
    nailLength?: string | null;
    favoriteColors?: string | null;
    styleNotes?: string | null;
  };
  /** 1.17: confirmed with the anticipo she already had. */
  coveredByAnticipo?: boolean;
  /** 1.26: the one discount of the visit, already taken off the total. outOfDates: moved to a day it isn't good for. */
  discount?: { cents: number; source: string | null; label: string; outOfDates: boolean } | null;
  service: AppointmentServiceSnapshot;
  technician: { id: string; name: string };
  items: AppointmentItem[];
  notes: string | null;
  cancellationReason: string | null;
  cancellationSource: string | null;
  cancelledAt: string | null;
  payment: {
    id: string;
    amountCents: number;
    method: string | null;
    status: string;
    refundedAt: string | null;
  } | null;
  allowedNextStatuses: string[];
  history: {
    fromStatus: string | null;
    toStatus: string;
    actorLabel: string | null;
    reason: string | null;
    createdAt: string;
  }[];
  createdAt: string;
  updatedAt: string;
};

type AvailabilityPlanItem = {
  position: number;
  serviceId: string;
  serviceName: string;
  serviceCategory: string;
  priceCents: number;
  durationMinutes: number;
  depositCents: number;
  technicianId: string;
  technicianName: string;
  startAt: string;
  endAt: string;
  /** 1.15: the extras done with it. */
  extraIds?: string[];
};

export type AvailabilityPlan = {
  id: string;
  startAt: string;
  endAt: string;
  visitDurationMinutes: number;
  totalPriceCents: number;
  totalDepositCents: number;
  items: AvailabilityPlanItem[];
};

/** 1.15: an extra of the menu, ticked only on the booking page (and in Nueva cita). */
export type AdminExtra = {
  id: string;
  name: string;
  description: string | null;
  priceCents: number;
  durationMinutes: number;
  active: boolean;
  sortOrder: number;
  wholeVisit: boolean;
  serviceIds: string[];
};
