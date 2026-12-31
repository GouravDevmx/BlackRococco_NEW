import { PrismaClient } from "@prisma/client";
import { whenAwake } from "./db-wake";
import { withConnectionLimit } from "./db-url";
import { isTestSite } from "./stage";

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };
const url = withConnectionLimit(process.env.DATABASE_URL);
// One client (one pool of connections) per process: Next.js bundles pages and API routes
// separately, and each would otherwise open its own pool to a database a network trip away.
function connect(): PrismaClient {
  const client = new PrismaClient(url ? { datasources: { db: { url } } } : undefined);
  if (!isTestSite()) return client;
  return client.$extends({ query: { $allOperations: ({ args, query, operation }) => whenAwake(() => query(args), operation) } }) as unknown as PrismaClient;
}
export const db = globalForPrisma.prisma ?? connect();
globalForPrisma.prisma = db;
