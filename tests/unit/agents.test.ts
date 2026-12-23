import { describe, expect, it } from "vitest";
import { verifyDeadlines, nextDeadline } from "@/lib/agents/context-agent";
import { FilteringAgent, senderMatches } from "@/lib/agents/filtering-agent";
import { HumanReviewAgent } from "@/lib/agents/human-review-agent";
import { computePriority } from "@/lib/agents/notification-agent";
import { ClassificationAgent } from "@/lib/agents/classification-agent";
import { MonitoringAgent } from "@/lib/agents/monitoring-agent";
import { InMemoryEmailStore } from "@/lib/agents/memory-store";
import { DEFAULT_PREFERENCES } from "@/lib/agents/types";
import type { HeuristicSignals } from "@/lib/security/sanitize";
import { cls, ctx } from "../helpers/mock-llm";

const noSignals: HeuristicSignals = { phishing: [], promotional: [], important: [], financial: false, payment: false };
const NOW = new Date("2026-12-18T09:00:00Z");

describe("Context agent deadline verification", () => {
  const email = { subject: "Exam", bodyText: "The exam is on Monday, 28 December 2026 at 9:00 AM in Hall B." };
  it("keeps deadlines whose evidence is quoted from the email (case/space-insensitive)", () => {
    const d = verifyDeadlines([{ description: "Exam", date: "2026-12-28T09:00:00Z", evidence: "monday,  28 December 2026 at 9:00 AM" }], email);
    expect(d).toHaveLength(1);
  });
  it("drops invented deadlines", () => {
    expect(verifyDeadlines([{ description: "Exam", date: "2026-12-29", evidence: "29 December" }], email)).toHaveLength(0);
    expect(verifyDeadlines([{ description: "Exam", date: null, evidence: "" }], email)).toHaveLength(0);
  });
  it("nulls unparseable dates but keeps the quoted deadline", () => {
    const d = verifyDeadlines([{ description: "Exam", date: "next-ish", evidence: "28 December 2026" }], email);
    expect(d[0].date).toBeNull();
  });
  it("nextDeadline picks the earliest upcoming date", () => {
    const n = nextDeadline(
      [
        { description: "a", date: "2027-01-05", evidence: "x" },
        { description: "b", date: "2026-12-20", evidence: "y" },
        { description: "old", date: "2026-11-01", evidence: "z" },
      ],
      NOW,
    );
    expect(n?.toISOString().slice(0, 10)).toBe("2026-12-20");
  });
});

describe("Filtering agent", () => {
  const f = new FilteringAgent();
  const base = { heuristics: noSignals, fromAddress: "x@shop.com", preferences: DEFAULT_PREFERENCES };
  it("ignores confident promotional mail", () => {
    expect(f.decide({ ...base, classification: cls({ category: "Promotional", confidence: 0.9 }) }).ignore).toBe(true);
  });
  it("rescues low-confidence promotional mail", () => {
    const d = f.decide({ ...base, classification: cls({ category: "Promotional", confidence: 0.6 }) });
    expect(d).toMatchObject({ ignore: false, rescued: true });
  });
  it("rescues promotional mail with strong importance signals", () => {
    const d = f.decide({ ...base, heuristics: { ...noSignals, important: ["interview"] }, classification: cls({ category: "Promotional", confidence: 0.9 }) });
    expect(d.rescued).toBe(true);
  });
  it("does not rescue phishing even if it mentions a security alert", () => {
    const d = f.decide({
      ...base,
      heuristics: { ...noSignals, important: ["security alert"], phishing: ["look-alike domain"] },
      classification: cls({ category: "Spam", confidence: 0.6, phishingSuspected: true }),
    });
    expect(d.ignore).toBe(true);
  });
  it("lets non-promotional mail through and honours muted senders (except Critical)", () => {
    const prefs = { ...DEFAULT_PREFERENCES, mutedSenders: ["shop.com"] };
    expect(f.decide({ ...base, preferences: prefs, classification: cls({ category: "Normal" }) }).ignore).toBe(true);
    expect(f.decide({ ...base, preferences: prefs, classification: cls({ category: "Critical" }) }).ignore).toBe(false);
  });
  it("senderMatches supports exact address, @domain and bare domain", () => {
    expect(senderMatches(["boss@corp.com"], "Boss@corp.com")).toBe(true);
    expect(senderMatches(["@corp.com"], "a@corp.com")).toBe(true);
    expect(senderMatches(["corp.com"], "a@corp.com")).toBe(true);
    expect(senderMatches(["corp.com"], "a@notcorp.com")).toBe(false);
  });
});

describe("Human review agent", () => {
  const h = new HumanReviewAgent();
  const pass = { ignore: false, reason: "", rescued: false };
  it("no review for a clear, non-sensitive email", () => {
    expect(h.decide({ classification: cls({ category: "Normal" }), context: ctx({}), filter: pass, heuristics: noSignals, injectionDetected: false, aiStatus: "ok" }).needsReview).toBe(false);
  });
  it("refers payment, academic/professional decisions, legal and ambiguous mail", () => {
    const r = h.decide({
      classification: cls({ category: "Important" }),
      context: ctx({ actionType: "pay", requiresResponse: true, ambiguous: true, sensitivity: { financial: true, academic: true, professional: true, legal: true } }),
      filter: pass,
      heuristics: { ...noSignals, payment: true },
      injectionDetected: false,
      aiStatus: "ok",
    });
    const all = r.reasons.join(" | ");
    for (const s of ["Payment request", "Academic decision", "Professional decision", "Legal matter", "Ambiguous"]) expect(all).toContain(s);
  });
  it("never escalates ignored spam", () => {
    expect(h.decide({ classification: cls({ category: "Spam", confidence: 0.2 }), context: null, filter: { ...pass, ignore: true }, heuristics: noSignals, injectionDetected: true, aiStatus: "ok" }).needsReview).toBe(false);
  });
});

describe("Notification priority rules", () => {
  const base = {
    context: null,
    filter: { ignore: false, reason: "", rescued: false },
    review: { needsReview: false, reasons: [] },
    injectionDetected: false,
    nextDeadline: null,
    isVip: false,
    userInThread: false,
    now: NOW,
  };
  it.each([
    ["Critical", false, "P0"],
    ["Important", true, "P1"],
    ["Important", false, "P2"],
    ["Normal", false, "P3"],
  ] as const)("%s (urgent=%s) → %s", (category, isUrgent, expected) => {
    expect(computePriority({ ...base, classification: cls({ category, isUrgent }) })).toBe(expected);
  });
  it("ignored → IGNORED", () => {
    expect(computePriority({ ...base, filter: { ignore: true, reason: "", rescued: false }, classification: cls({ category: "Spam" }) })).toBe("IGNORED");
  });
  it("Important with a deadline within 48h → P1", () => {
    expect(computePriority({ ...base, nextDeadline: new Date(NOW.getTime() + 24 * 3600e3), classification: cls({ category: "Important" }) })).toBe("P1");
  });
  it("review items surface at least at P2; injection caps at P2", () => {
    expect(computePriority({ ...base, review: { needsReview: true, reasons: ["x"] }, classification: cls({ category: "Normal" }) })).toBe("P2");
    expect(computePriority({ ...base, injectionDetected: true, classification: cls({ category: "Critical" }) })).toBe("P2");
  });
  it("reply expected in a conversation the user participates in → at least P2", () => {
    expect(computePriority({ ...base, userInThread: true, context: ctx({ requiresResponse: true }), classification: cls({ category: "Normal" }) })).toBe("P2");
  });
});

describe("Classification fallback (Gemini unavailable)", () => {
  const agent = new ClassificationAgent({ generateStructured: async () => { throw new Error("x"); } });
  it("is conservative", () => {
    expect(agent.fallback({ ...noSignals, phishing: ["a", "b"] }).category).toBe("Spam");
    expect(agent.fallback({ ...noSignals, important: ["security alert"] }).category).toBe("Critical");
    expect(agent.fallback({ ...noSignals, important: ["exam"] }).category).toBe("Important");
    expect(agent.fallback({ ...noSignals, promotional: ["a", "b"] }).category).toBe("Promotional");
    expect(agent.fallback(noSignals)).toMatchObject({ category: "Normal", confidence: 0.3 });
  });
});

describe("Monitoring agent", () => {
  it("extracts safe body, URLs and a stable hash; detects already-processed ids", async () => {
    const store = new InMemoryEmailStore();
    const m = new MonitoringAgent(store);
    const e = m.extract({ externalId: "1", source: "synthetic", fromAddress: "a@b.com", subject: "Hi", bodyText: "See https://x.com/y\r\nthanks", receivedAt: NOW });
    expect(e.urls).toEqual(["https://x.com/y"]);
    expect(e.safeBody).not.toContain("https://");
    expect(e.contentHash).toHaveLength(64);
    expect(await m.checkDuplicate(e)).toEqual({ kind: "new" });
    expect(m.dedupeBatch([e, { ...e }])).toHaveLength(1);
  });
});
