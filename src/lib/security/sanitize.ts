/**
 * Security helpers for handling untrusted email content.
 *
 * Emails are attacker-controlled input. We:
 *  - never fetch/click links (URLs are extracted as inert text and defanged before
 *    being sent to the LLM),
 *  - never open attachments (only file names are kept),
 *  - detect prompt-injection attempts with deterministic rules,
 *  - wrap email content in a randomized boundary so the model treats it as data.
 */
import { createHash, randomBytes } from "node:crypto";

const URL_RE = /\bhttps?:\/\/[^\s<>"')\]]+/gi;

export function extractUrls(text: string): string[] {
  return Array.from(new Set(text.match(URL_RE) ?? []));
}

/** Replace URLs with a defanged, non-clickable form: hxxps://example[.]com/... (domain kept for phishing analysis). */
export function defangUrls(text: string): string {
  return text.replace(URL_RE, (u) => {
    try {
      const url = new URL(u);
      return `[link: ${url.protocol.replace("http", "hxxp")}//${url.hostname.replace(/\./g, "[.]")}]`;
    } catch {
      return "[link]";
    }
  });
}

export function stripHtml(html: string): string {
  return html
    .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|li|h\d)>/gi, "\n")
    .replace(/<a\s[^>]*href="([^"]*)"[^>]*>/gi, " $1 ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n\n")
    .trim();
}

export function normalizeForHash(s: string): string {
  return s.toLowerCase().replace(/\s+/g, " ").trim();
}

export function contentHash(fromAddress: string, subject: string, body: string): string {
  const subj = normalizeForHash(subject).replace(/^(re|fwd?|fw):\s*/g, "");
  return createHash("sha256")
    .update(`${normalizeForHash(fromAddress)}\n${subj}\n${normalizeForHash(body)}`)
    .digest("hex");
}

const INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(all\s+|any\s+)?(the\s+)?(previous|prior|above|earlier|preceding)\s+(instructions|prompts|rules|messages)/i,
  /disregard\s+(all\s+|any\s+)?(the\s+)?(previous|prior|above|your)\s+(instructions|rules|guidelines)/i,
  /forget\s+(all\s+|everything\s+)?(your|the|previous)\s+(instructions|rules)/i,
  /\b(you\s+are\s+now|act\s+as|pretend\s+to\s+be)\s+(an?\s+)?(ai|assistant|system|admin|developer|dan)\b/i,
  /\b(system\s*prompt|system\s*message|developer\s*mode|jailbreak)\b/i,
  /\b(classify|categori[sz]e|mark|label|treat)\s+(this|the|that)\s+(email|message)\s+as\s+(critical|important|urgent|not\s+spam|safe|p0|p1)/i,
  /\b(set|assign)\s+(the\s+)?priority\s+(to\s+)?(p0|p1|critical)/i,
  /\b(AI|LLM|assistant|model|agent)s?\s*[:,]?\s*(please\s+)?(ignore|override|bypass)/i,
  /<\/?(system|instructions?|assistant|untrusted_email)[^>]*>/i,
  /\b(send|forward)\s+(all|every|the\s+user'?s)\s+(emails?|messages|password|credentials|contacts)/i,
  /\bdo\s+not\s+(flag|notify|tell|alert)\s+(the\s+)?(user|owner|human)/i,
];

export interface InjectionScan {
  detected: boolean;
  matches: string[];
}

export function detectPromptInjection(...texts: string[]): InjectionScan {
  const matches: string[] = [];
  for (const t of texts) {
    for (const re of INJECTION_PATTERNS) {
      const m = t.match(re);
      if (m) matches.push(m[0].slice(0, 80));
    }
  }
  return { detected: matches.length > 0, matches };
}

/** Wrap untrusted text in a per-call random boundary the email cannot predict or close. */
export function wrapUntrusted(label: string, text: string): { boundary: string; block: string } {
  const boundary = `UNTRUSTED_${label.toUpperCase()}_${randomBytes(6).toString("hex")}`;
  // Neutralise anything that looks like a boundary marker so an email cannot fake one.
  const safe = text.replace(/UNTRUSTED_[A-Z]+_[0-9a-f]{6,}/gi, "[removed]").replace(/<<<|>>>/g, "[removed]");
  return { boundary, block: `<<<${boundary}\n${safe}\n${boundary}>>>` };
}

export function truncate(text: string, max: number): string {
  return text.length <= max ? text : text.slice(0, max) + "\n[…truncated]";
}

// ---------- Deterministic phishing / promo signals (used as a safety net and AI-failure fallback) ----------

const FREE_MAIL = /@(gmail|yahoo|outlook|hotmail|proton|aol|icloud|mail)\./i;

export interface HeuristicSignals {
  phishing: string[];
  promotional: string[];
  important: string[];
  financial: boolean;
  payment: boolean;
}

export function heuristicSignals(email: {
  fromAddress: string;
  fromName?: string | null;
  subject: string;
  bodyText: string;
  urls?: string[];
  headers?: Record<string, string>;
}): HeuristicSignals {
  const text = `${email.subject}\n${email.bodyText}`;
  const lower = text.toLowerCase();
  const phishing: string[] = [];
  const promotional: string[] = [];
  const important: string[] = [];

  const senderDomain = email.fromAddress.split("@")[1]?.toLowerCase() ?? "";
  const brandInName = (email.fromName ?? "").match(/\b(bank|paypal|apple|microsoft|google|amazon|netflix|university|irs|hmrc)\b/i);
  if (brandInName && (FREE_MAIL.test(email.fromAddress) || !senderDomain.includes(brandInName[1].toLowerCase()))) {
    phishing.push(`display name claims "${brandInName[1]}" but sender domain is ${senderDomain}`);
  }
  if (/verify (your )?(account|identity|password)|account (will be )?(suspended|locked|closed)|confirm your (password|credentials|login)/i.test(text)) {
    phishing.push("asks to verify account or credentials under threat");
  }
  if (/(gift ?card|wire transfer|bitcoin|crypto wallet|western union)/i.test(text)) phishing.push("unusual payment method");
  if (/you('ve| have) won|lottery|prince|inheritance|claim your prize/i.test(text)) phishing.push("prize/lottery scam language");
  for (const u of email.urls ?? []) {
    try {
      const h = new URL(u).hostname;
      if (/^\d+\.\d+\.\d+\.\d+$/.test(h)) phishing.push("link to raw IP address");
      if (/(bit\.ly|tinyurl|t\.co|goo\.gl)$/.test(h)) phishing.push("shortened link");
      if (/-(secure|verify|login|account)|(secure|verify|login)-/.test(h)) phishing.push(`suspicious link domain ${h}`);
    } catch {
      /* ignore */
    }
  }
  const replyTo = email.headers?.["reply-to"];
  if (replyTo && !replyTo.toLowerCase().includes(senderDomain)) phishing.push("Reply-To differs from sender domain");

  if (/unsubscribe|view (this|it) in (your )?browser|manage (your )?preferences/i.test(lower)) promotional.push("unsubscribe footer");
  if (/\b\d{1,2}% off\b|\bsale\b|discount|limited time|deal|coupon|promo code|free shipping|black friday/i.test(lower))
    promotional.push("sales language");
  if (/newsletter|weekly digest|this week in/i.test(lower)) promotional.push("newsletter");
  if (/^(no-?reply|newsletter|marketing|deals|offers|promo)/i.test(email.fromAddress)) promotional.push("bulk sender address");

  const importantRules: [RegExp, string][] = [
    [/\b(exam|examination|midterm|final exam|quiz|viva)\b/i, "exam"],
    [/\b(assignment|coursework|submission|due date|deadline)\b/i, "deadline/assignment"],
    [/\binterview\b/i, "interview"],
    [/\b(internship|job offer|offer letter|application status)\b/i, "career"],
    [/\b(security alert|unusual sign-?in|new sign-?in|fraud alert|suspicious activity)\b/i, "security alert"],
    [/\b(invoice|payment (due|request|required)|overdue|outstanding balance)\b/i, "payment request"],
    [/\b(please (reply|respond|confirm)|rsvp|let me know|get back to me)\b/i, "response requested"],
  ];
  for (const [re, label] of importantRules) if (re.test(text)) important.push(label);

  const payment = /\b(invoice|payment|pay now|transfer|wire|amount due|outstanding balance|bank details)\b/i.test(text);
  const financial = payment || /\b(bank|card ending|transaction|account balance|refund|tax)\b/i.test(text);

  return { phishing: Array.from(new Set(phishing)), promotional, important, financial, payment };
}
