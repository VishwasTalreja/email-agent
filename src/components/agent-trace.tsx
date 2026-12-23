import { STATUS_STYLE, agentMeta } from "./agent-meta";

interface Run {
  id: string;
  agent: string;
  status: string;
  outcome: string;
  durationMs: number;
  createdAt: Date;
}

/** Step-by-step orchestration trace for one email. */
export function AgentTrace({ runs }: { runs: Run[] }) {
  if (runs.length === 0) return <p className="text-sm text-slate-500">No trace recorded for this email (processed before tracing was added — use Re-analyse).</p>;
  return (
    <ol className="relative space-y-3 border-l-2 border-slate-200 pl-5">
      {runs.map((r) => {
        const m = agentMeta(r.agent);
        return (
          <li key={r.id} className="relative">
            <span className="absolute -left-[31px] grid h-5 w-5 place-items-center rounded-full bg-white text-xs ring-2 ring-slate-200">{m.icon}</span>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="font-semibold text-slate-900">{m.name}</span>
              {m.ai && <span className="rounded bg-violet-100 px-1.5 text-[11px] font-medium text-violet-800">Gemini</span>}
              <span className={`rounded px-1.5 text-[11px] font-medium ${STATUS_STYLE[r.status] ?? STATUS_STYLE.skipped}`}>{r.status}</span>
              <span className="text-xs text-slate-500">{r.durationMs} ms</span>
            </div>
            <p className="text-sm text-slate-700">{r.outcome}</p>
          </li>
        );
      })}
    </ol>
  );
}
