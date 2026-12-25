-- BR-04: make notification failures visible to staff.
-- lastAttemptAt: when the worker last tried to send (UTC, like every DateTime column).
-- failureKind: a safe category of the last failure; lastError keeps only a safe reason.
-- Existing rows need no backfill: NULL means "no failure recorded yet" and they keep
-- being claimed exactly as before (status, nextAttemptAt and attempts are unchanged).
ALTER TABLE "NotificationOutbox" ADD COLUMN "lastAttemptAt" TIMESTAMP(3);
ALTER TABLE "NotificationOutbox" ADD COLUMN "failureKind" TEXT;
ALTER TABLE "NotificationOutbox"
  ADD CONSTRAINT "NotificationOutbox_failureKind_check"
  CHECK ("failureKind" IS NULL OR "failureKind" IN ('TEMPORARY', 'RATE_LIMITED', 'TIMEOUT', 'PERMANENT', 'UNCONFIGURED', 'UNCERTAIN', 'EXPIRED'));
