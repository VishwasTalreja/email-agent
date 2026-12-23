import type { Prisma, PrismaClient } from "@prisma/client";
import type { AuditEntry, EmailStore, ThreadRecord } from "@/lib/agents/store";
import { DEFAULT_PREFERENCES, type AgentStep, type Preferences, type ProcessedEmail, type RawEmail } from "@/lib/agents/types";

/** PostgreSQL-backed EmailStore (Prisma). */
export class PrismaEmailStore implements EmailStore {
  constructor(private readonly db: PrismaClient) {}

  async hasExternalId(externalId: string) {
    return (await this.db.email.count({ where: { externalId } })) > 0;
  }

  async findByContentHash(hash: string, since: Date, excludeExternalId?: string) {
    return this.db.email.findFirst({
      where: {
        contentHash: hash,
        status: { not: "duplicate" },
        receivedAt: { gte: since },
        ...(excludeExternalId ? { externalId: { not: excludeExternalId } } : {}),
      },
      select: { id: true, externalId: true },
      orderBy: { receivedAt: "asc" },
    });
  }

  async getThreadRecords(threadId: string, beforeExternalId: string): Promise<ThreadRecord[]> {
    const rows = await this.db.email.findMany({
      where: { threadId, externalId: { not: beforeExternalId }, status: "processed" },
      orderBy: { receivedAt: "asc" },
      take: 10,
      select: { subject: true, category: true, priority: true, summary: true, receivedAt: true },
    });
    return rows;
  }

  async saveResult(r: ProcessedEmail): Promise<string> {
    const e = r.email;
    const c = r.classification;
    const x = r.context;
    const data = {
      source: e.source,
      threadId: e.threadId ?? null,
      contentHash: e.contentHash,
      fromName: e.fromName ?? null,
      fromAddress: e.fromAddress,
      to: e.to ?? null,
      subject: e.subject,
      snippet: e.snippet,
      bodyText: e.bodyText,
      receivedAt: e.receivedAt,
      link: e.link ?? null,
      messageIdHeader: e.messageIdHeader ?? null,
      attachmentNames: e.attachmentNames ?? [],
      linkCount: e.urls.length,
      status: r.status,
      duplicateOfId: null as string | null,
      category: c?.category ?? null,
      confidence: c?.confidence ?? null,
      priority: r.notification.priority,
      isUrgent: c?.isUrgent ?? false,
      phishingSuspected: c?.phishingSuspected ?? false,
      injectionDetected: r.injectionDetected,
      ignored: r.status === "duplicate" || (r.filter?.ignore ?? false),
      ignoreReason: r.status === "duplicate" ? "Duplicate of an earlier email" : r.filter?.ignore ? r.filter.reason : null,
      summary: x?.summary ?? null,
      reason: r.notification.payload?.reason ?? (c ? `${c.category}: ${c.reasoning}` : null),
      requiredAction: x?.requiredAction ?? null,
      actionType: x?.actionType ?? null,
      requiresResponse: x?.requiresResponse ?? false,
      suggestedReply: r.reply?.draft ?? null,
      suggestedReplyStatus: r.reply?.autoSent ? "auto_sent" : r.reply?.draft ? "pending_approval" : null,
      replySentAt: r.reply?.autoSent ? new Date() : null,
      replyGmailId: r.reply?.gmailMessageId ?? null,
      autoReplyRuleId: r.reply?.matchedRuleId ?? null,
      replyNote: r.reply?.note ?? null,
      deadlines: r.verifiedDeadlines as unknown as Prisma.InputJsonValue,
      nextDeadline: nextDate(r),
      signals: c?.signals ?? [],
      aiStatus: r.aiStatus,
      aiError: r.aiError ?? null,
      needsReview: r.review.needsReview,
      reviewReasons: r.review.reasons,
      // Reprocessing resets review state, since the analysis changed.
      reviewed: false,
      reviewedAt: null,
    };
    if (r.status === "duplicate" && r.duplicateOfExternalId) {
      const orig = await this.db.email.findUnique({ where: { externalId: r.duplicateOfExternalId }, select: { id: true } });
      data.duplicateOfId = orig?.id ?? null;
    }

    // Re-analysis must not reset a reply the user already sent.
    const prior = await this.db.email.findUnique({ where: { externalId: e.externalId }, select: { replySentAt: true } });
    const { suggestedReply, suggestedReplyStatus, replySentAt, replyGmailId, autoReplyRuleId, replyNote, ...rest } = data;
    const replyFields = { suggestedReply, suggestedReplyStatus, replySentAt, replyGmailId, autoReplyRuleId, replyNote };
    const saved = await this.db.email.upsert({
      where: { externalId: e.externalId },
      create: { externalId: e.externalId, ...data },
      update: prior?.replySentAt ? rest : { ...rest, ...replyFields },
      select: { id: true },
    });

    if (r.reply?.autoSent && r.reply.matchedRuleId) {
      await this.db.autoReplyRule.updateMany({ where: { id: r.reply.matchedRuleId }, data: { sentCount: { increment: 1 } } });
    }

    if (r.notification.payload && r.notification.delivery !== "none") {
      await this.db.notification.deleteMany({ where: { emailId: saved.id } });
      await this.db.notification.create({
        data: {
          emailId: saved.id,
          priority: r.notification.priority,
          delivery: r.notification.delivery,
          title: r.notification.payload.subject,
          payload: r.notification.payload as unknown as Prisma.InputJsonValue,
        },
      });
    }
    return saved.id;
  }

  async getPreferences(): Promise<Preferences> {
    const [p, rules, token] = await Promise.all([
      this.db.preference.findUnique({ where: { id: "singleton" } }),
      this.db.autoReplyRule.findMany({ orderBy: { createdAt: "asc" } }),
      this.db.oAuthToken.findUnique({ where: { id: "gmail" }, select: { email: true } }),
    ]);
    const base = p
      ? { p2Delivery: (p.p2Delivery === "digest" ? "digest" : "immediate") as Preferences["p2Delivery"], vipSenders: p.vipSenders, mutedSenders: p.mutedSenders, autoReplyEnabled: p.autoReplyEnabled }
      : { ...DEFAULT_PREFERENCES };
    return {
      ...base,
      autoReplyRules: rules.map((r) => ({ id: r.id, description: r.description, instructions: r.instructions, enabled: r.enabled, createdAt: r.createdAt })),
      ownAddress: token?.email ?? null,
    };
  }

  async isOwnSentReply(externalId: string) {
    return (await this.db.email.count({ where: { replyGmailId: externalId } })) > 0;
  }

  async autoReplyStats(input: { externalId: string; threadId: string | null; since: Date }) {
    const [sentSince, inThread, self] = await Promise.all([
      this.db.email.count({ where: { suggestedReplyStatus: "auto_sent", replySentAt: { gte: input.since } } }),
      input.threadId
        ? this.db.email.count({ where: { threadId: input.threadId, suggestedReplyStatus: "auto_sent", replySentAt: { gte: input.since } } })
        : Promise.resolve(0),
      this.db.email.findUnique({ where: { externalId: input.externalId }, select: { replySentAt: true } }),
    ]);
    return { sentSince, threadRepliedSince: inThread > 0, emailAlreadyReplied: !!self?.replySentAt };
  }

  async getRawEmail(emailId: string): Promise<RawEmail | null> {
    const e = await this.db.email.findUnique({ where: { id: emailId } });
    if (!e) return null;
    return {
      externalId: e.externalId,
      source: e.source === "gmail" ? "gmail" : "synthetic",
      threadId: e.threadId,
      fromName: e.fromName,
      fromAddress: e.fromAddress,
      to: e.to,
      subject: e.subject,
      bodyText: e.bodyText,
      receivedAt: e.receivedAt,
      link: e.link,
      messageIdHeader: e.messageIdHeader,
      attachmentNames: e.attachmentNames,
    };
  }

  async saveAgentRuns(emailId: string | null, batchId: string, steps: AgentStep[]) {
    if (!steps.length) return;
    if (emailId) await this.db.agentRun.deleteMany({ where: { emailId } }); // keep the latest trace per email
    await this.db.agentRun.createMany({
      data: steps.map((s) => ({ emailId, batchId, agent: s.agent, status: s.status, outcome: s.outcome, durationMs: s.durationMs })),
    });
  }

  async audit(entry: AuditEntry) {
    await this.db.auditLog.create({
      data: {
        actor: entry.actor,
        action: entry.action,
        emailId: entry.emailId ?? null,
        details: (entry.details ?? {}) as Prisma.InputJsonValue,
      },
    });
  }
}

function nextDate(r: ProcessedEmail): Date | null {
  const now = Date.now() - 86_400_000;
  const dates = r.verifiedDeadlines
    .map((d) => (d.date ? new Date(d.date) : null))
    .filter((d): d is Date => !!d && !Number.isNaN(d.getTime()) && d.getTime() >= now)
    .sort((a, b) => a.getTime() - b.getTime());
  return dates[0] ?? null;
}
