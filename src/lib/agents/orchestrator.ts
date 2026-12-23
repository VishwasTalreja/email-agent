/**
 * Central Orchestrator — coordinates the agents for every email:
 *
 *   Monitoring → (dedupe) → security scan → Classification → Filtering
 *        → Context (only if not filtered) → Human Review → Notification → persist + audit
 *
 * Each handoff passes Zod-validated structured data. Every agent step is recorded as
 * an AgentStep (agent, status, outcome, duration) so the dashboard can show the
 * orchestration trace. Gemini failures degrade to a conservative rule-based path that
 * always routes the email to human review, so a failure can never silently drop mail.
 */
import { randomBytes } from "node:crypto";
import { logger } from "@/lib/logger";
import { GeminiError, type LlmService } from "@/lib/gemini/service";
import { detectPromptInjection, heuristicSignals } from "@/lib/security/sanitize";
import { ClassificationAgent } from "./classification-agent";
import { ContextAgent, nextDeadline, verifyDeadlines } from "./context-agent";
import { FilteringAgent, senderMatches } from "./filtering-agent";
import { HumanReviewAgent } from "./human-review-agent";
import { MonitoringAgent, type MailSource } from "./monitoring-agent";
import { NotificationAgent } from "./notification-agent";
import { ReplyAgent, autoSendBlock, describeRule, replyEligibility } from "./reply-agent";
import type { EmailStore } from "./store";
import type { AgentName, AgentStep, Classification, EmailContext, ProcessedEmail, RawEmail, ReplyOutcome, ReplySender } from "./types";

export interface BatchResult {
  batchId: string;
  received: number;
  processed: ProcessedEmail[];
  skippedAlreadyProcessed: number;
  duplicates: number;
  failures: number;
  llmFallbacks: number;
}

export class Tracer {
  steps: AgentStep[] = [];
  private t = Date.now();
  /** Record a step that ended now; duration measured since the previous step. */
  step(agent: AgentName, status: AgentStep["status"], outcome: string) {
    const now = Date.now();
    this.steps.push({ agent, status, outcome: outcome.slice(0, 300), durationMs: now - this.t });
    this.t = now;
  }
  reset() {
    this.t = Date.now();
  }
}

export class Orchestrator {
  readonly monitoring: MonitoringAgent;
  readonly classification: ClassificationAgent;
  readonly context: ContextAgent;
  readonly filtering = new FilteringAgent();
  readonly review = new HumanReviewAgent();
  readonly notification = new NotificationAgent();
  readonly replyAgent: ReplyAgent;

  constructor(
    private readonly deps: {
      llm: LlmService;
      store: EmailStore;
      now?: () => Date;
      /** Present only when Gmail send permission is granted. Used solely for auto-replies matching user rules. */
      replySender?: ReplySender;
    },
  ) {
    this.monitoring = new MonitoringAgent(deps.store);
    this.classification = new ClassificationAgent(deps.llm);
    this.context = new ContextAgent(deps.llm);
    this.replyAgent = new ReplyAgent(deps.llm);
  }

  private now() {
    return this.deps.now ? this.deps.now() : new Date();
  }

  async syncFrom(source: MailSource): Promise<BatchResult> {
    const batchId = newBatchId();
    const started = Date.now();
    let raws: RawEmail[];
    try {
      raws = await source.fetchRecent();
    } catch (err) {
      await this.deps.store.saveAgentRuns(null, batchId, [
        { agent: "monitoring", status: "error", outcome: "Could not fetch mail from Gmail", durationMs: Date.now() - started },
      ]);
      throw err;
    }
    await this.deps.store.saveAgentRuns(null, batchId, [
      { agent: "monitoring", status: "ok", outcome: `Fetched ${raws.length} new message(s) from Gmail`, durationMs: Date.now() - started },
    ]);
    return this.processBatch(raws, batchId);
  }

  async processBatch(raws: RawEmail[], batchId = newBatchId()): Promise<BatchResult> {
    const started = Date.now();
    const result: BatchResult = { batchId, received: raws.length, processed: [], skippedAlreadyProcessed: 0, duplicates: 0, failures: 0, llmFallbacks: 0 };
    // Oldest first so thread history and duplicate detection see earlier mail first.
    const ordered = this.monitoring.dedupeBatch(raws).sort((a, b) => a.receivedAt.getTime() - b.receivedAt.getTime());
    for (const raw of ordered) {
      try {
        const r = await this.processOne(raw, { batchId });
        if (!r) {
          result.skippedAlreadyProcessed++;
          continue;
        }
        result.processed.push(r);
        if (r.status === "duplicate") result.duplicates++;
        if (r.aiStatus === "fallback") result.llmFallbacks++;
      } catch (err) {
        result.failures++;
        logger.error("orchestrator.email_failed", { externalId: raw.externalId, error: err instanceof Error ? err.name : "unknown" });
        await this.deps.store.audit({ actor: "system", action: "email.processing_failed", details: { externalId: raw.externalId } });
      }
    }
    const summary = {
      received: raws.length,
      processed: result.processed.length,
      skipped: result.skippedAlreadyProcessed,
      duplicates: result.duplicates,
      fallbacks: result.llmFallbacks,
      failures: result.failures,
    };
    await this.deps.store.saveAgentRuns(null, batchId, [
      {
        agent: "orchestrator",
        status: result.failures ? "error" : result.llmFallbacks ? "fallback" : "ok",
        outcome: `Batch complete: ${summary.processed} analysed, ${summary.duplicates} duplicate(s), ${summary.skipped} already seen, ${summary.fallbacks} AI fallback(s), ${summary.failures} failure(s)`,
        durationMs: Date.now() - started,
      },
    ]);
    await this.deps.store.audit({ actor: "agent:orchestrator", action: "sync.completed", details: { batchId, ...summary } });
    return result;
  }

  private async runReplyAgent(i: ReplyAgentInput): Promise<ReplyOutcome | null> {
    const rules = i.preferences.autoReplyRules.filter((r) => r.enabled);
    const elig = replyEligibility({
      email: i.email,
      ignored: i.filter.ignore,
      aiAvailable: i.aiStatus === "ok",
      phishing: i.classification.phishingSuspected || i.heuristics.phishing.length > 0,
      injectionDetected: i.injection,
      ownSentReply: await this.deps.store.isOwnSentReply(i.email.externalId),
    });
    if (!elig.eligible) {
      i.trace.step("reply", "skipped", elig.reason);
      return { draft: null, matchedRuleId: null, autoSent: false, note: `No reply drafted: ${elig.reason}.` };
    }

    let draft;
    try {
      draft = await this.replyAgent.draft(i.email, { context: i.context, classification: i.classification, rules });
    } catch (err) {
      const kind = err instanceof GeminiError ? err.kind : "unknown";
      i.trace.step("reply", "fallback", `Gemini unavailable (${kind}) — no draft; write your reply on the email page`);
      return { draft: null, matchedRuleId: null, autoSent: false, note: "Gemini was unavailable, so no draft was written. Write your reply below or click Re-analyse." };
    }
    const rule = rules.find((r) => r.id === draft.matchedRuleId);
    if (!rule) {
      i.trace.step("reply", "ok", "Draft reply ready — no auto-reply rule matched, waiting for you to click Send");
      return { draft: draft.reply, matchedRuleId: null, autoSent: false, note: rules.length && i.preferences.autoReplyEnabled ? "None of your auto-reply rules matched, so this draft waits for you to send it." : null };
    }

    const stats = await this.deps.store.autoReplyStats({
      externalId: i.email.externalId,
      threadId: i.email.threadId ?? null,
      since: new Date(i.now.getTime() - 86_400_000),
    });
    let block = autoSendBlock({
      email: i.email,
      rule,
      draft,
      enabled: i.preferences.autoReplyEnabled,
      canSend: !!this.deps.replySender,
      context: i.context,
      classification: i.classification,
      heuristics: i.heuristics,
      stats,
      now: i.now,
    });
    const label = `"${describeRule(rule)}"`;
    if (!block && this.deps.replySender) {
      try {
        const sent = await this.deps.replySender({
          to: i.email.fromAddress, // never Reply-To
          subject: i.email.subject,
          body: draft.reply,
          inReplyTo: i.email.messageIdHeader,
          threadId: i.email.threadId,
        });
        i.trace.step("reply", "ok", `Auto-reply SENT to ${i.email.fromAddress} (rule ${label})`);
        return { draft: draft.reply, matchedRuleId: rule.id, autoSent: true, gmailMessageId: sent.id, note: `Auto-replied: matched your rule ${label}. ${draft.matchReason ?? ""}`.trim() };
      } catch (err) {
        const status = (err as { status?: number; response?: { status?: number } })?.response?.status ?? (err as { status?: number })?.status;
        logger.error("reply.auto_send_failed", { httpStatus: status });
        block = `Sending failed${status ? ` (HTTP ${status})` : ""}`;
      }
    }
    i.trace.step("reply", "ok", `Draft ready — matched rule ${label} but not auto-sent: ${block}`);
    return { draft: draft.reply, matchedRuleId: rule.id, autoSent: false, note: `Matched your rule ${label} but was not sent automatically: ${block}.` };
  }

  /** Process one email. Returns null if it was already processed (unless reprocess=true). */
  async processOne(raw: RawEmail, opts: { reprocess?: boolean; batchId?: string } = {}): Promise<ProcessedEmail | null> {
    const store = this.deps.store;
    const now = this.now();
    const trace = new Tracer();
    const batchId = opts.batchId ?? newBatchId();

    // 1. Monitoring Agent: extract + dedupe
    const email = this.monitoring.extract(raw);
    const dup = await this.monitoring.checkDuplicate(email, opts);
    if (dup.kind === "already_processed") return null;

    const injection = detectPromptInjection(email.subject, email.bodyText);
    const heuristics = heuristicSignals({ ...email, urls: email.urls });
    const preferences = await store.getPreferences();

    if (dup.kind === "duplicate_content") {
      trace.step("monitoring", "skipped", "Duplicate of an earlier email: no AI calls, no notification");
      const result: ProcessedEmail = {
        email,
        status: "duplicate",
        duplicateOfExternalId: dup.ofExternalId,
        classification: null,
        context: null,
        filter: null,
        review: { needsReview: false, reasons: [] },
        notification: { priority: "IGNORED", delivery: "none", payload: null },
        injectionDetected: injection.detected,
        aiStatus: "skipped",
        verifiedDeadlines: [],
        reply: null,
        trace: trace.steps,
      };
      const id = await store.saveResult(result);
      await store.saveAgentRuns(id, batchId, trace.steps);
      await store.audit({ actor: "agent:monitoring", action: "email.duplicate_skipped", emailId: id, details: { duplicateOf: dup.ofId } });
      return result;
    }

    const thread = email.threadId ? await store.getThreadRecords(email.threadId, email.externalId) : [];
    const isVip = senderMatches(preferences.vipSenders, email.fromAddress);
    const securityNotes = [
      injection.detected ? "prompt-injection text found" : null,
      heuristics.phishing.length ? `${heuristics.phishing.length} phishing indicator(s)` : null,
      email.urls.length ? `${email.urls.length} link(s) defanged` : null,
      email.attachmentNames?.length ? `${email.attachmentNames.length} attachment(s) not opened` : null,
    ].filter(Boolean);
    trace.step(
      "monitoring",
      "ok",
      `New email extracted${thread.length || email.threadHistory?.length ? `, ${thread.length + (email.threadHistory?.length ?? 0)} earlier message(s) in thread` : ""}${securityNotes.length ? `; ${securityNotes.join(", ")}` : ""}`,
    );

    // 2. Classification Agent (Gemini, fallback to rules)
    let aiStatus: "ok" | "fallback" = "ok";
    let aiError: string | undefined;
    let classification: Classification;
    try {
      classification = await this.classification.classify(email, { thread, injectionDetected: injection.detected, heuristics, isVip });
      trace.step("classification", "ok", `${classification.category} (confidence ${classification.confidence.toFixed(2)})${classification.isUrgent ? ", urgent" : ""}${classification.phishingSuspected ? ", phishing suspected" : ""}`);
    } catch (err) {
      aiStatus = "fallback";
      aiError = err instanceof GeminiError ? err.kind : "unknown";
      classification = this.classification.fallback(heuristics);
      trace.step("classification", "fallback", `Gemini unavailable (${aiError}); rule-based estimate: ${classification.category}`);
      logger.warn("orchestrator.classification_fallback", { externalId: email.externalId, kind: aiError });
    }
    if (injection.detected) {
      // Injected instructions may have influenced the model: do not trust its confidence.
      classification = {
        ...classification,
        confidence: Math.min(classification.confidence, 0.5),
        signals: [...classification.signals, "prompt-injection text detected"].slice(0, 15),
      };
    }

    // 3. Filtering Agent
    const filter = this.filtering.decide({ classification, heuristics, fromAddress: email.fromAddress, preferences });
    trace.step("filtering", filter.ignore ? "skipped" : "ok", filter.ignore ? `Filtered out: ${filter.reason}` : filter.rescued ? `Rescued: ${filter.reason}` : "Passed: needs analysis");

    // 4. Context Agent (skipped for filtered mail to save API calls)
    let context: EmailContext | null = null;
    if (filter.ignore) {
      trace.step("context", "skipped", "Not needed for filtered email (saved a Gemini call)");
    } else if (aiStatus === "fallback") {
      context = this.context.fallback(email, { financial: heuristics.financial });
      trace.step("context", "fallback", "Skipped AI analysis because Gemini is unavailable; no summary or deadlines invented");
    } else {
      try {
        context = await this.context.analyze(email, { thread, classification });
      } catch (err) {
        aiStatus = "fallback";
        aiError = err instanceof GeminiError ? err.kind : "unknown";
        context = this.context.fallback(email, { financial: heuristics.financial });
        logger.warn("orchestrator.context_fallback", { externalId: email.externalId, kind: aiError });
      }
    }
    const verifiedDeadlines = context ? verifyDeadlines(context.deadlines, email) : [];
    const dropped = context ? context.deadlines.length - verifiedDeadlines.length : 0;
    if (dropped > 0) logger.warn("orchestrator.deadline_dropped", { externalId: email.externalId, dropped });
    if (context && !filter.ignore && aiStatus === "ok") {
      trace.step(
        "context",
        "ok",
        [
          context.requiresResponse ? "reply needed" : "no reply needed",
          `action: ${context.actionType}`,
          `urgency ${context.urgency}`,
          `${verifiedDeadlines.length} verified deadline(s)${dropped ? ` (${dropped} unverifiable dropped)` : ""}`,
        ]
          .filter(Boolean)
          .join(", "),
      );
    } else if (context && aiStatus === "fallback" && trace.steps.at(-1)?.agent !== "context") {
      trace.step("context", "fallback", `Gemini unavailable (${aiError}); no summary or deadlines invented`);
    }
    const next = nextDeadline(verifiedDeadlines, now);

    // 5. Human Review Agent
    const review = this.review.decide({ classification, context, filter, heuristics, injectionDetected: injection.detected, aiStatus });
    trace.step("human_review", review.needsReview ? "ok" : "skipped", review.needsReview ? `Referred to you: ${review.reasons.join(" ")}` : "No human decision needed");

    // 6. Reply Agent: draft a ready-to-send reply; auto-send only if a user rule matches and every safety check passes
    const reply = await this.runReplyAgent({ email, classification, context, filter, review, heuristics, injection: injection.detected, aiStatus, preferences, now, trace });

    // 7. Notification Agent
    const notification = this.notification.decide({
      email,
      classification,
      context,
      filter,
      review,
      injectionDetected: injection.detected,
      deadlines: verifiedDeadlines,
      nextDeadline: next,
      preferences,
      now,
    });
    trace.step(
      "notification",
      notification.delivery === "none" ? "skipped" : "ok",
      notification.delivery === "none" ? "No notification (ignored)" : `${notification.priority} → ${notification.delivery.replace("_", " ")}`,
    );

    const result: ProcessedEmail = {
      email,
      status: "processed",
      classification,
      context,
      filter,
      review,
      notification,
      injectionDetected: injection.detected,
      aiStatus,
      aiError,
      verifiedDeadlines,
      reply,
      trace: trace.steps,
    };
    if (reply?.autoSent && notification.payload) notification.payload.reason += " Auto-replied using your rule.";

    const id = await store.saveResult(result);
    await store.saveAgentRuns(id, batchId, trace.steps);
    await store.audit({
      actor: "agent:orchestrator",
      action: opts.reprocess ? "email.reprocessed" : "email.processed",
      emailId: id,
      details: {
        category: classification.category,
        priority: notification.priority,
        delivery: notification.delivery,
        needsReview: review.needsReview,
        injectionDetected: injection.detected,
        aiStatus,
      },
    });
    return result;
  }
}

export type ReplyAgentInput = {
  email: ProcessedEmail["email"];
  classification: Classification;
  context: EmailContext | null;
  filter: NonNullable<ProcessedEmail["filter"]>;
  review: ProcessedEmail["review"];
  heuristics: ReturnType<typeof heuristicSignals>;
  injection: boolean;
  aiStatus: "ok" | "fallback";
  preferences: Awaited<ReturnType<EmailStore["getPreferences"]>>;
  now: Date;
  trace: Tracer;
};

function newBatchId() {
  return randomBytes(4).toString("hex");
}
