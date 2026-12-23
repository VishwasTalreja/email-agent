import type { OAuth2Client } from "google-auth-library";
import type { MailSource } from "@/lib/agents/monitoring-agent";
import type { RawEmail, ThreadMessage } from "@/lib/agents/types";
import { header, parseAddress, toRawEmail, type GmailMessage } from "./parse";

const API = "https://gmail.googleapis.com/gmail/v1/users/me";

/**
 * Read-only Gmail mail source. Uses only GET endpoints (messages.list, messages.get,
 * threads.get). It never sends, deletes, archives, labels or otherwise modifies mail.
 */
export class GmailSource implements MailSource {
  constructor(
    private readonly client: Pick<OAuth2Client, "request">,
    private readonly opts: { query?: string; maxResults?: number; skipIds?: (ids: string[]) => Promise<Set<string>> } = {},
  ) {}

  private async get<T>(url: string, params?: Record<string, string | number | string[]>): Promise<T> {
    const qs = params ? serialize(params) : "";
    const res = await this.client.request<T>({ url: qs ? `${url}?${qs}` : url, method: "GET" });
    return res.data;
  }

  async fetchRecent(): Promise<RawEmail[]> {
    const list = await this.get<{ messages?: { id: string; threadId: string }[] }>(`${API}/messages`, {
      q: this.opts.query ?? "in:inbox newer_than:3d",
      maxResults: this.opts.maxResults ?? 25,
    });
    let ids = (list.messages ?? []).map((m) => m.id);
    if (this.opts.skipIds) {
      const known = await this.opts.skipIds(ids);
      ids = ids.filter((id) => !known.has(id)); // avoid re-downloading already processed mail
    }

    const out: RawEmail[] = [];
    for (const id of ids) {
      const msg = await this.get<GmailMessage>(`${API}/messages/${id}`, { format: "full" });
      if (msg.labelIds?.includes("DRAFT")) continue;
      if (msg.labelIds?.includes("SENT") && !msg.labelIds.includes("INBOX")) continue;
      const history = await this.threadHistory(msg);
      out.push(toRawEmail(msg, history));
    }
    return out;
  }

  private async threadHistory(msg: GmailMessage): Promise<ThreadMessage[]> {
    const thread = await this.get<{ messages?: GmailMessage[] }>(`${API}/threads/${msg.threadId}`, {
      format: "metadata",
      metadataHeaders: ["From", "Subject"],
    });
    const msgs = thread.messages ?? [];
    const idx = msgs.findIndex((m) => m.id === msg.id);
    return msgs
      .slice(0, idx === -1 ? msgs.length : idx)
      .slice(-5)
      .map((m) => ({
        fromAddress: parseAddress(header(m, "From") ?? "").address,
        subject: header(m, "Subject") ?? "",
        snippet: m.snippet ?? "",
        sentByUser: m.labelIds?.includes("SENT") ?? false,
        receivedAt: new Date(Number(m.internalDate ?? 0)),
      }));
  }
}

function serialize(params: Record<string, unknown>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (Array.isArray(v)) v.forEach((x) => sp.append(k, String(x)));
    else if (v !== undefined) sp.append(k, String(v));
  }
  return sp.toString();
}
