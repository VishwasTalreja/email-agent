/**
 * Filtering Agent — silences promotional mail, newsletters and spam, with a safety
 * net so that important emails using promotional wording are not dropped.
 * Deterministic: no LLM call.
 */
import type { HeuristicSignals } from "@/lib/security/sanitize";
import type { Classification, FilterDecision, Preferences } from "./types";

/** Signals strong enough to rescue an email the classifier called promotional/spam. */
const RESCUE_SIGNALS = new Set(["exam", "interview", "career", "security alert", "payment request", "response requested"]);
const RESCUE_CONFIDENCE = 0.75;

export function senderMatches(list: string[], address: string): boolean {
  const a = address.toLowerCase();
  const domain = a.split("@")[1] ?? "";
  return list.some((entry) => {
    const e = entry.trim().toLowerCase();
    if (!e) return false;
    return e.startsWith("@") ? domain === e.slice(1) : e.includes("@") ? a === e : domain === e;
  });
}

export class FilteringAgent {
  decide(input: {
    classification: Classification;
    heuristics: HeuristicSignals;
    fromAddress: string;
    preferences: Preferences;
  }): FilterDecision {
    const { classification: c, heuristics: h, preferences: p } = input;
    const isVip = senderMatches(p.vipSenders, input.fromAddress);
    const isMuted = senderMatches(p.mutedSenders, input.fromAddress);

    if (c.category === "Promotional" || c.category === "Spam") {
      const phishing = c.phishingSuspected || h.phishing.length > 0;
      if (phishing && c.category === "Spam") {
        return { ignore: true, reason: "Spam / suspected phishing — no notification. Do not click links in this email.", rescued: false };
      }
      if (isVip) return { ignore: false, reason: "Sender is on your VIP list.", rescued: true };
      const strong = h.important.filter((s) => RESCUE_SIGNALS.has(s));
      if (strong.length > 0 && !phishing) {
        return {
          ignore: false,
          reason: `Classified ${c.category} but contains important signals (${strong.join(", ")}).`,
          rescued: true,
        };
      }
      if (c.confidence < RESCUE_CONFIDENCE && !phishing) {
        return { ignore: false, reason: `Low-confidence ${c.category} classification (${c.confidence.toFixed(2)}).`, rescued: true };
      }
      return {
        ignore: true,
        reason: c.category === "Spam" ? "Spam — no notification." : "Promotional / newsletter — no notification.",
        rescued: false,
      };
    }

    if (isMuted && c.category !== "Critical") {
      return { ignore: true, reason: "Sender is muted in your preferences.", rescued: false };
    }
    return { ignore: false, reason: "Passed filtering.", rescued: false };
  }
}
