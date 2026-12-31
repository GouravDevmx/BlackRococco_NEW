type PublicAppointmentItem = {
  id: string;
  position: number;
  startAt: string;
  endAt: string;
  service: {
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
  technician: { id: string; name: string };
};

export type PublicAppointment = {
  reference: string;
  status: string;
  paymentStatus: string;
  startAt: string;
  endAt: string;
  totalPriceCents: number;
  totalDepositCents: number;
  /** 1.26: already taken off totalPriceCents. */
  discount?: { cents: number; label: string; labelEn: string } | null;
  /** 1.17: confirmed with the anticipo she already left (nothing to pay now). */
  coveredByAnticipo?: boolean;
  /** The client still has to transfer the deposit, before paymentDueAt. */
  depositDue: boolean;
  /** When the deposit must be paid by, while the visit is waiting for it. */
  paymentDueAt: string | null;
  /** Server clock when this was read, so the page can tell when a deadline passes. */
  serverNow: string;
  service: {
    name: string;
    category: string;
    durationMinutes: number;
    priceCents: number;
    depositCents: number;
  };
  technician: { name: string };
  items: PublicAppointmentItem[];
  customer: { name: string; maskedPhone: string };
  notes: string | null;
  cancellationReason: string | null;
  cancelledAt: string | null;
  canCancel: boolean;
  /** 1.18: after the visit she can leave one review from her cita page. */
  canReview?: boolean;
  googleReviewsUrl?: string | null;
  cancellationCutoffHours: number;
  manualPaymentInstructions: string | null;
  salon: {
    name: string;
    address: string;
    phone: string | null;
    whatsapp: string | null;
    timezone: string;
    locale: string;
    currency: string;
  };
};

export const appointmentStatusLabels: Record<string, string> = {
  PENDING: "Pendiente de depósito",
  CONFIRMED: "Confirmada",
  CHECKED_IN: "Llegó al salón",
  IN_SERVICE: "Servicio en curso",
  COMPLETED: "Completada",
  CANCELLED: "Cancelada",
  NO_SHOW: "No asistió",
};

export const paymentStatusLabels: Record<string, string> = {
  NOT_REQUIRED: "No requiere depósito",
  PENDING: "Depósito pendiente",
  PAID: "Depósito pagado",
  FAILED: "Pago no completado",
  REFUND_PENDING: "Reembolso en proceso",
  REFUNDED: "Reembolsado",
};
