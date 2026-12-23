import type { AuditEntry, EmailStore, ThreadRecord } from "./store";
import { DEFAULT_PREFERENCES, type AgentStep, type Preferences, type ProcessedEmail, type RawEmail } from "./types";

/** In-memory EmailStore used by tests and offline simulation. */
export class InMemoryEmailStore implements EmailStore {
  records = new Map<string, { id: string; result: ProcessedEmail; raw: RawEmail }>();
  notifications: { emailId: string; priority: string; delivery: string; title: string }[] = [];
  auditLog: AuditEntry[] = [];
  agentRuns: (AgentStep & { emailId: string | null; batchId: string })[] = [];
  sentReplies: { externalId: string; gmailMessageId?: string; threadId: string | null; to: string; body: string; at: Date }[] = [];
  preferences: Preferences = { ...DEFAULT_PREFERENCES };
  private seq = 0;

  byExternalId(externalId: string) {
    return this.records.get(externalId)?.result;
  }

  async hasExternalId(externalId: string) {
    return this.records.has(externalId);
  }

  async findByContentHash(hash: string, since: Date, excludeExternalId?: string) {
    for (const r of this.records.values()) {
      if (
        r.result.email.contentHash === hash &&
        r.result.status !== "duplicate" &&
        r.result.email.externalId !== excludeExternalId &&
        r.result.email.receivedAt >= since
      ) {
        return { id: r.id, externalId: r.result.email.externalId };
      }
    }
    return null;
  }

  async getThreadRecords(threadId: string, beforeExternalId: string): Promise<ThreadRecord[]> {
    return [...this.records.values()]
      .filter((r) => r.result.email.threadId === threadId && r.result.email.externalId !== beforeExternalId && r.result.status === "processed")
      .map((r) => ({
        subject: r.result.email.subject,
        category: r.result.classification?.category ?? null,
        priority: r.result.notification.priority,
        summary: r.result.context?.summary ?? null,
        receivedAt: r.result.email.receivedAt,
      }));
  }

  async saveResult(result: ProcessedEmail) {
    const existing = this.records.get(result.email.externalId);
    const id = existing?.id ?? `mem_${++this.seq}`;
    this.records.set(result.email.externalId, { id, result, raw: result.email });
    if (result.reply?.autoSent) {
      this.sentReplies.push({ externalId: result.email.externalId, gmailMessageId: result.reply.gmailMessageId, threadId: result.email.threadId ?? null, to: result.email.fromAddress, body: result.reply.draft ?? "", at: new Date() });
    }
    if (result.notification.payload && result.notification.delivery !== "none") {
      this.notifications.push({
        emailId: id,
        priority: result.notification.priority,
        delivery: result.notification.delivery,
        title: result.notification.payload.subject,
      });
    }
    return id;
  }

  async getPreferences() {
    return this.preferences;
  }

  async getRawEmail(emailId: string) {
    for (const r of this.records.values()) if (r.id === emailId) return r.raw;
    return null;
  }

  async audit(entry: AuditEntry) {
    this.auditLog.push(entry);
  }

  async autoReplyStats(input: { externalId: string; threadId: string | null; since: Date }) {
    const recent = this.sentReplies.filter((r) => r.at >= input.since);
    return {
      sentSince: recent.length,
      threadRepliedSince: !!input.threadId && recent.some((r) => r.threadId === input.threadId),
      emailAlreadyReplied: this.sentReplies.some((r) => r.externalId === input.externalId),
    };
  }

  async isOwnSentReply(externalId: string) {
    return this.sentReplies.some((r) => r.gmailMessageId === externalId);
  }

  async saveAgentRuns(emailId: string | null, batchId: string, steps: AgentStep[]) {
    for (const s of steps) this.agentRuns.push({ ...s, emailId, batchId });
  }
}
