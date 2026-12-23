/**
 * Sending replies through Gmail. Only ever called from an explicit user action
 * (POST /api/emails/[id]/send-reply) — the agents never send anything themselves.
 */
import type { OAuth2Client } from "google-auth-library";

export const SEND_SCOPE = "https://www.googleapis.com/auth/gmail.send";

export interface ReplyInput {
  to: string;
  subject: string;
  body: string;
  inReplyTo?: string | null;
  threadId?: string | null;
}

/** RFC 2047 encode a header value if it contains non-ASCII characters. */
function encodeHeader(v: string): string {
  return /^[\x00-\x7F]*$/.test(v) ? v : `=?UTF-8?B?${Buffer.from(v, "utf8").toString("base64")}?=`;
}

const stripCrlf = (s: string) => s.replace(/[\r\n]+/g, " ").trim();

export function replySubject(subject: string): string {
  return /^re:/i.test(subject.trim()) ? subject.trim() : `Re: ${subject.trim()}`;
}

/** Build a base64url-encoded RFC 2822 reply message. Header values are CRLF-stripped (no header injection). */
export function buildReplyRaw(input: ReplyInput): string {
  const to = stripCrlf(input.to);
  if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(to)) throw new Error("Invalid recipient address");
  const headers = [
    `To: ${to}`,
    `Subject: ${encodeHeader(stripCrlf(replySubject(input.subject)))}`,
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
  ];
  if (input.inReplyTo) {
    const id = stripCrlf(input.inReplyTo);
    headers.push(`In-Reply-To: ${id}`, `References: ${id}`);
  }
  const body = Buffer.from(input.body.replace(/\r?\n/g, "\r\n"), "utf8").toString("base64").replace(/.{76}/g, "$&\r\n");
  return Buffer.from(`${headers.join("\r\n")}\r\n\r\n${body}`, "utf8").toString("base64url");
}

/** Placeholders like [your availability] that the user must fill in before sending. */
export function findPlaceholders(body: string): string[] {
  return Array.from(new Set(body.match(/\[[^\]\n]{2,60}\]/g) ?? []));
}

export async function sendReply(client: Pick<OAuth2Client, "request">, input: ReplyInput): Promise<{ id: string; threadId: string }> {
  const res = await client.request<{ id: string; threadId: string }>({
    url: "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
    method: "POST",
    data: { raw: buildReplyRaw(input), ...(input.threadId ? { threadId: input.threadId } : {}) },
  });
  return res.data;
}
