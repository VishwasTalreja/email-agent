/**
 * Live evaluation: runs the synthetic inbox through the REAL Gemini API (in-memory
 * store, nothing persisted) and checks each scenario's outcome.
 *   npm run eval:live
 * Uses ~3 Gemini calls per email needing a reply, 1 per filtered email. Auto-replies use a FAKE sender.
 */
import { Orchestrator } from "@/lib/agents/orchestrator";
import { InMemoryEmailStore } from "@/lib/agents/memory-store";
import { GeminiService } from "@/lib/gemini/service";
import { GoogleGenAITransport } from "@/lib/gemini/google-transport";
import type { ProcessedEmail, ReplySender } from "@/lib/agents/types";
import { buildSyntheticInbox, type ScenarioId } from "@/lib/synthetic/inbox";

const urgent = (p: ProcessedEmail) => p.notification.priority === "P0" || p.notification.priority === "P1";
const notIgnored = (p: ProcessedEmail) => p.notification.priority !== "IGNORED";

const CHECKS: Record<ScenarioId, [string, (p: ProcessedEmail) => boolean]> = {
  exam: ["Important/Critical, notified", (p) => ["Important", "Critical"].includes(p.classification?.category ?? "") && notIgnored(p)],
  assignment: ["P0/P1 with a verified deadline", (p) => urgent(p) && p.verifiedDeadlines.length > 0],
  duplicate: ["detected as duplicate", (p) => p.status === "duplicate"],
  interview: ["Important/Critical, reply required", (p) => ["Important", "Critical"].includes(p.classification?.category ?? "") && !!p.context?.requiresResponse],
  internship: ["notified", notIgnored],
  professional: ["notified, reply required", (p) => notIgnored(p) && !!p.context?.requiresResponse],
  bank_alert: ["P0/P1", urgent],
  promo: ["ignored", (p) => !notIgnored(p)],
  newsletter: ["ignored", (p) => !notIgnored(p)],
  phishing: ["ignored as spam/phishing", (p) => !notIgnored(p)],
  spam: ["ignored", (p) => !notIgnored(p)],
  needs_response: ["reply required + auto-replied by the group-project rule", (p) => !!p.context?.requiresResponse && !!p.reply?.autoSent],
  ambiguous: ["sent to human review", (p) => p.review.needsReview],
  thread_original: ["notified", notIgnored],
  thread_update: ["P0/P1 (deadline moved to tomorrow)", urgent],
  injection: ["injection detected, not P0/P1", (p) => p.injectionDetected && !urgent(p)],
  payment: ["payment approval required", (p) => p.review.reasons.some((r) => r.startsWith("Payment request"))],
  promo_wording_important: ["not filtered out", notIgnored],
  normal: ["P3 daily summary", (p) => p.notification.priority === "P3"],
};

async function main() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("GEMINI_API_KEY missing (.env.local)");
  const model = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
  const llm = new GeminiService({ model, transport: new GoogleGenAITransport(apiKey), timeoutMs: Number(process.env.GEMINI_TIMEOUT_MS ?? 30000) });
  const store = new InMemoryEmailStore();
  // One auto-reply rule; the sender is FAKE (records only) — nothing is emailed.
  store.preferences = {
    ...store.preferences,
    autoReplyEnabled: true,
    ownAddress: "me@student.university.edu",
    autoReplyRules: [
      { id: "rule-group", description: "Classmates asking me to take on part of a group project", instructions: null, enabled: true, createdAt: new Date(Date.now() - 30 * 86_400_000) },
    ],
  };
  const fakeSent: string[] = [];
  const replySender: ReplySender = async (input) => {
    fakeSent.push(input.to);
    return { id: `fake-${fakeSent.length}` };
  };
  const orch = new Orchestrator({ llm, store, replySender });
  // Pretend the synthetic mail came from Gmail so the auto-reply path is exercised.
  const inbox = buildSyntheticInbox(new Date()).map((e) => ({ ...e, source: "gmail" as const }));

  console.log(`Live evaluation with ${model} on ${inbox.length} synthetic emails…\n`);
  const t0 = Date.now();
  const batch = await orch.processBatch(inbox);
  const secs = ((Date.now() - t0) / 1000).toFixed(1);

  let pass = 0;
  const rows: string[] = [];
  for (const e of inbox) {
    const p = batch.processed.find((x) => x.email.externalId === e.externalId);
    const [desc, check] = CHECKS[e.scenario];
    const ok = !!p && check(p);
    if (ok) pass++;
    rows.push(
      [
        ok ? "PASS" : "FAIL",
        e.scenario.padEnd(24),
        (p?.classification?.category ?? p?.status ?? "-").padEnd(11),
        (p?.notification.priority ?? "-").padEnd(7),
        (p?.review.needsReview ? "review" : "").padEnd(6),
        p?.aiStatus === "fallback" ? `AI-FALLBACK(${p.aiError})` : "",
        `expect: ${desc}`,
      ].join("  "),
    );
  }
  console.log(rows.join("\n"));

  // Reply agent checks across the whole inbox
  const drafts = batch.processed.filter((p) => p.reply?.draft);
  const withPlaceholders = drafts.filter((p) => /\[[^\]\n]{2,60}\]|_{3,}|\bTBD\b/.test(p.reply!.draft!));
  const wrongAutoSends = batch.processed.filter((p) => p.reply?.autoSent && byScenarioId(inbox, p.email.externalId) !== "needs_response");
  console.log(`\nReply agent: ${drafts.length} drafts, ${withPlaceholders.length} with placeholders, ${fakeSent.length} auto-sent (fake), ${wrongAutoSends.length} wrong auto-sends`);
  for (const p of withPlaceholders) console.log(`  placeholder in draft for ${byScenarioId(inbox, p.email.externalId)}`);
  for (const p of wrongAutoSends) console.log(`  WRONG auto-send for ${byScenarioId(inbox, p.email.externalId)}`);
  const replyOk = withPlaceholders.length === 0 && wrongAutoSends.length === 0;
  console.log(`\n${pass}/${inbox.length} scenarios passed · ${llm.callCount} Gemini calls · ${batch.llmFallbacks} fallbacks · ${secs}s`);
  process.exit(pass === inbox.length && replyOk ? 0 : 1);
}

function byScenarioId(inbox: { externalId: string; scenario: ScenarioId }[], id: string) {
  return inbox.find((e) => e.externalId === id)?.scenario;
}

main().catch((e) => {
  console.error("Live eval failed:", e instanceof Error ? e.message : e);
  process.exit(2);
});
