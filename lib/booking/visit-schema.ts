import { z } from "zod";

/** The visit the client sees on screen, sent with the quote and the booking so both are bound to it. */
export const expectedVisitSchema = z.object({
  layout: z.enum(["SEQUENTIAL", "PARALLEL"]),
  items: z.array(z.object({
    position: z.number().int().min(0).max(5),
    serviceId: z.string().min(1).max(100),
    technicianId: z.string().min(1).max(100),
    startAt: z.string().datetime({ offset: true }),
  })).min(1).max(6),
});
