const PRIORITY_STYLES: Record<string, string> = {
  P0: "bg-red-600 text-white",
  P1: "bg-orange-500 text-white",
  P2: "bg-amber-100 text-amber-900 ring-1 ring-amber-300",
  P3: "bg-slate-100 text-slate-700 ring-1 ring-slate-200",
  IGNORED: "bg-slate-50 text-slate-400 ring-1 ring-slate-200",
};
const PRIORITY_LABEL: Record<string, string> = {
  P0: "P0 · Critical",
  P1: "P1 · Urgent",
  P2: "P2 · Important",
  P3: "P3 · Info",
  IGNORED: "Ignored",
};
const CATEGORY_STYLES: Record<string, string> = {
  Critical: "text-red-700 bg-red-50 ring-red-200",
  Important: "text-orange-700 bg-orange-50 ring-orange-200",
  Normal: "text-slate-700 bg-slate-50 ring-slate-200",
  Promotional: "text-violet-700 bg-violet-50 ring-violet-200",
  Spam: "text-rose-700 bg-rose-50 ring-rose-200",
};

export function PriorityBadge({ priority, corrected }: { priority: string | null; corrected?: boolean }) {
  const p = priority ?? "P3";
  return (
    <span className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-semibold ${PRIORITY_STYLES[p] ?? PRIORITY_STYLES.P3}`}>
      {PRIORITY_LABEL[p] ?? p}
      {corrected && <span title="Corrected by you">✎</span>}
    </span>
  );
}

export function CategoryBadge({ category }: { category: string | null }) {
  if (!category) return null;
  return (
    <span className={`inline-flex rounded-md px-2 py-0.5 text-xs font-medium ring-1 ${CATEGORY_STYLES[category] ?? CATEGORY_STYLES.Normal}`}>
      {category}
    </span>
  );
}

export function Flag({ children, tone = "slate" }: { children: React.ReactNode; tone?: "slate" | "red" | "amber" | "blue" | "green" }) {
  const tones = {
    slate: "bg-slate-100 text-slate-700",
    red: "bg-red-100 text-red-800",
    amber: "bg-amber-100 text-amber-900",
    blue: "bg-sky-100 text-sky-800",
    green: "bg-emerald-100 text-emerald-800",
  };
  return <span className={`inline-flex rounded px-1.5 py-0.5 text-[11px] font-medium ${tones[tone]}`}>{children}</span>;
}
