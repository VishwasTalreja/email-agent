import { describe, expect, it } from "vitest";
import { buildReplyRaw, findPlaceholders, replySubject, sendReply } from "@/lib/gmail/send";

const decode = (raw: string) => Buffer.from(raw, "base64url").toString("utf8");

describe("Gmail reply", () => {
  it("builds a threaded RFC 2822 reply", () => {
    const mime = decode(buildReplyRaw({ to: "hina@technova.io", subject: "Interview Invitation", body: "Hi Hina,\nConfirmed.", inReplyTo: "<abc@mail.technova.io>" }));
    expect(mime).toContain("To: hina@technova.io\r\n");
    expect(mime).toContain("Subject: Re: Interview Invitation\r\n");
    expect(mime).toContain("In-Reply-To: <abc@mail.technova.io>\r\n");
    expect(mime).toContain("References: <abc@mail.technova.io>\r\n");
    const body = mime.split("\r\n\r\n")[1].replace(/\r\n/g, "");
    expect(Buffer.from(body, "base64").toString("utf8")).toBe("Hi Hina,\r\nConfirmed.");
  });

  it("does not double the Re: prefix and encodes non-ASCII subjects", () => {
    expect(replySubject("RE: Hello")).toBe("RE: Hello");
    expect(decode(buildReplyRaw({ to: "a@b.com", subject: "Café 🎉", body: "x" }))).toMatch(/Subject: =\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=/);
  });

  it("blocks header injection via recipient or subject", () => {
    expect(() => buildReplyRaw({ to: "a@b.com\r\nBcc: evil@x.com", subject: "s", body: "x" })).toThrow();
    const mime = decode(buildReplyRaw({ to: "a@b.com", subject: "Hi\r\nBcc: evil@x.com", body: "x" }));
    expect(mime).not.toMatch(/^Bcc:/m);
  });

  it("finds unfilled placeholders", () => {
    expect(findPlaceholders("I confirm [your availability]. [your availability] Thanks")).toEqual(["[your availability]"]);
    expect(findPlaceholders("No placeholders here.")).toEqual([]);
  });

  it("sends via the Gmail messages.send endpoint in the original thread", async () => {
    const calls: { url: string; method?: string; data?: { raw: string; threadId?: string } }[] = [];
    const client = { request: async (o: (typeof calls)[number]) => (calls.push(o), { data: { id: "sent1", threadId: "t1" } }) };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const r = await sendReply(client as any, { to: "a@b.com", subject: "Q", body: "Yes", threadId: "t1" });
    expect(r.id).toBe("sent1");
    expect(calls[0].method).toBe("POST");
    expect(calls[0].url).toBe("https://gmail.googleapis.com/gmail/v1/users/me/messages/send");
    expect(calls[0].data?.threadId).toBe("t1");
  });
});
