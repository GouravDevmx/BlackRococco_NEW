import { afterAll, describe, expect, it } from "vitest";
import { db } from "../../lib/db";
import { claimDueNotifications } from "../../lib/notifications/service";
import { hasIntegrationDatabase } from "./helpers";

const describeDb = hasIntegrationDatabase() ? describe : describe.skip;
const dedupeKey = "it-session-tz:due";

/**
 * Prisma writes DateTime columns as UTC wall-clock time. Raw SQL that compares
 * them with a JS Date must not depend on the database session time zone: a
 * Railway or local database set to America/Mexico_City once made due
 * notifications look six hours in the future.
 */
describeDb("raw SQL with a non-UTC database session", () => {
  afterAll(async () => {
    await db.notificationOutbox.deleteMany({ where: { dedupeKey } });
  });

  it("claims a notification that is due, with the session in Mexico City time", async () => {
    await db.notificationOutbox.deleteMany({ where: { dedupeKey } });
    const now = new Date();
    await db.notificationOutbox.create({
      data: {
        type: "CUSTOMER_LOGIN_CODE",
        channel: "CONSOLE",
        recipient: "+523312340000",
        message: "due one minute ago",
        dedupeKey,
        nextAttemptAt: new Date(now.getTime() - 60_000),
      },
    });

    const claimed = await db.$transaction(async (tx) => {
      await tx.$executeRawUnsafe("SET LOCAL TIME ZONE 'America/Mexico_City'");
      // What the old query did: compare the column with a timestamptz value.
      const [legacy] = await tx.$queryRawUnsafe<Array<{ due: boolean }>>(
        `SELECT "nextAttemptAt" <= $1::timestamptz AS due FROM "NotificationOutbox" WHERE "dedupeKey" = $2`,
        now.toISOString(),
        dedupeKey,
      );
      expect(legacy.due).toBe(false); // the bug, reproduced
      return claimDueNotifications(tx, now, 100);
    });
    expect(claimed.some((row) => row.dedupeKey === dedupeKey)).toBe(true);
  });

  it("does not claim a notification scheduled for later", async () => {
    await db.notificationOutbox.deleteMany({ where: { dedupeKey } });
    const now = new Date();
    await db.notificationOutbox.create({
      data: {
        type: "CUSTOMER_LOGIN_CODE",
        channel: "CONSOLE",
        recipient: "+523312340000",
        message: "due in an hour",
        dedupeKey,
        nextAttemptAt: new Date(now.getTime() + 60 * 60_000),
      },
    });
    const claimed = await db.$transaction(async (tx) => {
      await tx.$executeRawUnsafe("SET LOCAL TIME ZONE 'America/Mexico_City'");
      return claimDueNotifications(tx, now, 100);
    });
    expect(claimed.some((row) => row.dedupeKey === dedupeKey)).toBe(false);
  });
});
