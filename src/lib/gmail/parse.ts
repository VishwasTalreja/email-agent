/**
 * Parse Gmail API message resources into RawEmail. Attachments are never downloaded
 * or opened: only their file names are kept.
 */
import type { RawEmail, ThreadMessage } from "@/lib/agents/types";
import { stripHtml } from "@/lib/security/sanitize";

export interface GmailHeader {
  name: string;
  value: string;
}
export interface GmailPart {
  mimeType?: string;
  filename?: string;
  headers?: GmailHeader[];
  body?: { data?: string; size?: number; attachmentId?: string };
  parts?: GmailPart[];
}
export interface GmailMessage {
  id: string;
  threadId: string;
  labelIds?: string[];
  snippet?: string;
  internalDate?: string;
  payload?: GmailPart;
}

export function decodeBase64Url(data: string): string {
  return Buffer.from(data.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
}

export function header(msg: { payload?: GmailPart }, name: string): string | undefined {
  return msg.payload?.headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value;
}

export function parseAddress(from: string): { name: string | null; address: string } {
  const m = from.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
  if (m) return { name: m[1].trim() || null, address: m[2].trim().toLowerCase() };
  return { name: null, address: from.trim().toLowerCase() };
}

function walk(part: GmailPart | undefined, out: { plain: string[]; html: string[]; attachments: string[] }) {
  if (!part) return;
  if (part.filename && (part.body?.attachmentId || part.filename.length > 0)) {
    if (part.filename) out.attachments.push(part.filename);
  } else if (part.mimeType === "text/plain" && part.body?.data) {
    out.plain.push(decodeBase64Url(part.body.data));
  } else if (part.mimeType === "text/html" && part.body?.data) {
    out.html.push(decodeBase64Url(part.body.data));
  }
  for (const p of part.parts ?? []) walk(p, out);
}

export function extractBody(msg: GmailMessage): { text: string; attachments: string[] } {
  const out = { plain: [] as string[], html: [] as string[], attachments: [] as string[] };
  walk(msg.payload, out);
  const text = out.plain.length ? out.plain.join("\n") : out.html.length ? stripHtml(out.html.join("\n")) : (msg.snippet ?? "");
  return { text, attachments: out.attachments };
}

export function toRawEmail(msg: GmailMessage, threadHistory: ThreadMessage[] = []): RawEmail {
  const from = parseAddress(header(msg, "From") ?? "unknown@unknown");
  const { text, attachments } = extractBody(msg);
  const dateHeader = header(msg, "Date");
  const received = msg.internalDate ? new Date(Number(msg.internalDate)) : dateHeader ? new Date(dateHeader) : new Date();
  const headers: Record<string, string> = {};
  const replyTo = header(msg, "Reply-To");
  if (replyTo) headers["reply-to"] = replyTo;
  return {
    externalId: msg.id,
    source: "gmail",
    threadId: msg.threadId,
    fromName: from.name,
    fromAddress: from.address,
    to: header(msg, "To") ?? null,
    subject: header(msg, "Subject") ?? "(no subject)",
    bodyText: text,
    receivedAt: received,
    link: `https://mail.google.com/mail/u/0/#all/${msg.id}`,
    messageIdHeader: header(msg, "Message-ID") ?? header(msg, "Message-Id") ?? null,
    attachmentNames: attachments,
    threadHistory,
    headers,
  };
}
