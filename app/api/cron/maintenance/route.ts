import {
  cleanupExpiredReservations,
  EXPIRY_CLEANUP_BATCH_SIZE,
} from "@/lib/booking/slot-policy";
import { AppError } from "@/lib/errors";
import { cleanupCustomerAuthChallenges } from "@/lib/customer-auth";
import { apiHandler, jsonResponse } from "@/lib/http";
import {
  enqueueCancellationNotifications,
  enqueueUpcomingReminders,
  processNotificationOutbox,
} from "@/lib/notifications/service";
import { pruneRateLimits } from "@/lib/rate-limit";
import { safeEqualText } from "@/lib/security";
import { withSerializableRetry } from "@/lib/transaction";

const MAX_EXPIRY_BATCHES_PER_RUN = 10;

function authorize(request: Request) {
  const secret = process.env.CRON_SECRET;
  const authorization = request.headers.get("authorization") || "";
  if (!secret || !safeEqualText(authorization, `Bearer ${secret}`)) {
    throw new AppError("No autorizado.", 401, "UNAUTHORIZED");
  }
}

async function maintenance(request: Request) {
  return apiHandler(request, async () => {
    authorize(request);

    let deletedHolds = 0;
    let expiredAppointments = 0;
    let batches = 0;
    let finalBatchSize = 0;
    const cancelledAppointmentIds: string[] = [];

    do {
      const cleanup = await withSerializableRetry((tx) => cleanupExpiredReservations(tx));
      batches += 1;
      deletedHolds += cleanup.deletedHolds;
      expiredAppointments += cleanup.expiredAppointments;
      finalBatchSize = cleanup.expiredAppointments;
      cancelledAppointmentIds.push(...cleanup.cancelledAppointmentIds);
    } while (
      finalBatchSize === EXPIRY_CLEANUP_BATCH_SIZE &&
      batches < MAX_EXPIRY_BATCHES_PER_RUN
    );

    const backlogMayRemain =
      batches === MAX_EXPIRY_BATCHES_PER_RUN &&
      finalBatchSize === EXPIRY_CLEANUP_BATCH_SIZE;

    const [expiredNotifications, reminders, rateLimits, authChallenges] = await Promise.all([
      enqueueCancellationNotifications(cancelledAppointmentIds),
      enqueueUpcomingReminders(),
      pruneRateLimits(),
      cleanupCustomerAuthChallenges(),
    ]);
    const notifications = await processNotificationOutbox(50);
    return jsonResponse({
      cleanup: {
        deletedHolds,
        expiredAppointments,
        batches,
        backlogMayRemain,
      },
      expiredNotifications,
      reminders,
      authChallenges,
      notifications,
      rateLimits: rateLimits.count,
    });
  });
}

// GET supports managed cron services; POST is preferable for custom schedulers.
export const GET = maintenance;
export const POST = maintenance;
