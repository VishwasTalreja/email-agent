"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";

export interface RuleView {
  id: string;
  description: string;
  instructions: string | null;
  enabled: boolean;
  sentCount: number;
}

const EXAMPLES = [
  "Classmates asking me for lecture notes or slides",
  "Recruiters asking whether I am still interested in a role",
  "Meeting invitations from my project team asking if I can attend",
  "People thanking me or confirming they received something",
];

async function api(url: string, method: string, body?: unknown) {
  const res = await fetch(url, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? "Request failed");
  return data;
}

export function AutoReplySettings({ enabled, rules, canSend }: { enabled: boolean; rules: RuleView[]; canSend: boolean }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [desc, setDesc] = useState("");
  const [instr, setInstr] = useState("");
  const [busy, setBusy] = useState(false);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      router.refresh();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed");
      return false;
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex cursor-pointer items-center gap-2 text-sm font-medium">
          <input
            type="checkbox"
            className="h-4 w-4"
            checked={enabled}
            disabled={busy}
            onChange={(e) => {
              const on = e.target.checked;
              if (on && !confirm("Turn on automatic replies?\n\nEmails that clearly match your rules will be answered from your Gmail without you clicking Send (subject to the safety checks listed below).")) return;
              run(() => api("/api/auto-reply", "PUT", { enabled: on }));
            }}
          />
          Send automatic replies for emails matching my rules
        </label>
        <span className={`rounded px-1.5 text-xs font-medium ${enabled ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-600"}`}>{enabled ? "ON" : "OFF"}</span>
      </div>
      {!canSend && (
        <p className="rounded-md bg-amber-50 p-2 text-sm text-amber-900">
          Gmail send permission is not granted, so nothing can be sent yet. Use <b>Reconnect Gmail</b> above.
        </p>
      )}
      <p className="text-xs text-slate-500">
        Every other email that needs a reply gets a ready-to-send draft on its page — you just click <b>Send</b>. Even when an email matches a rule, it is
        never auto-replied if it is phishing/spam/promotional, a payment or legal matter, from a no-reply address, older than 24 h, received before the rule
        was created, already replied to, or if 20 auto-replies were already sent today. Those get a draft instead.
      </p>

      <ul className="space-y-3">
        {rules.map((r) => (
          <RuleRow key={r.id} rule={r} busy={busy} run={run} />
        ))}
        {rules.length === 0 && <li className="rounded-md border border-dashed border-slate-300 p-4 text-sm text-slate-500">No rules yet. Add one below.</li>}
      </ul>

      <form
        className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3"
        onSubmit={async (e) => {
          e.preventDefault();
          const ok = await run(() => api("/api/auto-reply/rules", "POST", { description: desc, instructions: instr || null }));
          if (ok) {
            setDesc("");
            setInstr("");
          }
        }}
      >
        <p className="text-sm font-medium text-slate-900">Add a rule</p>
        <label className="block text-xs text-slate-600">
          Which emails should be answered automatically? (plain text)
          <input value={desc} onChange={(e) => setDesc(e.target.value)} className="input mt-1 w-full" placeholder={EXAMPLES[0]} maxLength={500} />
        </label>
        <label className="block text-xs text-slate-600">
          How should the reply go? (optional)
          <input value={instr} onChange={(e) => setInstr(e.target.value)} className="input mt-1 w-full" placeholder="e.g. Say I'll share them on the course group by Friday" maxLength={1000} />
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <button className="btn-primary" type="submit" disabled={busy || desc.trim().length < 5}>Add rule</button>
          <span className="text-xs text-slate-500">Examples:</span>
          {EXAMPLES.map((ex) => (
            <button key={ex} type="button" className="rounded bg-white px-2 py-0.5 text-xs text-slate-700 ring-1 ring-slate-200 hover:bg-slate-100" onClick={() => setDesc(ex)}>
              {ex}
            </button>
          ))}
        </div>
      </form>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    </div>
  );
}

function RuleRow({ rule, busy, run }: { rule: RuleView; busy: boolean; run: (fn: () => Promise<unknown>) => Promise<boolean> }) {
  const [editing, setEditing] = useState(false);
  const [desc, setDesc] = useState(rule.description);
  const [instr, setInstr] = useState(rule.instructions ?? "");

  if (editing) {
    return (
      <li className="space-y-2 rounded-lg border border-sky-200 bg-sky-50 p-3">
        <input value={desc} onChange={(e) => setDesc(e.target.value)} className="input w-full" aria-label="Rule description" maxLength={500} />
        <input value={instr} onChange={(e) => setInstr(e.target.value)} className="input w-full" placeholder="Reply instructions (optional)" aria-label="Reply instructions" maxLength={1000} />
        <div className="flex gap-2">
          <button
            className="btn-primary"
            disabled={busy}
            onClick={async () => {
              if (await run(() => api(`/api/auto-reply/rules/${rule.id}`, "PATCH", { description: desc, instructions: instr || null }))) setEditing(false);
            }}
          >
            Save
          </button>
          <button className="btn-secondary" onClick={() => setEditing(false)}>Cancel</button>
        </div>
      </li>
    );
  }
  return (
    <li className={`flex flex-wrap items-start gap-3 rounded-lg border p-3 ${rule.enabled ? "border-slate-200 bg-white" : "border-slate-200 bg-slate-50 opacity-70"}`}>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-slate-900">{rule.description}</p>
        {rule.instructions && <p className="text-xs text-slate-600">Reply: {rule.instructions}</p>}
        <p className="mt-1 text-xs text-slate-500">{rule.enabled ? "Active" : "Paused"} · {rule.sentCount} auto-repl{rule.sentCount === 1 ? "y" : "ies"} sent</p>
      </div>
      <div className="flex gap-2">
        <button className="btn-secondary" disabled={busy} onClick={() => run(() => api(`/api/auto-reply/rules/${rule.id}`, "PATCH", { enabled: !rule.enabled }))}>
          {rule.enabled ? "Pause" : "Resume"}
        </button>
        <button className="btn-secondary" disabled={busy} onClick={() => setEditing(true)}>Edit</button>
        <button
          className="btn-secondary text-red-700"
          disabled={busy}
          onClick={() => confirm("Delete this rule?") && run(() => api(`/api/auto-reply/rules/${rule.id}`, "DELETE"))}
        >
          Delete
        </button>
      </div>
    </li>
  );
}
