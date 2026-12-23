import type { LlmService, StructuredRequest } from "@/lib/gemini/service";
import { ClassificationSchema, ContextSchema, ReplyDraftSchema, type Classification, type EmailContext, type ReplyDraft } from "@/lib/agents/types";

export interface ScriptedResponse {
  classify: Classification;
  context?: EmailContext;
  reply?: ReplyDraft;
}

export const DEFAULT_REPLY: ReplyDraft = {
  matchedRuleId: null,
  matchConfidence: 0,
  matchReason: null,
  reply: "Thank you for your email. I will get back to you shortly.\n\nBest regards",
};

/**
 * Mock LLM: returns scripted responses keyed by the email subject found in the prompt.
 * Records every call so tests can assert on prompts and call counts.
 * Responses are validated with the real Zod schemas, like the real service.
 */
export class ScriptedLlm implements LlmService {
  calls: { task: string; subject: string; prompt: string; system: string }[] = [];

  constructor(private readonly responses: Record<string, ScriptedResponse>) {}

  async generateStructured<T>(req: StructuredRequest<T>): Promise<T> {
    // The email block's own header line is the last "Subject:" line in the prompt.
    const subjects = [...req.prompt.matchAll(/^Subject: (.*)$/gm)].map((m) => m[1]);
    const subject = subjects[subjects.length - 1] ?? "";
    this.calls.push({ task: req.task, subject, prompt: req.prompt, system: req.system });
    const r = this.responses[subject];
    if (!r) throw new Error(`No scripted response for subject "${subject}"`);
    if (req.task === "reply") return req.schema.parse(ReplyDraftSchema.parse(r.reply ?? DEFAULT_REPLY));
    const value = req.task === "classify" ? r.classify : r.context;
    if (!value) throw new Error(`No scripted ${req.task} response for "${subject}"`);
    const schema = req.task === "classify" ? ClassificationSchema : ContextSchema;
    return req.schema.parse(schema.parse(value));
  }

  callsFor(subject: string) {
    return this.calls.filter((c) => c.subject === subject);
  }
}

export const ctx = (p: Partial<EmailContext>): EmailContext => ({
  summary: "Summary.",
  requiresResponse: false,
  requiredAction: null,
  actionType: "none",
  urgency: "low",
  deadlines: [],
  sensitivity: { financial: false, academic: false, professional: false, legal: false },
  ambiguous: false,
  ambiguityReason: null,
  threadContext: null,
  ...p,
});

export const cls = (p: Partial<Classification> & Pick<Classification, "category">): Classification => ({
  confidence: 0.9,
  isUrgent: false,
  phishingSuspected: false,
  reasoning: "Test reasoning.",
  signals: [],
  ...p,
});
