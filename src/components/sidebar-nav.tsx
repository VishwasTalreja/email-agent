"use client";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";

export interface NavItem {
  view: string;
  label: string;
  count: number;
  tone?: "red" | "amber" | "slate";
}

export function SidebarNav({ items }: { items: NavItem[] }) {
  const pathname = usePathname();
  const params = useSearchParams();
  const current = pathname === "/" ? (params.get("view") ?? "all") : null;
  return (
    <nav className="flex flex-col gap-0.5" aria-label="Email views">
      {items.map((it) => {
        const active = current === it.view;
        const badge =
          it.tone === "red" && it.count > 0
            ? "bg-red-600 text-white"
            : it.tone === "amber" && it.count > 0
              ? "bg-amber-400 text-amber-950"
              : "bg-slate-200 text-slate-700";
        return (
          <Link
            key={it.view}
            href={it.view === "all" ? "/" : `/?view=${it.view}`}
            className={`flex items-center justify-between rounded-md px-3 py-2 text-sm ${active ? "bg-slate-900 text-white" : "text-slate-700 hover:bg-slate-100"}`}
          >
            <span>{it.label}</span>
            <span className={`min-w-6 rounded-full px-1.5 text-center text-xs font-semibold ${active ? "bg-white/20 text-white" : badge}`}>{it.count}</span>
          </Link>
        );
      })}
    </nav>
  );
}
