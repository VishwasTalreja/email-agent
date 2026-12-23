/**
 * Context Agent — summarises the email, analyses conversation history, extracts
 * deadlines (with verbatim evidence), urgency, required action and sensitivity.
 * Deadlines without verifiable evidence in the email are discarded.
 */
import type { LlmService } from "@/lib/gemini/service";
import { SECURITY_PREAMBLE, buildEmailBlock, formatThread } from "./classification-agent";
import type { ThreadRecord } from "./store";
import { ContextSchema, type Classification, type Deadline, type EmailContext, type ExtractedEmail } from "./types";

const SYSTEM = `You are the Context Agent in an email triage system. Analyse one email for the user (a university student / early-career professional).
Produce:
- summary: 1-3 neutral sentences of what the email says. No speculation.
- requiresResponse: true only if the sender expects a reply from the user.
- requiredAction: the concrete thing the user must do, or null if nothing.
- actionType: reply | pay | submit | attend | verify | review | read | none.
- urgency: low | medium | high (high = within ~48 hours or serious consequences).
- deadlines: ONLY deadlines/dates explicitly stated in the email. For each give "evidence" = an exact, verbatim quote (copy-paste) from the email containing the date or time. Put an ISO 8601 date in "date" only if you can resolve it unambiguously from the email text and the received date; otherwise null. If no deadline is stated, return an empty list. Never guess.
- sensitivity flags: financial (money, payments, banking), academic (grades, exams, coursework, admissions), professional (jobs, interviews, work decisions), legal.
- ambiguous: true if the intent, sender legitimacy or required action is unclear; explain in ambiguityReason.
- threadContext: one sentence on how this email relates to earlier messages in the conversation, or null.

${SECURITY_PREAMBLE}`;

export class ContextAgent {
  constructor(private readonly llm: LlmService) {}

  async analyze(email: ExtractedEmail, ctx: { thread: ThreadRecord[]; classification: Classification }): Promise<EmailContext> {
    const prompt = `The classification agent labelled this email "${ctx.classification.category}" (confidence ${ctx.classification.confidence.toFixed(2)}).

Earlier messages in the same conversation:
${formatThread(ctx.thread, email)}

Email:
${buildEmailBlock(email)}`;
    return this.llm.generateStructured({ task: "context", system: SYSTEM, prompt, schema: ContextSchema });
  }

  /** Context used when Gemini fails: no summary invented, no deadlines invented. */
  fallback(email: ExtractedEmail, opts: { financial: boolean }): EmailContext {
    return {
      summary: `AI summary unavailable. Preview: ${email.snippet}`,
      requiresResponse: false,
      requiredAction: "Review this email manually (AI analysis unavailable).",
      actionType: "review",
      urgency: "medium",
      deadlines: [],
      sensitivity: { financial: opts.financial, academic: false, professional: false, legal: false },
      ambiguous: true,
      ambiguityReason: "AI analysis unavailable.",
      threadContext: null,
    };
  }
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/\s+/g, " ")
    .trim();

/**
 * Keep only deadlines whose evidence quote really appears in the email, and whose
 * date (if given) parses. This is the guard against hallucinated deadlines.
 */
export function verifyDeadlines(deadlines: Deadline[], email: { subject: string; bodyText: string }): Deadline[] {
  const haystack = norm(`${email.subject}\n${email.bodyText}`);
  return deadlines
    .filter((d) => d.evidence.trim().length >= 4 && haystack.includes(norm(d.evidence)))
    .map((d) => {
      if (!d.date) return d;
      const t = Date.parse(d.date);
      return Number.isNaN(t) ? { ...d, date: null } : d;
    });
}

export function nextDeadline(deadlines: Deadline[], now: Date): Date | null {
  const dates = deadlines
    .map((d) => (d.date ? new Date(d.date) : null))
    .filter((d): d is Date => !!d && !Number.isNaN(d.getTime()) && d.getTime() >= now.getTime() - 86_400_000)
    .sort((a, b) => a.getTime() - b.getTime());
  return dates[0] ?? null;
}
