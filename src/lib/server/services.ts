import "server-only";
import { getEnv } from "@/lib/env";
import { GeminiService } from "@/lib/gemini/service";
import { GoogleGenAITransport } from "@/lib/gemini/google-transport";
import { prisma } from "@/lib/db/client";
import { PrismaEmailStore } from "@/lib/db/prisma-store";
import { Orchestrator, type BatchResult } from "@/lib/agents/orchestrator";
import { getAuthorizedClient, getConnection } from "@/lib/gmail/oauth";
import { sendReply } from "@/lib/gmail/send";
import type { ReplySender } from "@/lib/agents/types";
import { GmailSource } from "@/lib/gmail/source";


let llm: GeminiService | undefined;

/** The single, shared Gemini service used by every agent. */
export function getLlm(): GeminiService {
  if (!llm) {
    const env = getEnv();
    llm = new GeminiService({
      model: env.GEMINI_MODEL,
      transport: new GoogleGenAITransport(env.GEMINI_API_KEY),
      timeoutMs: env.GEMINI_TIMEOUT_MS,
      maxRetries: env.GEMINI_MAX_RETRIES,
    });
  }
  return llm;
}

export function getStore() {
  return new PrismaEmailStore(prisma);
}

/** Gmail-backed sender, only when the user granted the send scope. Used for rule-matched auto-replies. */
export async function getReplySender(): Promise<ReplySender | undefined> {
  const conn = await getConnection();
  if (!conn?.canSend) return undefined;
  const client = await getAuthorizedClient();
  if (!client) return undefined;
  return (input) => sendReply(client, input);
}

export async function getOrchestrator() {
  return new Orchestrator({ llm: getLlm(), store: getStore(), replySender: await getReplySender() });
}

// Prevent overlapping syncs within this server process.
let running: Promise<BatchResult> | null = null;

export async function syncGmail(): Promise<BatchResult | { error: string }> {
  const client = await getAuthorizedClient();
  if (!client) return { error: "Gmail is not connected." };
  if (running) return running;
  const source = new GmailSource(client, {
    query: `in:inbox newer_than:${getEnv().GMAIL_SYNC_DAYS}d`,
    maxResults: 50,
    skipIds: async (ids) =>
      new Set((await prisma.email.findMany({ where: { externalId: { in: ids } }, select: { externalId: true } })).map((e) => e.externalId)),
  });
  const orchestrator = await getOrchestrator();
  running = orchestrator.syncFrom(source).finally(() => {
    running = null;
  });
  return running;
}

