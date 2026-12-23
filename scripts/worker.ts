/**
 * Background monitor: polls Gmail (read-only) on an interval and runs new mail through
 * the agents, even when the dashboard is closed.
 *   npm run worker            (interval from Preferences.autoSyncMinutes, default 5)
 */
import { PrismaClient } from "@prisma/client";
import { Orchestrator } from "@/lib/agents/orchestrator";
import { PrismaEmailStore } from "@/lib/db/prisma-store";
import { GeminiService } from "@/lib/gemini/service";
import { GoogleGenAITransport } from "@/lib/gemini/google-transport";
import { getAuthorizedClient, getConnection } from "@/lib/gmail/oauth";
import { sendReply } from "@/lib/gmail/send";
import { GmailSource } from "@/lib/gmail/source";
import { getEnv } from "@/lib/env";
import { logger } from "@/lib/logger";

const db = new PrismaClient();

async function tick(orch: (client: NonNullable<Awaited<ReturnType<typeof getAuthorizedClient>>>, canSend: boolean) => Orchestrator) {
  const client = await getAuthorizedClient();
  if (!client) {
    logger.warn("worker.gmail_not_connected");
    return;
  }
  const source = new GmailSource(client, {
    query: `in:inbox newer_than:${getEnv().GMAIL_SYNC_DAYS}d`,
    maxResults: 50,
    skipIds: async (ids) => new Set((await db.email.findMany({ where: { externalId: { in: ids } }, select: { externalId: true } })).map((e) => e.externalId)),
  });
  const r = await orch(client, (await getConnection())?.canSend ?? false).syncFrom(source);
  logger.info("worker.sync", { processed: r.processed.length, duplicates: r.duplicates, fallbacks: r.llmFallbacks, failures: r.failures });
}

async function main() {
  const env = getEnv();
  const llm = new GeminiService({ model: env.GEMINI_MODEL, transport: new GoogleGenAITransport(env.GEMINI_API_KEY), timeoutMs: env.GEMINI_TIMEOUT_MS, maxRetries: env.GEMINI_MAX_RETRIES });
  const store = new PrismaEmailStore(db);
  const orch = (client: NonNullable<Awaited<ReturnType<typeof getAuthorizedClient>>>, canSend: boolean) =>
    new Orchestrator({ llm, store, replySender: canSend ? (input) => sendReply(client, input) : undefined });
  for (;;) {
    try {
      await tick(orch);
    } catch (e) {
      logger.error("worker.tick_failed", { error: e instanceof Error ? e.name : "unknown" });
    }
    const prefs = await db.preference.findUnique({ where: { id: "singleton" } });
    const minutes = Math.max(1, prefs?.autoSyncMinutes || 5);
    await new Promise((r) => setTimeout(r, minutes * 60_000));
  }
}

main();
