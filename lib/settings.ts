import type { Prisma, PrismaClient, SalonSettings } from "@prisma/client";
import { db } from "./db";
import { salonEnvironmentDefaults } from "./salon-config";

export type DbWithSettings = PrismaClient | Prisma.TransactionClient;

export function fallbackSettings(): SalonSettings {
  const now = new Date();
  return {
    id: "primary",
    ...salonEnvironmentDefaults(),
    createdAt: now,
    updatedAt: now,
  };
}

export async function getSalonSettings(client: DbWithSettings = db): Promise<SalonSettings> {
  const settings = await client.salonSettings.findUnique({ where: { id: "primary" } });
  return settings ?? fallbackSettings();
}
