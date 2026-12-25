export type Role = "OWNER" | "MANAGER" | "RECEPTIONIST" | "TECHNICIAN";
export type VisitLayout = "SEQUENTIAL" | "PARALLEL";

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
  waitlistOfferMinutes: number;
  customerLoginCodeMinutes: number;
  loyaltyEarnEveryCents: number;
  loyaltyRedemptionCents: number;
  loyaltyMinimumRedeemPoints: number;
  allowNegativeInventory: boolean;
  manualPaymentInstructions: string | null;
};

export type AdminService = {
  id: string;
  name: string;
  category: string;
  description: string | null;
  imageUrl: string | null;
  priceCents: number;
  durationMinutes: number;
  depositCents: number;
  sortOrder: number;
  active: boolean;
  technicianIds: string[];
};

export type ScheduleWindow = {
  id?: string;
  dayOfWeek: number;
  startMinutes: number;
  endMinutes: number;
};

export type TimeOff = {
  id: string;
  startAt: string;
  endAt: string;
  reason: string | null;
  active: boolean;
};

export type AdminTechnician = {
  id: string;
  name: string;
  bio: string | null;
  active: boolean;
  services: { serviceId: string }[];
  serviceIds?: string[];
  schedules: ScheduleWindow[];
  timeOff: TimeOff[];
  staffUser?: { id: string; email: string; role: Role; active: boolean } | null;
};

export type AppointmentServiceSnapshot = {
  id: string;
  name: string;
  category: string;
  durationMinutes: number;
  priceCents: number;
  depositCents: number;
};

export type AppointmentItem = {
  id: string;
  position: number;
  startAt: string;
  endAt: string;
  service: AppointmentServiceSnapshot;
  technician: { id: string; name: string };
};

export type AdminAppointment = {
  id: string;
  reference: string;
  status: string;
  paymentStatus: string;
  paymentExpiresAt: string | null;
  layout: VisitLayout;
  startAt: string;
  endAt: string;
  customer: {
    id: string;
    name: string;
    phone: string;
    phoneE164: string | null;
    email: string | null;
    allergies: string | null;
    drink: string | null;
    birthMonth: number | null;
    birthDay: number | null;
    registered: boolean;
  };
  photos: { id: string; imageUrl: string; caption: string | null; createdAt: string }[];
  /** Backward-compatible visit summary. Use items for scheduling and display. */
  service: AppointmentServiceSnapshot;
  technician: { id: string; name: string };
  items: AppointmentItem[];
  totals: {
    priceCents: number;
    discountCents: number;
    depositCents: number;
    durationMinutes: number;
  };
  loyaltyPointsRedeemed: number;
  loyaltyPointsEarned: number;
  notes: string | null;
  referenceImageUrl: string | null;
  cancellationReason: string | null;
  cancellationSource: string | null;
  cancelledAt: string | null;
  payment: {
    id: string;
    provider: string;
    amountCents: number;
    method: string;
    status: string;
    providerStatus: string | null;
    checkoutUrl: string | null;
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

export type AvailabilityPlanItem = {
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
};

export type AvailabilityPlan = {
  id: string;
  layout: VisitLayout;
  startAt: string;
  endAt: string;
  visitDurationMinutes: number;
  totalPriceCents: number;
  totalDepositCents: number;
  items: AvailabilityPlanItem[];
};
