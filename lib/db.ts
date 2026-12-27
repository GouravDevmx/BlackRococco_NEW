import { PrismaClient } from "@prisma/client";
import { withConnectionLimit } from "./db-url";

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };
const url = withConnectionLimit(process.env.DATABASE_URL);
// One client (one pool of connections) per process: Next.js bundles pages and API routes
// separately, and each would otherwise open its own pool to a database a network trip away.
export const db = globalForPrisma.prisma ?? new PrismaClient(url ? { datasources: { db: { url } } } : undefined);
globalForPrisma.prisma = db;
