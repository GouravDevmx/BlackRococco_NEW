-- Logging out, changing a password or an owner resetting a password now ends
-- sessions that were already issued (they used to stay valid until they expired).
ALTER TABLE "StaffUser" ADD COLUMN "sessionsRevokedAt" TIMESTAMP(3);
ALTER TABLE "Customer" ADD COLUMN "sessionsRevokedAt" TIMESTAMP(3);
