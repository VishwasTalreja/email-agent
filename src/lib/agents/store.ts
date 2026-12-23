import type { AgentStep, Preferences, ProcessedEmail, RawEmail } from "./types";

export interface ThreadRecord {
  subject: string;
  category: string | null;
  priority: string | null;
  summary: string | null;
  receivedAt: Date;
}

export interface AuditEntry {
  actor: string;
  action: string;
  emailId?: string | null;
  details?: Record<string, unknown>;
}

/**
 * Persistence boundary used by the agents. Implemented by PrismaEmailStore (PostgreSQL)
 * and InMemoryEmailStore (tests / synthetic runs).
 */
export interface EmailStore {
  hasExternalId(externalId: string): Promise<boolean>;
  findByContentHash(hash: string, since: Date, excludeExternalId?: string): Promise<{ id: string; externalId: string } | null>;
  getThreadRecords(threadId: string, beforeExternalId: string): Promise<ThreadRecord[]>;
  /** Insert or update (by externalId) the result of the pipeline. Returns the stored email id. */
  saveResult(result: ProcessedEmail): Promise<string>;
  getPreferences(): Promise<Preferences>;
  getRawEmail(emailId: string): Promise<RawEmail | null>;
  audit(entry: AuditEntry): Promise<void>;
  /** Rate-limit facts for auto-replies. */
  autoReplyStats(input: { externalId: string; threadId: string | null; since: Date }): Promise<{
    sentSince: number;
    threadRepliedSince: boolean;
    emailAlreadyReplied: boolean;
  }>;
  /** True if this Gmail message is a reply the agent (or you, via the app) sent: never reply to it again. */
  isOwnSentReply(externalId: string): Promise<boolean>;
  /** Persist the orchestration trace (emailId null for batch-level steps). */
  saveAgentRuns(emailId: string | null, batchId: string, steps: AgentStep[]): Promise<void>;
}
