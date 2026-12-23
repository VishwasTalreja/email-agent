import Link from "next/link";
import { Suspense } from "react";
import { connection } from "next/server";
import { prisma } from "@/lib/db/client";
import { VIEWS, dailySummary, isView, listEmails, viewCounts, type View } from "@/lib/server/queries";
import { EmailCard } from "@/components/email-card";
import { PriorityBadge } from "@/components/badges";

type SP = Promise<Record<string, string | string[] | undefined>>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) || undefined;

export default function DashboardPage({ searchParams }: { searchParams: SP }) {
  return (
    <Suspense fallback={<div className="h-96 animate-pulse rounded-lg bg-slate-100" />}>
      <Dashboard searchParams={searchParams} />
    </Suspense>
  );
}

async function Dashboard({ searchParams }: { searchParams: SP }) {
  await connection();
  const sp = await searchParams;
  const view: View = isView(one(sp.view)) ? (one(sp.view) as View) : "all";
  const q = one(sp.q);
  const priority = one(sp.priority);
  const category = one(sp.category);
  const now = new Date();

  const [emails, counts, total] = await Promise.all([listEmails(prisma, { view, q, priority, category }, now), viewCounts(prisma, now), prisma.email.count()]);

  return (
    <div className="space-y-5">
      <StatRow counts={counts} />
      {total === 0 && <EmptyState />}

      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">{VIEWS[view]}</h1>
          <p className="text-sm text-slate-500">{emails.length} email(s)</p>
        </div>
        <form className="flex flex-wrap items-center gap-2" action="/" method="get">
          {view !== "all" && <input type="hidden" name="view" value={view} />}
          <input name="q" defaultValue={q} placeholder="Search subject, sender, summary…" className="input w-64" aria-label="Search" />
          <select name="priority" defaultValue={priority ?? ""} className="input" aria-label="Priority filter">
            <option value="">Any priority</option>
            {["P0", "P1", "P2", "P3", "IGNORED"].map((p) => (
              <option key={p} value={p}>{p}</option>
            ))}
          </select>
          <select name="category" defaultValue={category ?? ""} className="input" aria-label="Category filter">
            <option value="">Any category</option>
            {["Critical", "Important", "Normal", "Promotional", "Spam"].map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
          <button className="btn-secondary" type="submit">Filter</button>
          {(q || priority || category) && (
            <Link href={view === "all" ? "/" : `/?view=${view}`} className="text-sm text-slate-600 hover:underline">Clear</Link>
          )}
        </form>
      </div>

      {view === "summary" && <DailySummary now={now} />}

      <div className="grid gap-3">
        {emails.map((e) => (
          <EmailCard key={e.id} email={e} now={now} />
        ))}
        {emails.length === 0 && total > 0 && <p className="rounded-lg border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">Nothing here. 🎉</p>}
      </div>
    </div>
  );
}

function StatRow({ counts }: { counts: Record<View, number> }) {
  const stats: { view: View; label: string; tone: string }[] = [
    { view: "critical", label: "Critical", tone: "text-red-700" },
    { view: "important", label: "Important", tone: "text-orange-700" },
    { view: "needs_response", label: "Need reply", tone: "text-sky-700" },
    { view: "review", label: "Awaiting review", tone: "text-amber-700" },
    { view: "deadlines", label: "Deadlines", tone: "text-rose-700" },
    { view: "ignored", label: "Filtered out", tone: "text-slate-500" },
  ];
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
      {stats.map((s) => (
        <Link key={s.view} href={`/?view=${s.view}`} className="card p-4! hover:shadow-md">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{s.label}</p>
          <p className={`mt-1 text-2xl font-semibold ${s.tone}`}>{counts[s.view]}</p>
        </Link>
      ))}
    </div>
  );
}

async function DailySummary({ now }: { now: Date }) {
  const s = await dailySummary(prisma, now);
  return (
    <section className="card space-y-3">
      <h2 className="font-semibold text-slate-900">Last 24 hours</h2>
      <div className="flex flex-wrap gap-3 text-sm">
        {(["P0", "P1", "P2", "P3", "IGNORED"] as const).map((p) => (
          <span key={p} className="flex items-center gap-1.5">
            <PriorityBadge priority={p} /> <span className="font-semibold">{s.counts[p]}</span>
          </span>
        ))}
        <span className="text-slate-500">· {s.counts.duplicate} duplicate(s) · {s.pendingReview} awaiting review</span>
      </div>
      {s.digest.length > 0 && (
        <div>
          <h3 className="text-sm font-medium text-slate-800">Digest (P2 batched)</h3>
          <ul className="mt-1 list-inside list-disc text-sm">
            {s.digest.map((d) => (
              <li key={d.id}><Link className="text-sky-700 hover:underline" href={`/emails/${d.emailId}`}>{d.title}</Link></li>
            ))}
          </ul>
        </div>
      )}
      <div>
        <h3 className="text-sm font-medium text-slate-800">Informational (P3)</h3>
        {s.informational.length === 0 ? (
          <p className="text-sm text-slate-500">None.</p>
        ) : (
          <ul className="mt-1 space-y-1 text-sm">
            {s.informational.map((i) => (
              <li key={i.id}>
                <Link className="font-medium text-sky-700 hover:underline" href={`/emails/${i.id}`}>{i.subject}</Link>
                <span className="text-slate-600"> — {i.summary ?? i.fromName ?? i.fromAddress}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

function EmptyState() {
  return (
    <div className="card text-center">
      <h2 className="text-lg font-semibold">No emails analysed yet</h2>
      <p className="mx-auto mt-1 max-w-xl text-sm text-slate-600">
        Connect Gmail in Settings. The agents check your inbox as soon as the dashboard opens and then every few minutes; click <b>Sync Gmail</b> to check now. Watch them work on the <a className="text-sky-700 underline" href="/agents">Agents</a> page.
      </p>
    </div>
  );
}
