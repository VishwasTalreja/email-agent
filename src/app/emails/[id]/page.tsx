import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { connection } from "next/server";
import { prisma } from "@/lib/db/client";
import { defangUrls, extractUrls } from "@/lib/security/sanitize";
import { CategoryBadge, Flag, PriorityBadge } from "@/components/badges";
import { EmailActions, ReplyComposer } from "@/components/email-actions";
import { AgentTrace } from "@/components/agent-trace";
import { getConnection } from "@/lib/gmail/oauth";
import { formatDateTime, relativeTime } from "@/components/format";
import type { Deadline } from "@/lib/agents/types";

export default function EmailPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<div className="h-96 animate-pulse rounded-lg bg-slate-100" />}>
      <EmailDetail params={params} />
    </Suspense>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[9rem_1fr] gap-2 py-1.5 text-sm">
      <dt className="text-slate-500">{label}</dt>
      <dd className="text-slate-900">{children}</dd>
    </div>
  );
}

async function EmailDetail({ params }: { params: Promise<{ id: string }> }) {
  await connection();
  const { id } = await params;
  const e = await prisma.email.findUnique({ where: { id } });
  if (!e) notFound();
  const now = new Date();
  const priority = e.userPriority ?? e.priority;
  const category = e.userCategory ?? e.category;
  const deadlines = (e.deadlines as unknown as Deadline[]) ?? [];
  const domains = Array.from(new Set(extractUrls(e.bodyText).map((u) => { try { return new URL(u).hostname; } catch { return "invalid"; } })));
  const [audit, original, runs, conn] = await Promise.all([
    prisma.auditLog.findMany({ where: { emailId: id }, orderBy: { createdAt: "desc" }, take: 20 }),
    e.duplicateOfId ? prisma.email.findUnique({ where: { id: e.duplicateOfId }, select: { id: true, subject: true } }) : null,
    prisma.agentRun.findMany({ where: { emailId: id }, orderBy: { createdAt: "asc" } }),
    getConnection(),
  ]);
  const showReply = e.source === "gmail" && e.status !== "duplicate" && (priority !== "IGNORED" || !!e.replySentAt);
  const blockedReason =
    e.phishingSuspected || e.injectionDetected
      ? "Replies are disabled for emails flagged as phishing or prompt injection. If you are sure it is legitimate, reply in Gmail directly."
      : null;

  return (
    <div className="space-y-5">
      <Link href="/" className="text-sm text-slate-600 hover:underline">← Back to dashboard</Link>

      <div className="card space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <PriorityBadge priority={priority} corrected={!!e.userPriority} />
          <CategoryBadge category={category} />
          {e.confidence != null && <Flag>confidence {(e.confidence * 100).toFixed(0)}%</Flag>}
          {e.phishingSuspected && <Flag tone="red">Possible phishing — do not click links</Flag>}
          {e.injectionDetected && <Flag tone="red">Prompt-injection text detected</Flag>}
          {e.aiStatus === "fallback" && <Flag tone="red">AI unavailable ({e.aiError ?? "error"}) — rule-based result</Flag>}
          {e.status === "duplicate" && <Flag>Duplicate</Flag>}
        </div>
        <h1 className="text-xl font-semibold text-slate-900">{e.subject}</h1>
        <dl className="divide-y divide-slate-100">
          <Row label="From">{e.fromName ? `${e.fromName} <${e.fromAddress}>` : e.fromAddress}</Row>
          <Row label="Received">{formatDateTime(e.receivedAt)} ({relativeTime(e.receivedAt, now)})</Row>
          <Row label="AI summary">{e.summary ?? <span className="text-slate-500">Not analysed (filtered or duplicate)</span>}</Row>
          <Row label="Why this priority">{e.reason ?? "—"}</Row>
          {e.ignoreReason && <Row label="Filtered because">{e.ignoreReason}</Row>}
          {original && <Row label="Duplicate of"><Link className="text-sky-700 hover:underline" href={`/emails/${original.id}`}>{original.subject}</Link></Row>}
          <Row label="Required action">{e.requiredAction ?? "None"}{e.actionDone && " (done)"}</Row>
          <Row label="Response needed">{e.requiresResponse ? "Yes" : "No"}</Row>
          <Row label="Deadlines">
            {deadlines.length === 0 ? (
              "None stated in the email"
            ) : (
              <ul className="space-y-1">
                {deadlines.map((d, i) => (
                  <li key={i}>
                    <span className="font-medium">{d.description}</span>
                    {d.date && <span className="text-red-700"> — {formatDateTime(new Date(d.date))}</span>}
                    <span className="block text-xs text-slate-500">Quoted from email: “{d.evidence}”</span>
                  </li>
                ))}
              </ul>
            )}
          </Row>
          {e.signals.length > 0 && <Row label="Signals">{e.signals.join(" · ")}</Row>}
          {e.attachmentNames.length > 0 && <Row label="Attachments">{e.attachmentNames.join(", ")} <span className="text-xs text-slate-500">(not opened by the agent)</span></Row>}
          {e.link && (
            <Row label="Original">
              <a className="text-sky-700 hover:underline" href={e.link} target="_blank" rel="noopener noreferrer">Open in Gmail ↗</a>
            </Row>
          )}
        </dl>
      </div>

      {e.needsReview && (
        <div className={`rounded-lg border p-4 ${e.reviewed ? "border-emerald-200 bg-emerald-50" : "border-amber-300 bg-amber-50"}`}>
          <p className="text-sm font-semibold text-slate-900">{e.reviewed ? `Reviewed ${e.reviewedAt ? relativeTime(e.reviewedAt, now) : ""}` : "Needs your review"}</p>
          <ul className="mt-1 list-inside list-disc text-sm text-slate-800">
            {e.reviewReasons.map((r) => <li key={r}>{r}</li>)}
          </ul>
        </div>
      )}

      {showReply && (
        <ReplyComposer
          id={e.id}
          to={e.fromAddress}
          draft={e.suggestedReply}
          status={e.suggestedReplyStatus}
          sentAt={e.replySentAt ? e.replySentAt.toISOString() : null}
          autoSent={e.suggestedReplyStatus === "auto_sent"}
          note={e.replyNote}
          canSend={!!conn?.canSend}
          blockedReason={blockedReason}
        />
      )}

      <section className="card">
        <h2 className="mb-3 font-semibold text-slate-900">Agent orchestration trace</h2>
        <AgentTrace runs={runs} />
      </section>

      <div className="card">
        <EmailActions
          id={e.id}
          needsReview={e.needsReview}
          reviewed={e.reviewed}
          actionDone={e.actionDone}
          hasAction={!!e.requiredAction}
          category={e.category}
          priority={e.priority}
          userCategory={e.userCategory}
          userPriority={e.userPriority}
        />
      </div>

      <details className="card">
        <summary className="cursor-pointer text-sm font-medium text-slate-800">Email content (plain text, links disabled)</summary>
        {domains.length > 0 && <p className="mt-2 text-xs text-slate-500">Link domains in this email: {domains.join(", ")}</p>}
        <pre className="mt-3 max-h-[50vh] overflow-auto whitespace-pre-wrap rounded bg-slate-50 p-3 font-sans text-sm text-slate-800">{defangUrls(e.bodyText)}</pre>
      </details>

      {audit.length > 0 && (
        <details className="card">
          <summary className="cursor-pointer text-sm font-medium text-slate-800">History ({audit.length})</summary>
          <ul className="mt-2 space-y-1 text-xs text-slate-600">
            {audit.map((a) => (
              <li key={a.id}>{formatDateTime(a.createdAt)} — <b>{a.actor}</b> {a.action}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
