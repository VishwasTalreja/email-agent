/**
 * Human Review Agent — decides which emails must be referred to the user because they
 * are ambiguous, sensitive (financial / academic / professional / legal), suspicious,
 * or could not be analysed by AI. Deterministic: no LLM call.
 */
import type { HeuristicSignals } from "@/lib/security/sanitize";
import type { Classification, EmailContext, FilterDecision, ReviewDecision } from "./types";

const LOW_CONFIDENCE = 0.6;

export class HumanReviewAgent {
  decide(input: {
    classification: Classification;
    context: EmailContext | null;
    filter: FilterDecision;
    heuristics: HeuristicSignals;
    injectionDetected: boolean;
    aiStatus: "ok" | "fallback" | "skipped";
  }): ReviewDecision {
    const { classification: c, context: x, filter: f, heuristics: h } = input;
    const reasons: string[] = [];

    // Ignored spam/promo is not escalated (it stays visible in the spam history).
    if (f.ignore) return { needsReview: false, reasons };

    if (input.aiStatus === "fallback") reasons.push("AI analysis unavailable — please review manually.");
    if (input.injectionDetected) reasons.push("Email contains text that tries to instruct the AI (possible prompt injection).");
    if (c.phishingSuspected || h.phishing.length > 0) reasons.push("Possible phishing indicators — verify the sender through an official channel.");
    if (f.rescued) reasons.push(`Possibly important despite ${c.category.toLowerCase()} classification: ${f.reason}`);
    if (c.confidence < LOW_CONFIDENCE) reasons.push(`Low classification confidence (${c.confidence.toFixed(2)}).`);
    if (x?.ambiguous) reasons.push(`Ambiguous: ${x.ambiguityReason ?? "intent or required action unclear"}.`);

    if (x) {
      const decision = x.requiresResponse || x.actionType === "pay" || x.actionType === "reply" || x.actionType === "verify";
      if (h.payment || x.actionType === "pay") reasons.push("Payment request — requires your approval before anything is paid.");
      else if (x.sensitivity.financial && decision) reasons.push("Financial decision.");
      if (x.sensitivity.academic && decision) reasons.push("Academic decision requires your input.");
      if (x.sensitivity.professional && decision) reasons.push("Professional decision requires your input.");
      if (x.sensitivity.legal) reasons.push("Legal matter.");
    }

    const unique = Array.from(new Set(reasons));
    return { needsReview: unique.length > 0, reasons: unique };
  }
}
