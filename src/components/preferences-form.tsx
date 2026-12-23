"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";

export interface PrefsValue {
  p2Delivery: "immediate" | "digest";
  browserNotifications: boolean;
  vipSenders: string[];
  mutedSenders: string[];
  autoSyncMinutes: number;
}

const toList = (s: string) => s.split(/[\n,]/).map((x) => x.trim()).filter(Boolean);

export function PreferencesForm({ initial }: { initial: PrefsValue }) {
  const router = useRouter();
  const [p2, setP2] = useState(initial.p2Delivery);
  const [browser, setBrowser] = useState(initial.browserNotifications);
  const [vip, setVip] = useState(initial.vipSenders.join("\n"));
  const [muted, setMuted] = useState(initial.mutedSenders.join("\n"));
  const [mins, setMins] = useState(initial.autoSyncMinutes);
  const [msg, setMsg] = useState<string | null>(null);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    const res = await fetch("/api/preferences", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ p2Delivery: p2, browserNotifications: browser, vipSenders: toList(vip), mutedSenders: toList(muted), autoSyncMinutes: Number(mins) }),
    });
    const data = await res.json();
    setMsg(res.ok ? "Saved." : data.error);
    if (res.ok) router.refresh();
  };

  return (
    <form onSubmit={save} className="space-y-5">
      <fieldset>
        <legend className="text-sm font-medium text-slate-900">P2 (important, not urgent) delivery</legend>
        <div className="mt-2 flex gap-4 text-sm">
          <label className="flex items-center gap-2"><input type="radio" checked={p2 === "immediate"} onChange={() => setP2("immediate")} /> Notify immediately</label>
          <label className="flex items-center gap-2"><input type="radio" checked={p2 === "digest"} onChange={() => setP2("digest")} /> Batch into a digest</label>
        </div>
        <p className="mt-1 text-xs text-slate-500">P0/P1 always notify immediately. P3 goes to the daily summary. Promotional and spam never notify.</p>
      </fieldset>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={browser} onChange={(e) => setBrowser(e.target.checked)} /> Desktop (browser) notifications for P0/P1
      </label>
      <label className="block text-sm">
        <span className="font-medium text-slate-900">Auto-sync Gmail every (minutes, 0 = off)</span>
        <input type="number" min={0} max={1440} value={mins} onChange={(e) => setMins(Number(e.target.value))} className="input mt-1 block w-32" />
      </label>
      <div className="grid gap-4 md:grid-cols-2">
        <label className="block text-sm">
          <span className="font-medium text-slate-900">VIP senders</span>
          <span className="block text-xs text-slate-500">Never filtered out; always at least P2. One per line: name@x.com, @domain.com or domain.com</span>
          <textarea rows={5} value={vip} onChange={(e) => setVip(e.target.value)} className="input mt-1 w-full font-mono text-xs" />
        </label>
        <label className="block text-sm">
          <span className="font-medium text-slate-900">Muted senders</span>
          <span className="block text-xs text-slate-500">No notifications unless Critical. Same format.</span>
          <textarea rows={5} value={muted} onChange={(e) => setMuted(e.target.value)} className="input mt-1 w-full font-mono text-xs" />
        </label>
      </div>
      <div className="flex items-center gap-3">
        <button className="btn-primary" type="submit">Save preferences</button>
        {msg && <span role="status" className="text-sm text-slate-700">{msg}</span>}
      </div>
    </form>
  );
}
