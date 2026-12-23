"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

interface Status {
  model: string;
  gmailConfigured: boolean;
  gmailConnected: boolean;
  canSend: boolean;
  autoSyncMinutes: number;
}

/** Gmail sync button + real-time auto-sync (on open and every N minutes). */
export function SyncControls() {
  const router = useRouter();
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [lastSync, setLastSync] = useState<Date | null>(null);
  const busyRef = useRef(false);

  useEffect(() => {
    fetch("/api/status").then((r) => r.json()).then(setStatus).catch(() => {});
  }, []);

  const sync = useCallback(
    async (quiet = false) => {
      if (busyRef.current) return;
      busyRef.current = true;
      setBusy(true);
      if (!quiet) setMessage("Agents are checking Gmail…");
      try {
        const res = await fetch("/api/sync", { method: "POST" });
        const data = await res.json();
        if (!res.ok) setMessage(data.error ?? "Sync failed");
        else {
          setLastSync(new Date());
          if (!quiet || data.processed > 0)
            setMessage(
              data.processed === 0
                ? "No new email."
                : `${data.processed} new email(s) analysed${data.duplicates ? `, ${data.duplicates} duplicate(s)` : ""}${data.fallbacks ? `, ${data.fallbacks} without AI (sent to review)` : ""}.`,
            );
          else setMessage(null);
          router.refresh();
        }
      } catch {
        setMessage("Network error");
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
    },
    [router],
  );

  // Real-time: sync immediately when the dashboard opens, then every N minutes.
  useEffect(() => {
    if (!status?.gmailConnected) return;
    const first = setTimeout(() => sync(true), 0);
    const mins = status.autoSyncMinutes || 0;
    const t = mins > 0 ? setInterval(() => sync(true), mins * 60_000) : undefined;
    return () => {
      clearTimeout(first);
      if (t) clearInterval(t);
    };
  }, [status, sync]);

  if (status && !status.gmailConnected) {
    return (
      <a href="/settings" className="btn-primary">
        Connect Gmail
      </a>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <button onClick={() => sync(false)} disabled={busy || !status} className="btn-primary">
        {busy ? "Syncing…" : "Sync Gmail"}
      </button>
      {status && (
        <span className="hidden text-xs text-slate-500 lg:inline">
          {busy ? "Live" : lastSync ? `Synced ${lastSync.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}` : "Live"}
          {status.autoSyncMinutes ? ` · auto every ${status.autoSyncMinutes} min` : ""} · {status.model}
        </span>
      )}
      {message && (
        <span role="status" className="text-xs text-slate-600">
          {message}
        </span>
      )}
    </div>
  );
}
