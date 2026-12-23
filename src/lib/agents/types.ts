import { z } from "zod";

export const CATEGORIES = ["Critical", "Important", "Normal", "Promotional", "Spam"] as const;
export type Category = (typeof CATEGORIES)[number];

export const PRIORITIES = ["P0", "P1", "P2", "P3", "IGNORED"] as const;
export type Priority = (typeof PRIORITIES)[number];

/** A raw email as delivered by a mail source (Gmail or the synthetic inbox). */
export interface RawEmail {
  externalId: string;
  source: "gmail" | "synthetic";
  threadId?: string | null;
  fromName?: string | null;
  fromAddress: string;
  to?: string | null;
  subject: string;
  bodyText: string;
  receivedAt: Date;
  link?: string | null;
  /** RFC 2822 Message-ID header (for threading replies). */
  messageIdHeader?: string | null;
  attachmentNames?: string[];
  /** Earlier messages in the same thread (oldest first), if known. */
  threadHistory?: ThreadMessage[];
  /** Raw headers useful for security checks (Reply-To, Authentication-Results...). */
  headers?: Record<string, string>;
}

export interface ThreadMessage {
  fromAddress: string;
  subject: string;
  snippet: string;
  sentByUser: boolean;
  receivedAt: Date;
}

/** Email after extraction by the Monitoring Agent. */
export interface ExtractedEmail extends RawEmail {
  contentHash: string;
  /** Body with URLs neutralised and length capped — safe to send to the LLM. */
  safeBody: string;
  urls: string[];
  snippet: string;
}

// ---------- Structured LLM outputs (validated with Zod) ----------

export const ClassificationSchema = z.object({
  category: z.enum(CATEGORIES),
  confidence: z.number().min(0).max(1),
  isUrgent: z.boolean(),
  phishingSuspected: z.boolean(),
  reasoning: z.string().max(1500),
  signals: z.array(z.string().max(300)).max(15),
});
export type Classification = z.infer<typeof ClassificationSchema>;

export const DeadlineSchema = z.object({
  description: z.string().max(400),
  /** ISO 8601 date/time if the email states one explicitly, otherwise null. */
  date: z.string().nullable(),
  /** Exact quote from the email that states this deadline. */
  evidence: z.string().max(600),
});
export type Deadline = z.infer<typeof DeadlineSchema>;

export const ACTION_TYPES = ["reply", "pay", "submit", "attend", "verify", "review", "read", "none"] as const;

export const ContextSchema = z.object({
  summary: z.string().max(1500),
  requiresResponse: z.boolean(),
  requiredAction: z.string().max(600).nullable(),
  actionType: z.enum(ACTION_TYPES),
  urgency: z.enum(["low", "medium", "high"]),
  deadlines: z.array(DeadlineSchema).max(10),
  sensitivity: z.object({
    financial: z.boolean(),
    academic: z.boolean(),
    professional: z.boolean(),
    legal: z.boolean(),
  }),
  ambiguous: z.boolean(),
  ambiguityReason: z.string().max(600).nullable(),
  threadContext: z.string().max(800).nullable(),
});
export type EmailContext = z.infer<typeof ContextSchema>;

// ---------- Agent handoff results ----------

export interface FilterDecision {
  ignore: boolean;
  reason: string;
  /** True when the safety net rescued an email the classifier called promotional/spam. */
  rescued: boolean;
}

export interface ReviewDecision {
  needsReview: boolean;
  reasons: string[];
}

export interface NotificationPayload {
  sender: string;
  subject: string;
  priority: Priority;
  summary: string;
  reason: string;
  requiredAction: string | null;
  requiresResponse: boolean;
  deadline: string | null;
  link: string | null;
  needsReview: boolean;
}

export interface NotificationDecision {
  priority: Priority;
  delivery: "immediate" | "digest" | "daily_summary" | "none";
  payload: NotificationPayload | null;
}

export interface AutoReplyRule {
  id: string;
  description: string;
  instructions: string | null;
  enabled: boolean;
  createdAt: Date;
}

export interface Preferences {
  p2Delivery: "immediate" | "digest";
  vipSenders: string[];
  mutedSenders: string[];
  autoReplyEnabled: boolean;
  autoReplyRules: AutoReplyRule[];
  /** The connected Gmail address (never auto-reply to yourself). */
  ownAddress: string | null;
}

export const DEFAULT_PREFERENCES: Preferences = {
  p2Delivery: "immediate",
  vipSenders: [],
  mutedSenders: [],
  autoReplyEnabled: false,
  autoReplyRules: [],
  ownAddress: null,
};

/** Structured output of the Reply agent (Gemini). */
export const ReplyDraftSchema = z.object({
  /** id of the auto-reply rule this email clearly matches, or null. */
  matchedRuleId: z.string().max(100).nullable(),
  matchConfidence: z.number().min(0).max(1),
  matchReason: z.string().max(600).nullable(),
  /** Complete, ready-to-send reply text with no placeholders. */
  reply: z.string().max(4000),
});
export type ReplyDraft = z.infer<typeof ReplyDraftSchema>;

/** What happened with the reply for one email. */
export interface ReplyOutcome {
  draft: string | null;
  matchedRuleId: string | null;
  autoSent: boolean;
  gmailMessageId?: string;
  /** Explanation shown to the user: why it was auto-sent, or why auto-send was blocked. */
  note: string | null;
}

/** Sends an email reply (Gmail in production, fake in tests). */
export type ReplySender = (input: {
  to: string;
  subject: string;
  body: string;
  inReplyTo?: string | null;
  threadId?: string | null;
}) => Promise<{ id: string }>;

export const AGENTS = ["orchestrator", "monitoring", "classification", "filtering", "context", "human_review", "notification", "reply"] as const;
export type AgentName = (typeof AGENTS)[number];

/** One step of the orchestration trace. Metadata only, never email content. */
export interface AgentStep {
  agent: AgentName;
  status: "ok" | "fallback" | "skipped" | "error";
  outcome: string;
  durationMs: number;
}

export interface ProcessedEmail {
  email: ExtractedEmail;
  status: "processed" | "duplicate" | "failed";
  duplicateOfExternalId?: string;
  classification: Classification | null;
  context: EmailContext | null;
  filter: FilterDecision | null;
  review: ReviewDecision;
  notification: NotificationDecision;
  injectionDetected: boolean;
  aiStatus: "ok" | "fallback" | "skipped";
  aiError?: string;
  verifiedDeadlines: Deadline[];
  reply: ReplyOutcome | null;
  trace: AgentStep[];
}
