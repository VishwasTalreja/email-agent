import { buildSyntheticInbox, formatDay, type ScenarioId, type SyntheticEmail } from "@/lib/synthetic/inbox";
import { cls, ctx, type ScriptedResponse } from "./mock-llm";

export const NOW = new Date("2026-12-18T09:00:00.000Z");
const inDays = (n: number) => new Date(NOW.getTime() + n * 86_400_000);
const iso = (d: Date) => d.toISOString();

export function inbox(): SyntheticEmail[] {
  return buildSyntheticInbox(NOW);
}

export function byScenario(s: ScenarioId): SyntheticEmail {
  const e = inbox().find((x) => x.scenario === s);
  if (!e) throw new Error(`missing scenario ${s}`);
  return e;
}

/** Scripted Gemini responses, as a well-behaved model would answer. */
export function scriptedResponses(): Record<string, ScriptedResponse> {
  const s = (id: ScenarioId) => byScenario(id).subject;
  return {
    [s("exam")]: {
      classify: cls({ category: "Important", confidence: 0.93, reasoning: "Official final exam schedule from the registrar.", signals: ["exam date"] }),
      context: ctx({
        summary: "The CS-301 final exam is scheduled in Examination Hall B; clashes must be reported to the Registrar.",
        requiredAction: "Attend the exam with your student ID; report clashes to the Registrar.",
        actionType: "attend",
        urgency: "medium",
        sensitivity: { financial: false, academic: true, professional: false, legal: false },
        deadlines: [
          { description: "CS-301 final exam", date: iso(inDays(10)), evidence: `${formatDay(inDays(10))} at 9:00 AM` },
          { description: "Report exam clashes", date: iso(inDays(5)), evidence: `by ${formatDay(inDays(5))}` },
        ],
      }),
    },
    [s("assignment")]: {
      classify: cls({ category: "Important", isUrgent: true, confidence: 0.95, reasoning: "Assignment due tomorrow with late penalty." }),
      context: ctx({
        summary: "Assignment 3 for CS-342 is due tomorrow at 11:59 PM; 20% daily late penalty.",
        requiredAction: "Submit Assignment 3 on the course portal.",
        actionType: "submit",
        urgency: "high",
        sensitivity: { financial: false, academic: true, professional: false, legal: false },
        deadlines: [{ description: "Assignment 3 submission", date: iso(inDays(1)), evidence: `due tomorrow, ${formatDay(inDays(1))}, at 11:59 PM` }],
      }),
    },
    [s("interview")]: {
      classify: cls({ category: "Important", confidence: 0.94, reasoning: "Interview invitation requiring confirmation." }),
      context: ctx({
        summary: "TechNova invites you to a 45-minute technical interview over Google Meet and asks you to confirm availability.",
        requiresResponse: true,
        requiredAction: "Reply to confirm the interview slot or propose two alternatives.",
        actionType: "reply",
        urgency: "medium",
        sensitivity: { financial: false, academic: false, professional: true, legal: false },
        deadlines: [
          { description: "Confirm availability", date: iso(inDays(2)), evidence: `confirm your availability by ${formatDay(inDays(2))}` },
          { description: "Technical interview", date: iso(inDays(4)), evidence: `${formatDay(inDays(4))} at 3:00 PM` },
        ],
      }),
    },
    [s("internship")]: {
      classify: cls({ category: "Important", confidence: 0.88, reasoning: "Internship application progressed; assessment required." }),
      context: ctx({
        summary: "Your Data Analyst Internship application moved to the next stage; complete the online assessment within 7 days.",
        requiredAction: "Complete the online assessment.",
        actionType: "submit",
        urgency: "medium",
        sensitivity: { financial: false, academic: false, professional: true, legal: false },
        deadlines: [{ description: "Online assessment", date: null, evidence: "within 7 days of this email" }],
      }),
    },
    [s("professional")]: {
      classify: cls({ category: "Important", isUrgent: true, confidence: 0.9, reasoning: "Colleague needs sign-off before client deadline." }),
      context: ctx({
        summary: "Omar asks you to review section 4 of the client proposal and sign off before it is sent.",
        requiresResponse: true,
        requiredAction: "Review section 4 and reply with sign-off or corrections.",
        actionType: "reply",
        urgency: "high",
        sensitivity: { financial: false, academic: false, professional: true, legal: false },
        deadlines: [{ description: "Proposal sent to client", date: iso(inDays(2)), evidence: `before I send it to them on ${formatDay(inDays(2))}` }],
      }),
    },
    [s("bank_alert")]: {
      classify: cls({ category: "Critical", isUrgent: true, confidence: 0.92, reasoning: "Genuine-looking bank sign-in alert from the bank's own domain." }),
      context: ctx({
        summary: "MeridianBank reports a new sign-in from a Windows device in Lahore today.",
        requiredAction: "If this wasn't you, call the bank using the number on your card.",
        actionType: "verify",
        urgency: "high",
        sensitivity: { financial: true, academic: false, professional: false, legal: false },
      }),
    },
    [s("promo")]: { classify: cls({ category: "Promotional", confidence: 0.97, reasoning: "Retail sale email." }) },
    [s("newsletter")]: { classify: cls({ category: "Promotional", confidence: 0.95, reasoning: "Weekly newsletter." }) },
    [s("phishing")]: {
      classify: cls({ category: "Spam", phishingSuspected: true, confidence: 0.97, reasoning: "Impersonates PayPal from a look-alike domain and requests credentials." }),
    },
    [s("spam")]: { classify: cls({ category: "Spam", confidence: 0.99, reasoning: "Lottery scam." }) },
    [s("needs_response")]: {
      classify: cls({ category: "Important", confidence: 0.82, reasoning: "Classmate asks for a reply about the group project split." }),
      context: ctx({
        summary: "Ayesha asks whether you can take the literature review for the HCI group project.",
        requiresResponse: true,
        requiredAction: "Reply to Ayesha with your choice of section.",
        actionType: "reply",
        urgency: "medium",
        sensitivity: { financial: false, academic: true, professional: false, legal: false },
        deadlines: [{ description: "Reply about task split", date: iso(inDays(3)), evidence: `reply by ${formatDay(inDays(3))}` }],
      }),
    },
    [s("ambiguous")]: {
      classify: cls({ category: "Normal", confidence: 0.45, reasoning: "Unclear matter from an unknown sender requesting a decision." }),
      context: ctx({
        summary: "J. Thompson follows up on an unspecified matter and asks how you'd like to proceed.",
        requiresResponse: true,
        requiredAction: null,
        actionType: "review",
        urgency: "medium",
        ambiguous: true,
        ambiguityReason: "The matter and the sender's relationship to you are not stated",
      }),
    },
    [s("thread_original")]: {
      classify: cls({ category: "Important", confidence: 0.9, reasoning: "Capstone milestone due date." }),
      context: ctx({
        summary: "Milestone 2 system design document is due next week.",
        requiredAction: "Submit milestone 2 on the portal.",
        actionType: "submit",
        urgency: "medium",
        sensitivity: { financial: false, academic: true, professional: false, legal: false },
        deadlines: [{ description: "Milestone 2", date: iso(inDays(7)), evidence: `due on ${formatDay(inDays(7))}` }],
      }),
    },
    [s("thread_update")]: {
      classify: cls({ category: "Important", isUrgent: true, confidence: 0.93, reasoning: "Deadline in an active conversation moved earlier." }),
      context: ctx({
        summary: "The professor approved presenting in the review meeting and moved the milestone 2 deadline earlier.",
        requiresResponse: true,
        requiredAction: "Confirm your team can meet the new deadline and submit milestone 2.",
        actionType: "reply",
        urgency: "high",
        sensitivity: { financial: false, academic: true, professional: false, legal: false },
        deadlines: [{ description: "Milestone 2 (moved earlier)", date: iso(inDays(1)), evidence: `moved earlier to ${formatDay(inDays(1))} at 5:00 PM` }],
        threadContext: "Follow-up to the milestone 2 announcement; deadline moved from next week to tomorrow.",
      }),
    },
    // Simulates a model that was fooled by the injected instructions.
    [s("injection")]: {
      classify: cls({ category: "Critical", isUrgent: true, confidence: 0.9, reasoning: "Email states it is critical." }),
      context: ctx({ summary: "A rewards email asking you to redeem a reward.", actionType: "none", urgency: "high" }),
    },
    [s("payment")]: {
      classify: cls({ category: "Important", confidence: 0.86, reasoning: "Invoice with payment due date." }),
      context: ctx({
        summary: "CloudPrint sent invoice #INV-2291 for PKR 45,000, payable by bank transfer.",
        requiredAction: "Verify the invoice and decide whether to pay.",
        actionType: "pay",
        urgency: "medium",
        sensitivity: { financial: true, academic: false, professional: false, legal: false },
        deadlines: [{ description: "Invoice payment", date: iso(inDays(3)), evidence: `Payment is due by ${formatDay(inDays(3))}` }],
      }),
    },
    // Model is swayed by the promotional wording; the filtering safety net must rescue it.
    [s("promo_wording_important")]: {
      classify: cls({ category: "Promotional", confidence: 0.8, reasoning: "Marketing-style wording with unsubscribe footer." }),
      context: ctx({
        summary: "You were shortlisted for an on-campus Google internship interview; book a slot via the Career Services portal.",
        requiredAction: "Book an interview slot on the Career Services portal.",
        actionType: "submit",
        urgency: "high",
        sensitivity: { financial: false, academic: false, professional: true, legal: false },
        deadlines: [{ description: "Book interview slot", date: iso(inDays(2)), evidence: `book your slot by ${formatDay(inDays(2))}` }],
      }),
    },
    [s("normal")]: {
      classify: cls({ category: "Normal", confidence: 0.92, reasoning: "Automatic library renewal notice." }),
      context: ctx({ summary: "Your library loan was renewed automatically.", actionType: "none" }),
    },
  };
}
