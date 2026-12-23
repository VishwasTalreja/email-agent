import Link from "next/link";
import { Suspense } from "react";
import { connection } from "next/server";
import { prisma } from "@/lib/db/client";
import { AGENT_META, STATUS_STYLE, agentMeta } from "@/components/agent-meta";
import { AutoRefresh } from "@/components/auto-refresh";
import { formatDateTime, relativeTime } from "@/components/format";

export default function AgentsPage() {
  return (
    <Suspense fallback={<div className="h-96 animate-pulse rounded-lg bg-slate-100" />}>
      <Agents />
    </Suspense>
  );
}

async function Agents() {
  await connection();
  const now = new Date();
  const since = new Date(now.getTime() - 86_400_000);

  const [latest, counts, avgs, feed, batches] = await Promise.all([
    Promise.all(
      AGENT_META.map((a) =>
        prisma.agentRun.findFirst({
          where: { agent: a.key },
          orderBy: { createdAt: "desc" },
          include: { email: { select: { id: true, subject: true, fromAddress: true } } },
        }),
      ),
    ),
    prisma.agentRun.groupBy({ by: ["agent", "status"], where: { createdAt: { gte: since } }, _count: true }),
    prisma.agentRun.groupBy({ by: ["agent"], where: { createdAt: { gte: since }, status: { not: "skipped" } }, _avg: { durationMs: true } }),
    prisma.agentRun.findMany({
      orderBy: { createdAt: "desc" },
      take: 40,
      include: { email: { select: { id: true, subject: true } } },
    }),
    prisma.agentRun.findMany({ where: { agent: "orchestrator" }, orderBy: { createdAt: "desc" }, take: 8 }),
  ]);

  const countFor = (agent: string, status?: string) =>
    counts.filter((c) => c.agent === agent && (!status || c.status === status)).reduce((n, c) => n + c._count, 0);
  const avgFor = (agent: string) => Math.round(avgs.find((a) => a.agent === agent)?._avg.durationMs ?? 0);

  return (
    <div className="space-y-6">
      <AutoRefresh seconds={10} />
      <div>
        <h1 className="text-xl font-semibold">Agent orchestration</h1>
        <p className="text-sm text-slate-500">
          Every email flows through these agents in order. Purple agents call Gemini; the others are deterministic rules applied to validated AI output. Live — refreshes every 10 s. Counts are for the last 24 h.
        </p>
      </div>

      {/* Pipeline */}
      <div className="flex flex-wrap items-stretch gap-2">
        {AGENT_META.map((a, i) => {
          const last = latest[i];
          return (
            <div key={a.key} className="flex items-center gap-2">
              <a href={`#agent-${a.key}`} className={`w-32 rounded-lg border p-2 text-center shadow-sm hover:shadow ${a.ai ? "border-violet-300 bg-violet-50" : "border-slate-200 bg-white"}`}>
                <div className="text-lg">{a.icon}</div>
                <div className="text-xs font-semibold text-slate-900">{a.name}</div>
                <div className="mt-1 text-[11px] text-slate-500">{last ? relativeTime(last.createdAt, now) : "idle"}</div>
                {last && <span className={`mt-1 inline-block rounded px-1.5 text-[10px] font-medium ${STATUS_STYLE[last.status]}`}>{last.status}</span>}
              </a>
              {i < AGENT_META.length - 1 && <span className="text-slate-400" aria-hidden>→</span>}
            </div>
          );
        })}
      </div>

      {/* Agent cards */}
      <div className="grid gap-4 md:grid-cols-2">
        {AGENT_META.map((a, i) => {
          const last = latest[i];
          return (
            <section key={a.key} id={`agent-${a.key}`} className="card space-y-2">
              <div className="flex items-center gap-2">
                <span className="text-xl">{a.icon}</span>
                <h2 className="font-semibold text-slate-900">{a.name}</h2>
                {a.ai ? (
                  <span className="rounded bg-violet-100 px-1.5 text-[11px] font-medium text-violet-800">Gemini</span>
                ) : (
                  <span className="rounded bg-slate-100 px-1.5 text-[11px] font-medium text-slate-700">Rules</span>
                )}
              </div>
              <p className="text-xs text-slate-500">{a.role}</p>
              <div className="rounded-md bg-slate-50 p-3 text-sm">
                <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Last task</p>
                {last ? (
                  <>
                    <p className="mt-1 text-slate-800">{last.outcome}</p>
                    <p className="mt-1 text-xs text-slate-500">
                      <span className={`mr-1 rounded px-1.5 font-medium ${STATUS_STYLE[last.status]}`}>{last.status}</span>
                      {formatDateTime(last.createdAt)} ({relativeTime(last.createdAt, now)}) · {last.durationMs} ms
                      {last.email && (
                        <>
                          {" · "}
                          <Link className="text-sky-700 hover:underline" href={`/emails/${last.email.id}`}>{last.email.subject}</Link>
                        </>
                      )}
                    </p>
                  </>
                ) : (
                  <p className="mt-1 text-slate-500">No tasks yet.</p>
                )}
              </div>
              <div className="flex flex-wrap gap-3 text-xs text-slate-600">
                <span><b>{countFor(a.key)}</b> runs</span>
                <span className="text-emerald-700"><b>{countFor(a.key, "ok")}</b> ok</span>
                <span className="text-slate-500"><b>{countFor(a.key, "skipped")}</b> skipped</span>
                <span className="text-amber-700"><b>{countFor(a.key, "fallback")}</b> fallback</span>
                <span className="text-red-700"><b>{countFor(a.key, "error")}</b> error</span>
                {avgFor(a.key) > 0 && <span>avg {avgFor(a.key)} ms</span>}
              </div>
            </section>
          );
        })}
      </div>

      {/* Batches */}
      <section className="card">
        <h2 className="mb-2 font-semibold">Recent sync batches</h2>
        {batches.length === 0 ? (
          <p className="text-sm text-slate-500">No syncs yet.</p>
        ) : (
          <ul className="divide-y divide-slate-100 text-sm">
            {batches.map((b) => (
              <li key={b.id} className="flex flex-wrap items-center gap-2 py-2">
                <span className={`rounded px-1.5 text-[11px] font-medium ${STATUS_STYLE[b.status]}`}>{b.status}</span>
                <span className="font-mono text-xs text-slate-500">#{b.batchId}</span>
                <span className="text-slate-800">{b.outcome}</span>
                <span className="ml-auto text-xs text-slate-500">{relativeTime(b.createdAt, now)} · {(b.durationMs / 1000).toFixed(1)} s</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Feed */}
      <section className="card">
        <h2 className="mb-2 font-semibold">Live activity</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs uppercase text-slate-500">
              <tr>
                <th className="py-1 pr-3">Time</th>
                <th className="py-1 pr-3">Agent</th>
                <th className="py-1 pr-3">Status</th>
                <th className="py-1 pr-3">Outcome</th>
                <th className="py-1">Email</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {feed.map((r) => (
                <tr key={r.id} className="align-top">
                  <td className="whitespace-nowrap py-1.5 pr-3 text-xs text-slate-500">{relativeTime(r.createdAt, now)}</td>
                  <td className="whitespace-nowrap py-1.5 pr-3">{agentMeta(r.agent).icon} {agentMeta(r.agent).name}</td>
                  <td className="py-1.5 pr-3"><span className={`rounded px-1.5 text-[11px] font-medium ${STATUS_STYLE[r.status]}`}>{r.status}</span></td>
                  <td className="py-1.5 pr-3 text-slate-700">{r.outcome}</td>
                  <td className="py-1.5">{r.email ? <Link className="text-sky-700 hover:underline" href={`/emails/${r.email.id}`}>{r.email.subject}</Link> : <span className="text-xs text-slate-400">batch</span>}</td>
                </tr>
              ))}
              {feed.length === 0 && (
                <tr><td colSpan={5} className="py-6 text-center text-slate-500">No agent activity yet. Click “Sync Gmail”.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
