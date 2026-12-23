"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

interface Item {
  id: string;
  emailId: string;
  priority: string;
  delivery: string;
  title: string;
  createdAt: string;
  payload: { sender: string; summary: string; requiredAction: string | null; deadline: string | null };
}

export function NotificationBell() {
  const [items, setItems] = useState<Item[]>([]);
  const [open, setOpen] = useState(false);
  const seen = useRef<Set<string> | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/notifications");
      if (!res.ok) return;
      const { items } = (await res.json()) as { items: Item[] };
      setItems(items);
      // Browser notification for new immediate (P0/P1) items, if the user allowed it.
      if (seen.current && typeof Notification !== "undefined" && Notification.permission === "granted") {
        for (const it of items) {
          if (!seen.current.has(it.id) && it.delivery === "immediate") {
            new Notification(`[${it.priority}] ${it.title}`, { body: `${it.payload.sender}\n${it.payload.summary}`.slice(0, 200), tag: it.id });
          }
        }
      }
      seen.current = new Set(items.map((i) => i.id));
    } catch {
      /* offline */
    }
  }, []);

  useEffect(() => {
    const first = setTimeout(load, 0);
    const t = setInterval(load, 20_000);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, [load]);

  const markAll = async () => {
    await fetch("/api/notifications", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ all: true }) });
    load();
  };
  const markOne = (id: string) =>
    fetch("/api/notifications", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ids: [id] }) }).then(load);

  const urgent = items.filter((i) => i.priority === "P0" || i.priority === "P1").length;

  return (
    <div className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        className="relative rounded-md p-2 text-slate-700 hover:bg-slate-100"
        aria-label={`Notifications (${items.length} unread)`}
      >
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
          <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
          <path d="M13.73 21a2 2 0 0 1-3.46 0" />
        </svg>
        {items.length > 0 && (
          <span className={`absolute -right-0.5 -top-0.5 rounded-full px-1.5 text-[10px] font-bold text-white ${urgent ? "bg-red-600" : "bg-slate-600"}`}>
            {items.length}
          </span>
        )}
      </button>
      {open && (
        <div className="absolute right-0 z-20 mt-2 w-96 max-w-[90vw] rounded-lg border border-slate-200 bg-white shadow-xl">
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2">
            <span className="text-sm font-semibold">Notifications</span>
            <div className="flex gap-3 text-xs">
              {typeof Notification !== "undefined" && Notification.permission === "default" && (
                <button className="text-sky-700 hover:underline" onClick={() => Notification.requestPermission()}>
                  Enable desktop alerts
                </button>
              )}
              {items.length > 0 && (
                <button className="text-slate-600 hover:underline" onClick={markAll}>
                  Mark all read
                </button>
              )}
            </div>
          </div>
          <ul className="max-h-[60vh] divide-y divide-slate-100 overflow-auto">
            {items.length === 0 && <li className="px-4 py-6 text-center text-sm text-slate-500">Nothing needs your attention.</li>}
            {items.map((it) => (
              <li key={it.id} className="px-4 py-3">
                <Link href={`/emails/${it.emailId}`} onClick={() => { markOne(it.id); setOpen(false); }} className="block">
                  <div className="flex items-center gap-2 text-xs">
                    <span className={`rounded px-1.5 font-semibold ${it.priority === "P0" ? "bg-red-600 text-white" : it.priority === "P1" ? "bg-orange-500 text-white" : "bg-amber-100 text-amber-900"}`}>
                      {it.priority}
                    </span>
                    {it.delivery === "digest" && <span className="text-slate-500">digest</span>}
                    <span className="truncate text-slate-500">{it.payload.sender}</span>
                  </div>
                  <p className="mt-1 text-sm font-medium text-slate-900">{it.title}</p>
                  <p className="line-clamp-2 text-xs text-slate-600">{it.payload.summary}</p>
                  {it.payload.deadline && <p className="mt-1 text-xs text-red-700">⏰ {it.payload.deadline}</p>}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
