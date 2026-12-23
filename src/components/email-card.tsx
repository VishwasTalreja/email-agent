import Link from "next/link";
import type { EmailListItem } from "@/lib/server/queries";
import { CategoryBadge, Flag, PriorityBadge } from "./badges";
import { formatDateTime, relativeTime } from "./format";

export function EmailCard({ email, now }: { email: EmailListItem; now: Date }) {
  const priority = email.userPriority ?? email.priority;
  const category = email.userCategory ?? email.category;
  const border =
    priority === "P0" ? "border-l-red-600" : priority === "P1" ? "border-l-orange-500" : priority === "P2" ? "border-l-amber-400" : "border-l-slate-200";
  return (
    <Link
      href={`/emails/${email.id}`}
      className={`block rounded-lg border border-slate-200 border-l-4 ${border} bg-white p-4 shadow-sm transition hover:shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <PriorityBadge priority={priority} corrected={!!email.userPriority} />
        <CategoryBadge category={category} />
        {email.needsReview && !email.reviewed && <Flag tone="amber">Needs review</Flag>}
        {email.suggestedReplyStatus === "auto_sent" ? (
          <Flag tone="green">🤖 Auto-replied</Flag>
        ) : email.replySentAt ? (
          <Flag tone="green">Replied</Flag>
        ) : email.suggestedReplyStatus === "pending_approval" ? (
          <Flag tone="blue">✉️ Reply ready — click to send</Flag>
        ) : email.requiresResponse && !email.actionDone ? (
          <Flag tone="blue">Reply needed</Flag>
        ) : null}
        {email.phishingSuspected && <Flag tone="red">Possible phishing</Flag>}
        {email.injectionDetected && <Flag tone="red">Prompt injection</Flag>}
        {email.aiStatus === "fallback" && <Flag tone="red">AI unavailable</Flag>}
        {email.status === "duplicate" && <Flag>Duplicate</Flag>}
        {email.actionDone && <Flag tone="green">Done</Flag>}
        <span className="ml-auto text-xs text-slate-500" title={formatDateTime(email.receivedAt)}>
          {relativeTime(email.receivedAt, now)}
        </span>
      </div>
      <div className="mt-2 flex items-baseline gap-2">
        <h3 className="truncate font-semibold text-slate-900">{email.subject}</h3>
      </div>
      <p className="text-sm text-slate-600">{email.fromName ? `${email.fromName} · ` : ""}{email.fromAddress}</p>
      <p className="mt-2 line-clamp-2 text-sm text-slate-700">{email.summary ?? email.snippet}</p>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
        {email.requiredAction && !email.actionDone && (
          <span>
            <span className="font-medium text-slate-800">Action:</span> {email.requiredAction}
          </span>
        )}
        {email.nextDeadline && (
          <span className="font-medium text-red-700">⏰ Due {formatDateTime(email.nextDeadline)} ({relativeTime(email.nextDeadline, now)})</span>
        )}
        {email.ignoreReason && <span className="italic">{email.ignoreReason}</span>}
      </div>
    </Link>
  );
}
