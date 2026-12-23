/**
 * Email Monitoring Agent — receives new emails from a mail source, extracts safe
 * content and prevents duplicate processing.
 */
import { contentHash, defangUrls, extractUrls, truncate } from "@/lib/security/sanitize";
import type { EmailStore } from "./store";
import type { ExtractedEmail, RawEmail } from "./types";

export interface MailSource {
  /** Fetch recent inbox messages. Must be read-only. */
  fetchRecent(): Promise<RawEmail[]>;
}

const MAX_BODY_CHARS = 8_000;
const DUPLICATE_WINDOW_DAYS = 14;

export type DuplicateCheck =
  | { kind: "new" }
  | { kind: "already_processed" }
  | { kind: "duplicate_content"; ofId: string; ofExternalId: string };

export class MonitoringAgent {
  constructor(private readonly store: EmailStore) {}

  extract(raw: RawEmail): ExtractedEmail {
    const body = raw.bodyText.replace(/\r\n/g, "\n").trim();
    const urls = extractUrls(body);
    return {
      ...raw,
      bodyText: body,
      attachmentNames: raw.attachmentNames ?? [],
      contentHash: contentHash(raw.fromAddress, raw.subject, body),
      safeBody: truncate(defangUrls(body), MAX_BODY_CHARS),
      urls,
      snippet: body.replace(/\s+/g, " ").slice(0, 200),
    };
  }

  async checkDuplicate(email: ExtractedEmail, opts: { reprocess?: boolean } = {}): Promise<DuplicateCheck> {
    if (!opts.reprocess && (await this.store.hasExternalId(email.externalId))) return { kind: "already_processed" };
    const since = new Date(email.receivedAt.getTime() - DUPLICATE_WINDOW_DAYS * 86_400_000);
    const match = await this.store.findByContentHash(email.contentHash, since, email.externalId);
    if (match) return { kind: "duplicate_content", ofId: match.id, ofExternalId: match.externalId };
    return { kind: "new" };
  }

  /** Remove duplicates inside one batch (same message id delivered twice). */
  dedupeBatch(raws: RawEmail[]): RawEmail[] {
    const seen = new Set<string>();
    return raws.filter((r) => (seen.has(r.externalId) ? false : (seen.add(r.externalId), true)));
  }
}
