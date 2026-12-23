import { describe, expect, it } from "vitest";
import { parseAddress, toRawEmail, type GmailMessage } from "@/lib/gmail/parse";
import { GmailSource } from "@/lib/gmail/source";

const b64 = (s: string) => Buffer.from(s).toString("base64url");

const message: GmailMessage = {
  id: "m1",
  threadId: "t1",
  labelIds: ["INBOX", "UNREAD"],
  internalDate: String(Date.parse("2026-12-18T08:00:00Z")),
  payload: {
    mimeType: "multipart/mixed",
    headers: [
      { name: "From", value: '"Dr. Sara Ahmed" <Sara.Ahmed@University.edu>' },
      { name: "Subject", value: "Assignment 3" },
      { name: "To", value: "me@student.edu" },
      { name: "Reply-To", value: "other@else.com" },
    ],
    parts: [
      {
        mimeType: "multipart/alternative",
        parts: [
          { mimeType: "text/plain", body: { data: b64("Due tomorrow.") } },
          { mimeType: "text/html", body: { data: b64("<p>Due <b>tomorrow</b>.</p>") } },
        ],
      },
      { mimeType: "application/pdf", filename: "brief.pdf", body: { attachmentId: "att1", size: 1000 } },
    ],
  },
};

describe("Gmail parsing", () => {
  it("parses headers, prefers text/plain, records attachment names only", () => {
    const raw = toRawEmail(message);
    expect(raw).toMatchObject({
      externalId: "m1",
      threadId: "t1",
      fromName: "Dr. Sara Ahmed",
      fromAddress: "sara.ahmed@university.edu",
      subject: "Assignment 3",
      bodyText: "Due tomorrow.",
      attachmentNames: ["brief.pdf"],
      link: "https://mail.google.com/mail/u/0/#all/m1",
    });
    expect(raw.headers?.["reply-to"]).toBe("other@else.com");
  });

  it("falls back to stripped HTML", () => {
    const html: GmailMessage = { ...message, payload: { ...message.payload, parts: [{ mimeType: "text/html", body: { data: b64("<p>Hello <b>there</b></p>") } }] } };
    expect(toRawEmail(html).bodyText).toBe("Hello there");
  });

  it("parses bare addresses", () => {
    expect(parseAddress("x@y.com")).toEqual({ name: null, address: "x@y.com" });
  });
});

describe("GmailSource (read-only)", () => {
  it("uses only GET requests, skips known ids and builds thread history", async () => {
    const requests: { url: string; method?: string }[] = [];
    const client = {
      request: async ({ url, method }: { url: string; method?: string }) => {
        requests.push({ url, method });
        if (url.includes("/messages?")) return { data: { messages: [{ id: "m1", threadId: "t1" }, { id: "known", threadId: "t2" }] } };
        if (url.includes("/messages/m1")) return { data: message };
        if (url.includes("/threads/t1"))
          return {
            data: {
              messages: [
                { id: "m0", threadId: "t1", labelIds: ["SENT"], snippet: "my question", internalDate: "1", payload: { headers: [{ name: "From", value: "me@student.edu" }, { name: "Subject", value: "Q" }] } },
                message,
              ],
            },
          };
        throw new Error("unexpected " + url);
      },
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const src = new GmailSource(client as any, { skipIds: async () => new Set(["known"]) });
    const out = await src.fetchRecent();
    expect(out).toHaveLength(1);
    expect(out[0].threadHistory).toEqual([expect.objectContaining({ sentByUser: true, snippet: "my question" })]);
    expect(requests.every((r) => r.method === "GET")).toBe(true);
    expect(requests.some((r) => r.url.includes("/messages/known"))).toBe(false);
    expect(requests[0].url).toContain("q=in%3Ainbox+newer_than%3A3d");
  });
});
