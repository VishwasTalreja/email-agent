/**
 * Notification Agent — maps the analysis to a priority and builds the notification.
 *   P0 Critical                      → immediate
 *   P1 Important + urgent            → immediate
 *   P2 Important, not urgent         → immediate or digest (user preference)
 *   P3 Informational                 → daily summary
 *   IGNORED Promotional / spam       → no notification
 * Deterministic: no LLM call. Never invents content — every field comes from the
 * validated analysis or the email headers.
 */
import { senderMatches } from "./filtering-agent";
import type {
  Classification,
  Deadline,
  EmailContext,
  ExtractedEmail,
  FilterDecision,
  NotificationDecision,
  Preferences,
  Priority,
  ReviewDecision,
} from "./types";

const RANK: Record<Priority, number> = { P0: 0, P1: 1, P2: 2, P3: 3, IGNORED: 4 };
const atLeast = (p: Priority, floor: Priority): Priority => (RANK[p] > RANK[floor] ? floor : p);
const atMost = (p: Priority, cap: Priority): Priority => (RANK[p] < RANK[cap] ? cap : p);

export function computePriority(input: {
  classification: Classification;
  context: EmailContext | null;
  filter: FilterDecision;
  review: ReviewDecision;
  injectionDetected: boolean;
  nextDeadline: Date | null;
  isVip: boolean;
  userInThread: boolean;
  now: Date;
}): Priority {
  const { classification: c, context: x } = input;
  if (input.filter.ignore) return "IGNORED";

  let p: Priority;
  const deadlineSoon = input.nextDeadline ? input.nextDeadline.getTime() - input.now.getTime() <= 48 * 3_600_000 : false;
  switch (c.category) {
    case "Critical":
      p = "P0";
      break;
    case "Important":
      p = c.isUrgent || x?.urgency === "high" || deadlineSoon ? "P1" : "P2";
      break;
    case "Normal":
      p = "P3";
      break;
    default:
      p = "P2"; // promotional/spam rescued by the filtering safety net
  }

  if (input.review.needsReview) p = atLeast(p, "P2");
  if (x?.requiresResponse && input.userInThread) p = atLeast(p, "P2");
  if (input.isVip) p = atLeast(p, "P2");
  // An email cannot promote itself to the top tiers via injected instructions or a fallback guess.
  if (input.injectionDetected) p = atMost(p, "P2");
  return p;
}

function formatDeadline(deadlines: Deadline[], next: Date | null): string | null {
  if (next) {
    const d = deadlines.find((x) => x.date && new Date(x.date).getTime() === next.getTime());
    return `${next.toISOString()}${d ? ` — ${d.description}` : ""}`;
  }
  const first = deadlines[0];
  return first ? `${first.description} ("${first.evidence}")` : null;
}

export class NotificationAgent {
  decide(input: {
    email: ExtractedEmail;
    classification: Classification;
    context: EmailContext | null;
    filter: FilterDecision;
    review: ReviewDecision;
    injectionDetected: boolean;
    deadlines: Deadline[];
    nextDeadline: Date | null;
    preferences: Preferences;
    now: Date;
  }): NotificationDecision {
    const { email, classification: c, context: x } = input;
    const priority = computePriority({
      classification: c,
      context: x,
      filter: input.filter,
      review: input.review,
      injectionDetected: input.injectionDetected,
      nextDeadline: input.nextDeadline,
      isVip: senderMatches(input.preferences.vipSenders, email.fromAddress),
      userInThread: (email.threadHistory ?? []).some((m) => m.sentByUser),
      now: input.now,
    });

    if (priority === "IGNORED") return { priority, delivery: "none", payload: null };

    const delivery =
      priority === "P0" || priority === "P1"
        ? "immediate"
        : priority === "P2"
          ? input.preferences.p2Delivery
          : "daily_summary";

    const reasonParts = [`${c.category}: ${c.reasoning}`];
    if (input.review.needsReview) reasonParts.push(`Needs your review: ${input.review.reasons[0]}`);

    return {
      priority,
      delivery,
      payload: {
        sender: email.fromName ? `${email.fromName} <${email.fromAddress}>` : email.fromAddress,
        subject: email.subject,
        priority,
        summary: x?.summary ?? email.snippet,
        reason: reasonParts.join(" "),
        requiredAction: x?.requiredAction ?? null,
        requiresResponse: x?.requiresResponse ?? false,
        deadline: formatDeadline(input.deadlines, input.nextDeadline),
        link: email.link ?? null,
        needsReview: input.review.needsReview,
      },
    };
  }
}
