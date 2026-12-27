-- 1.14.1: the times a waitlisted client has already seen for her day, so a message goes out only
-- when a new time opens ("¿No ves la hora que quieres?" on a day that still has times).
ALTER TABLE "WaitlistEntry" ADD COLUMN "seenStarts" TEXT[] NOT NULL DEFAULT '{}';
