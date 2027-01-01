-- After the fresh data is in: the staff logins come back, linked to their specialist if she still exists.
INSERT INTO "StaffUser" SELECT * FROM "keep_staff" WHERE (SELECT "needed" FROM "fresh") AND "technicianId" IS NULL ON CONFLICT DO NOTHING;
UPDATE "keep_staff" SET "technicianId" = NULL WHERE NOT EXISTS (SELECT 1 FROM "Technician" WHERE "id" = "keep_staff"."technicianId");
INSERT INTO "StaffUser" SELECT * FROM "keep_staff" WHERE (SELECT "needed" FROM "fresh") ON CONFLICT DO NOTHING;
INSERT INTO "TestSiteData" ("version") VALUES ('__VERSION__') ON CONFLICT DO NOTHING;
