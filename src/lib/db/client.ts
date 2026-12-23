import "server-only";
import { createRequire } from "node:module";
import path from "node:path";
import { PrismaClient } from "@prisma/client";

type Client = PrismaClient;
const globalForPrisma = globalThis as unknown as { prisma?: Client };

/** Models the current code expects. If a client lacks one, it was generated from an older schema. */
const REQUIRED_MODELS = ["email", "agentRun", "autoReplyRule", "notification", "auditLog", "preference", "oAuthToken"];

function isCurrent(client: unknown): client is Client {
  return !!client && REQUIRED_MODELS.every((m) => m in (client as object));
}

/**
 * Development only: after `prisma db push` / `prisma generate` the dev server still has the
 * OLD generated client module in Node's require cache, so even `new PrismaClient()` lacks new
 * models ("Cannot read properties of undefined (reading 'findMany')"). Evict the generated
 * JavaScript (not the native engine, which is schema-independent) and load it fresh.
 */
function loadFreshClientClass(): typeof PrismaClient | null {
  try {
    const req = createRequire(path.join(process.cwd(), "package.json"));
    for (const key of Object.keys(req.cache)) {
      if (/[\\/](\.prisma[\\/]client|@prisma[\\/]client)[\\/].*\.js$/i.test(key)) delete req.cache[key];
    }
    return (req("@prisma/client") as { PrismaClient: typeof PrismaClient }).PrismaClient;
  } catch {
    return null;
  }
}

function create(): Client {
  const stale = globalForPrisma.prisma;
  if (stale) void stale.$disconnect().catch(() => {});
  const initial: Client = new PrismaClient({ log: ["error"] });
  let client: Client = initial;
  if (!isCurrent(initial) && process.env.NODE_ENV !== "production") {
    const Fresh = loadFreshClientClass();
    if (Fresh) {
      const fresh = new Fresh({ log: ["error"] });
      if (isCurrent(fresh)) {
        void (initial as { $disconnect(): Promise<void> }).$disconnect().catch(() => {});
        client = fresh;
      }
    }
  }
  if (!isCurrent(client)) {
    console.error("[db] Prisma client is out of date with prisma/schema.prisma — run `npx prisma generate` and restart the dev server.");
  }
  return client;
}

/**
 * Cached on globalThis in development so hot reloads don't open new connections;
 * replaced automatically when the schema has changed since it was cached.
 */
export const prisma: Client = isCurrent(globalForPrisma.prisma) ? globalForPrisma.prisma : create();

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;
