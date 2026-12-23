import type { Prisma, PrismaClient } from "@prisma/client";

export const VIEWS = {
  all: "All emails",
  critical: "Critical",
  important: "Important",
  needs_response: "Needs my response",
  waiting_action: "Waiting for my action",
  deadlines: "Upcoming deadlines",
  review: "Awaiting my review",
  summary: "Daily summary",
  ignored: "Promotional & spam history",
  auto_replied: "Auto-replied",
} as const;
export type View = keyof typeof VIEWS;

export function isView(v: unknown): v is View {
  return typeof v === "string" && v in VIEWS;
}

/** Effective priority = user correction if any, else AI priority. */
function priorityIs(...p: string[]): Prisma.EmailWhereInput {
  return { OR: [{ userPriority: { in: p } }, { userPriority: null, priority: { in: p } }] };
}
function categoryIs(...c: string[]): Prisma.EmailWhereInput {
  return { OR: [{ userCategory: { in: c } }, { userCategory: null, category: { in: c } }] };
}

// Written without NOT(... OR ...) on purpose: with a NULL userPriority that form evaluates
// to SQL NULL and silently excludes every uncorrected email.
const notIgnored: Prisma.EmailWhereInput = {
  status: { not: "duplicate" },
  OR: [
    { userPriority: null, priority: { not: "IGNORED" } },
    { userPriority: { not: null }, NOT: { userPriority: "IGNORED" } },
  ],
};

export function viewWhere(view: View, now: Date): Prisma.EmailWhereInput {
  switch (view) {
    case "critical":
      return { AND: [notIgnored, priorityIs("P0")] };
    case "important":
      return { AND: [notIgnored, priorityIs("P1", "P2")] };
    case "needs_response":
      return { AND: [notIgnored, { requiresResponse: true, actionDone: false }] };
    case "waiting_action":
      return { AND: [notIgnored, { actionDone: false, actionType: { in: ["pay", "submit", "attend", "verify", "review", "reply"] } }] };
    case "deadlines":
      return { AND: [notIgnored, { actionDone: false, nextDeadline: { gte: new Date(now.getTime() - 86_400_000) } }] };
    case "review":
      return { AND: [notIgnored, { needsReview: true, reviewed: false }] };
    case "summary":
      return { AND: [notIgnored, { receivedAt: { gte: new Date(now.getTime() - 86_400_000) } }] };
    case "auto_replied":
      return { suggestedReplyStatus: "auto_sent" };
    case "ignored":
      return { OR: [priorityIs("IGNORED"), { status: "duplicate" }] };
    default:
      return {};
  }
}

export interface ListFilters {
  view: View;
  q?: string;
  priority?: string;
  category?: string;
}

export async function listEmails(db: PrismaClient, f: ListFilters, now = new Date()) {
  const and: Prisma.EmailWhereInput[] = [viewWhere(f.view, now)];
  if (f.q) {
    const q = f.q.slice(0, 200);
    and.push({
      OR: [
        { subject: { contains: q, mode: "insensitive" } },
        { fromAddress: { contains: q, mode: "insensitive" } },
        { fromName: { contains: q, mode: "insensitive" } },
        { summary: { contains: q, mode: "insensitive" } },
        { snippet: { contains: q, mode: "insensitive" } },
      ],
    });
  }
  if (f.priority) and.push(priorityIs(f.priority));
  if (f.category) and.push(categoryIs(f.category));
  return db.email.findMany({
    where: { AND: and },
    orderBy: f.view === "deadlines" ? [{ nextDeadline: "asc" }] : [{ receivedAt: "desc" }],
    take: 200,
    select: {
      id: true,
      fromName: true,
      fromAddress: true,
      subject: true,
      snippet: true,
      summary: true,
      receivedAt: true,
      category: true,
      priority: true,
      userCategory: true,
      userPriority: true,
      requiresResponse: true,
      requiredAction: true,
      needsReview: true,
      reviewed: true,
      nextDeadline: true,
      ignoreReason: true,
      phishingSuspected: true,
      injectionDetected: true,
      aiStatus: true,
      status: true,
      actionDone: true,
      suggestedReplyStatus: true,
      replySentAt: true,
    },
  });
}
export type EmailListItem = Awaited<ReturnType<typeof listEmails>>[number];

export async function viewCounts(db: PrismaClient, now = new Date()) {
  const entries = await Promise.all(
    (Object.keys(VIEWS) as View[]).map(async (v) => [v, await db.email.count({ where: viewWhere(v, now) })] as const),
  );
  return Object.fromEntries(entries) as Record<View, number>;
}

export async function dailySummary(db: PrismaClient, now = new Date()) {
  const since = new Date(now.getTime() - 86_400_000);
  const rows = await db.email.findMany({
    where: { receivedAt: { gte: since } },
    select: { priority: true, userPriority: true, status: true, needsReview: true, reviewed: true },
  });
  const counts: Record<string, number> = { P0: 0, P1: 0, P2: 0, P3: 0, IGNORED: 0, duplicate: 0 };
  for (const r of rows) {
    if (r.status === "duplicate") counts.duplicate++;
    else counts[r.userPriority ?? r.priority ?? "P3"]++;
  }
  const informational = await db.email.findMany({
    where: { AND: [{ receivedAt: { gte: since } }, priorityIs("P3")] },
    orderBy: { receivedAt: "desc" },
    select: { id: true, subject: true, fromName: true, fromAddress: true, summary: true },
    take: 50,
  });
  const digest = await db.notification.findMany({
    where: { delivery: "digest", createdAt: { gte: since } },
    orderBy: { createdAt: "desc" },
    select: { id: true, emailId: true, title: true, priority: true },
  });
  return { counts, total: rows.length, pendingReview: rows.filter((r) => r.needsReview && !r.reviewed).length, informational, digest };
}
