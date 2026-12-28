import { z } from "zod";

/** 1.15: the extras chosen with one service (each at most once). */
export const extraIdsSchema = z.array(z.string().min(1).max(100)).max(10).optional();

/** The visit the client sees on screen, sent with the quote and the booking so both are bound to it. */
export const expectedVisitSchema = z.object({
  items: z.array(z.object({
    position: z.number().int().min(0).max(5),
    serviceId: z.string().min(1).max(100),
    technicianId: z.string().min(1).max(100),
    startAt: z.string().datetime({ offset: true }),
    bundleId: z.string().min(1).max(100).nullable().optional(),
    extraIds: extraIdsSchema,
  })).min(1).max(6),
});
