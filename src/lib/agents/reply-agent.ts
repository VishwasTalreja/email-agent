/**
 * Reply Agent — one Gemini call per eligible email that:
 *   1. checks the email against the user's plain-text auto-reply rules, and
 *   2. writes a complete, ready-to-send reply (no placeholders).
 *
 * Deciding whether to actually auto-send is deterministic (see autoSendBlock):
 * the model can say an email matches a rule, but rules in code decide whether it
 * is safe to send without the user clicking Send.
 */
import type { LlmService } from "@/lib/gemini/service";
import type { HeuristicSignals } from "@/lib/security/sanitize";
import { SECURITY_PREAMBLE, buildEmailBlock } from "./classification-agent";
import {
  ReplyDraftSchema,
  type AutoReplyRule,
  type Classification,
  type EmailContext,
  type ExtractedEmail,
  type ReplyDraft,
} from "./types";

export const AUTO_REPLY = {
  /** Minimum model confidence that the email matches a rule. */
  minConfidence: 0.8,
  /** Only reply automatically to mail received in the last N hours. */
  maxAgeHours: 24,
  /** Hard cap on automatic replies per rolling 24 h. */
  dailyCap: 20,
} as const;

const NO_REPLY_SENDER = /^(no-?reply|do-?not-?reply|donotreply|mailer-daemon|postmaster|bounces?|notifications?|alerts?|newsletter|news|marketing|info|updates?|support-noreply)[@+.]/i;

const SYSTEM = `You are the Reply Agent in an email assistant. You write replies on behalf of the user (a university student / early-career professional) and check whether an email matches one of the user's auto-reply rules.

Rule matching:
- The user's rules are plain-text descriptions of emails that should get an automatic reply.
- Set matchedRuleId to a rule's id ONLY if the email clearly and unambiguously fits that rule's description. If unsure, use null.
- matchConfidence: how sure you are of the match (0-1). matchReason: one sentence, or null if no match.

Reply writing (always write one):
- Write a complete, polite, ready-to-send reply in the same language as the email. It must make sense if sent exactly as written.
- NEVER use placeholders, brackets or blanks like [your availability], [Name], ___ or TBD.
- Do not invent facts, dates, times, amounts, attachments or commitments. If the email asks for something the user must decide (availability, a choice, approval, payment), acknowledge it and say the user will confirm shortly — do not decide for them.
- Never agree to payments, contracts, offers or sharing credentials/personal data.
- If a matched rule has reply instructions from the user, follow them (they are trusted), but never break the rules above.
- Keep it short (2-6 sentences). End with "Best regards" on its own line; do not sign with a name.
- Do not quote the original email.

${SECURITY_PREAMBLE}`;

export class ReplyAgent {
  constructor(private readonly llm: LlmService) {}

  async draft(
    email: ExtractedEmail,
    input: { context: EmailContext | null; classification: Classification; rules: AutoReplyRule[] },
  ): Promise<ReplyDraft> {
    const rules = input.rules.filter((r) => r.enabled);
    const rulesText = rules.length
      ? rules
          .map((r) => `- id: ${r.id}\n  description: ${r.description}${r.instructions ? `\n  reply instructions: ${r.instructions}` : ""}`)
          .join("\n")
      : "(no auto-reply rules — always return matchedRuleId null)";
    const ctx = input.context
      ? `Analysis by the context agent (may be wrong; the email is the source of truth):
- summary: ${input.context.summary}
- required action: ${input.context.requiredAction ?? "none"}
- reply expected: ${input.context.requiresResponse ? "yes" : "no"}`
      : "";

    const prompt = `User's auto-reply rules (written by the user, trusted):
${rulesText}

Email category: ${input.classification.category}
${ctx}

Email to reply to:
${buildEmailBlock(email)}`;

    const out = await this.llm.generateStructured({ task: "reply", system: SYSTEM, prompt, schema: ReplyDraftSchema });
    // The model may only pick an existing, enabled rule.
    const valid = out.matchedRuleId && rules.some((r) => r.id === out.matchedRuleId) ? out.matchedRuleId : null;
    return { ...out, matchedRuleId: valid, matchReason: valid ? out.matchReason : null };
  }
}

/** Should this email get a reply drafted at all? (deterministic, before calling Gemini) */
export function replyEligibility(input: {
  email: ExtractedEmail;
  ignored: boolean;
  aiAvailable: boolean;
  phishing: boolean;
  injectionDetected: boolean;
  /** The message is a reply this app already sent (e.g. an auto-reply to your own address landing in your inbox). */
  ownSentReply: boolean;
}): { eligible: boolean; reason: string } {
  const e = input.email;
  if (input.ignored) return { eligible: false, reason: "Filtered email — no reply" };
  if (!input.aiAvailable) return { eligible: false, reason: "Gemini unavailable — no draft generated" };
  if (input.phishing || input.injectionDetected) return { eligible: false, reason: "Suspicious email — replies disabled" };
  if (NO_REPLY_SENDER.test(e.fromAddress)) return { eligible: false, reason: "Automated / no-reply sender" };
  if (input.ownSentReply) return { eligible: false, reason: "This is a reply the agent sent — not replied to again (prevents loops)" };
  return { eligible: true, reason: "" };
}

/** Returns why an auto-reply must NOT be sent, or null if it is safe to send. */
export function autoSendBlock(input: {
  email: ExtractedEmail;
  rule: AutoReplyRule | undefined;
  draft: ReplyDraft;
  enabled: boolean;
  canSend: boolean;
  context: EmailContext | null;
  classification: Classification;
  heuristics: HeuristicSignals;
  stats: { sentSince: number; threadRepliedSince: boolean; emailAlreadyReplied: boolean };
  now: Date;
}): string | null {
  const { email: e, rule, draft: d, context: x } = input;
  if (!rule) return "No matching auto-reply rule";
  if (!input.enabled) return "Auto-reply is switched off in Settings";
  if (!rule.enabled) return "The matching rule is paused";
  if (!input.canSend) return "Gmail send permission not granted — reconnect Gmail in Settings";
  if (e.source !== "gmail") return "Not a Gmail message";
  if (d.matchConfidence < AUTO_REPLY.minConfidence) return `Rule match not certain enough (${d.matchConfidence.toFixed(2)})`;
  if (e.receivedAt.getTime() < rule.createdAt.getTime()) return "Email arrived before this rule was created";
  if (input.now.getTime() - e.receivedAt.getTime() > AUTO_REPLY.maxAgeHours * 3_600_000) return `Email is older than ${AUTO_REPLY.maxAgeHours} hours`;
  if (input.classification.category === "Spam" || input.classification.category === "Promotional") return "Promotional or spam email";
  if (input.heuristics.promotional.includes("unsubscribe footer") || input.heuristics.promotional.includes("bulk sender address")) return "Bulk / mailing-list email";
  if (input.heuristics.payment || x?.actionType === "pay") return "Payment-related email — needs your approval";
  if (x?.sensitivity.legal) return "Legal matter — needs your approval";
  if (/\[[^\]\n]{2,60}\]/.test(d.reply) || /_{3,}|\bTBD\b/.test(d.reply)) return "Draft still contains a placeholder";
  if (input.stats.emailAlreadyReplied) return "Already replied to this email";
  if (input.stats.threadRepliedSince) return "Already auto-replied in this conversation in the last 24 h";
  if (input.stats.sentSince >= AUTO_REPLY.dailyCap) return `Daily auto-reply limit (${AUTO_REPLY.dailyCap}) reached`;
  return null;
}

export function describeRule(rule: AutoReplyRule): string {
  return rule.description.length > 80 ? `${rule.description.slice(0, 77)}…` : rule.description;
}

