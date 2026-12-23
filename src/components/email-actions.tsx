"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";

const CATEGORIES = ["Critical", "Important", "Normal", "Promotional", "Spam"];
const PRIORITIES = ["P0", "P1", "P2", "P3", "IGNORED"];

async function patch(id: string, body: unknown) {
  const res = await fetch(`/api/emails/${id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? "Request failed");
}

export function EmailActions(props: {
  id: string;
  needsReview: boolean;
  reviewed: boolean;
  actionDone: boolean;
  hasAction: boolean;
  category: string | null;
  priority: string | null;
  userCategory: string | null;
  userPriority: string | null;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cat, setCat] = useState(props.userCategory ?? "");
  const [pri, setPri] = useState(props.userPriority ?? "");

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {props.needsReview && (
          <button disabled={busy} className={props.reviewed ? "btn-secondary" : "btn-primary"} onClick={() => act(() => patch(props.id, { action: "review", reviewed: !props.reviewed }))}>
            {props.reviewed ? "Reopen review" : "Mark as reviewed"}
          </button>
        )}
        {props.hasAction && (
          <button disabled={busy} className="btn-secondary" onClick={() => act(() => patch(props.id, { action: "done", done: !props.actionDone }))}>
            {props.actionDone ? "Mark action as pending" : "Mark action as done"}
          </button>
        )}
        <button
          disabled={busy}
          className="btn-secondary"
          title="Run the agents again (e.g. after a Gemini outage)"
          onClick={() =>
            act(async () => {
              const r = await fetch(`/api/emails/${props.id}/reanalyze`, { method: "POST" });
              if (!r.ok) throw new Error("Re-analysis failed");
            })
          }
        >
          Re-analyse
        </button>
      </div>

      <form
        className="rounded-lg border border-slate-200 bg-slate-50 p-3"
        onSubmit={(e) => {
          e.preventDefault();
          act(() => patch(props.id, { action: "correct", category: cat || null, priority: pri || null }));
        }}
      >
        <p className="mb-2 text-sm font-medium text-slate-800">Correct the classification</p>
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs text-slate-600">
            Category
            <select className="input mt-1 block" value={cat} onChange={(e) => setCat(e.target.value)}>
              <option value="">AI: {props.category ?? "—"}</option>
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </label>
          <label className="text-xs text-slate-600">
            Priority
            <select className="input mt-1 block" value={pri} onChange={(e) => setPri(e.target.value)}>
              <option value="">AI: {props.priority ?? "—"}</option>
              {PRIORITIES.map((p) => (
                <option key={p} value={p}>{p}</option>
              ))}
            </select>
          </label>
          <button disabled={busy} className="btn-secondary" type="submit">Save correction</button>
        </div>
      </form>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    </div>
  );
}

export function ReplyComposer(props: {
  id: string;
  to: string;
  draft: string | null;
  status: string | null;
  sentAt: string | null;
  canSend: boolean;
  blockedReason: string | null;
  autoSent?: boolean;
  note?: string | null;
}) {
  const router = useRouter();
  const [text, setText] = useState(props.draft ?? "");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const placeholders = Array.from(new Set(text.match(/\[[^\]\n]{2,60}\]/g) ?? []));

  if (props.sentAt) {
    return (
      <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
        <p>
          ✓ {props.autoSent ? "Auto-replied" : "Reply sent"} to {props.to} on {new Date(props.sentAt).toLocaleString("en-GB")}
          {props.autoSent ? "." : " (with your approval)."}
        </p>
        {props.note && <p className="mt-1 text-xs">{props.note}</p>}
        {props.draft && <pre className="mt-2 whitespace-pre-wrap rounded bg-white/70 p-2 font-sans text-sm text-slate-800">{props.draft}</pre>}
      </div>
    );
  }

  const send = async () => {
    if (!confirm(`Send this reply from your Gmail to ${props.to}?\n\nThis cannot be undone.`)) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch(`/api/emails/${props.id}/send-reply`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ body: text, confirm: true }),
      });
      const data = await res.json();
      if (!res.ok) setMsg({ ok: false, text: data.error ?? "Failed" });
      else {
        setMsg({ ok: true, text: "Reply sent." });
        router.refresh();
      }
    } catch {
      setMsg({ ok: false, text: "Network error" });
    } finally {
      setBusy(false);
    }
  };

  const reject = async () => {
    await patch(props.id, { action: "reply", status: "rejected" });
    router.refresh();
  };

  return (
    <div className="rounded-lg border border-sky-200 bg-sky-50 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold text-sky-900">{props.draft ? "Reply ready — review, edit if you like, and click Send" : "Write a reply"}</p>
        <span className="text-xs text-sky-800">
          {props.status === "rejected" ? "Draft rejected" : props.draft ? "Awaiting your approval · never sent automatically" : "Never sent automatically"}
        </span>
      </div>
      <p className="mt-1 text-xs text-slate-600">To: <span className="font-medium">{props.to}</span> (original sender)</p>
      {props.note && <p className="mt-1 rounded bg-white/70 p-2 text-xs text-slate-700">🤖 {props.note}</p>}
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={8}
        className="input mt-2 w-full font-sans"
        aria-label="Reply text"
        disabled={!!props.blockedReason}
      />
      {placeholders.length > 0 && (
        <p className="mt-1 text-xs text-amber-800">Replace the placeholders before sending: {placeholders.join(", ")}</p>
      )}
      {props.blockedReason && <p className="mt-1 text-xs text-red-700">{props.blockedReason}</p>}
      {!props.canSend && !props.blockedReason && (
        <p className="mt-1 text-xs text-amber-800">
          Sending needs Gmail send permission. <a className="underline" href="/settings">Reconnect Gmail in Settings</a> to grant it.
        </p>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          className="btn-primary"
          disabled={busy || !props.canSend || !!props.blockedReason || !text.trim() || placeholders.length > 0}
          onClick={send}
        >
          {busy ? "Sending…" : "Send via Gmail"}
        </button>
        <button className="btn-secondary" disabled={busy} onClick={() => navigator.clipboard?.writeText(text)}>Copy</button>
        {props.draft && props.status !== "rejected" && (
          <button className="btn-secondary" disabled={busy} onClick={reject}>Reject draft</button>
        )}
        {msg && <span role="status" className={`text-xs ${msg.ok ? "text-emerald-800" : "text-red-700"}`}>{msg.text}</span>}
      </div>
    </div>
  );
}
