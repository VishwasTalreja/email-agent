export interface AgentMeta {
  key: string;
  name: string;
  role: string;
  ai: boolean;
  icon: string;
}

/** Display metadata for each agent, in pipeline order. */
export const AGENT_META: AgentMeta[] = [
  { key: "orchestrator", name: "Orchestrator", role: "Runs each sync batch and hands every email from agent to agent", ai: false, icon: "🧭" },
  { key: "monitoring", name: "Email Monitoring", role: "Fetches new Gmail messages, extracts content, defangs links, drops duplicates", ai: false, icon: "📥" },
  { key: "classification", name: "Classification", role: "Critical / Important / Normal / Promotional / Spam", ai: true, icon: "🏷️" },
  { key: "filtering", name: "Filtering", role: "Silences promos & spam, rescues important mail with promo wording", ai: false, icon: "🧹" },
  { key: "context", name: "Context", role: "Summary, thread history, deadlines (quoted), urgency, reply draft", ai: true, icon: "🧠" },
  { key: "human_review", name: "Human Review", role: "Refers ambiguous, financial, academic, professional & suspicious mail to you", ai: false, icon: "🙋" },
  { key: "reply", name: "Reply", role: "Drafts ready-to-send replies; auto-sends only emails matching your rules (safety checks apply), otherwise waits for your Send click", ai: true, icon: "✉️" },
  { key: "notification", name: "Notification", role: "Assigns P0–P3 and delivers immediately, as digest, or in daily summary", ai: false, icon: "🔔" },
];

export const agentMeta = (key: string) => AGENT_META.find((a) => a.key === key) ?? { key, name: key, role: "", ai: false, icon: "•" };

export const STATUS_STYLE: Record<string, string> = {
  ok: "bg-emerald-100 text-emerald-800",
  fallback: "bg-amber-100 text-amber-900",
  skipped: "bg-slate-100 text-slate-600",
  error: "bg-red-100 text-red-800",
};
