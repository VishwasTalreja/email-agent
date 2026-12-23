import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { getAuthorizedClient, getConnection } from "@/lib/gmail/oauth";
import { findPlaceholders, replySubject, sendReply } from "@/lib/gmail/send";
import { getStore } from "@/lib/server/services";
import { logger } from "@/lib/logger";

const Body = z.object({
  body: z.string().trim().min(1, "Reply is empty").max(10_000),
  /** Must be true: the user clicked Send and confirmed the dialog. */
  confirm: z.literal(true),
});

/**
 * Send a reply to the original sender via Gmail. Only runs on an explicit, confirmed
 * user action. Guards: Gmail-sourced email only, one reply per email, never to emails
 * flagged as phishing / prompt injection, no unfilled [placeholders], send scope granted.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: parsed.error.issues[0]?.message ?? "Invalid request" }, { status: 400 });

  const email = await prisma.email.findUnique({ where: { id } });
  if (!email) return Response.json({ error: "Not found" }, { status: 404 });
  if (email.source !== "gmail") return Response.json({ error: "Only Gmail emails can be replied to." }, { status: 400 });
  if (email.replySentAt) return Response.json({ error: "A reply was already sent for this email." }, { status: 409 });
  if (email.phishingSuspected || email.injectionDetected) {
    return Response.json({ error: "Replies are blocked for emails flagged as phishing or prompt injection. Reply manually in Gmail if you are sure." }, { status: 400 });
  }
  const placeholders = findPlaceholders(parsed.data.body);
  if (placeholders.length) {
    return Response.json({ error: `Fill in or remove the placeholders first: ${placeholders.join(", ")}` }, { status: 400 });
  }

  const conn = await getConnection();
  if (!conn?.canSend) return Response.json({ error: "Gmail send permission not granted. Reconnect Gmail in Settings." }, { status: 403 });
  const client = await getAuthorizedClient();
  if (!client) return Response.json({ error: "Gmail is not connected." }, { status: 400 });

  const store = getStore();
  const started = Date.now();
  try {
    // Always reply to the original From address (a Reply-To header could redirect to an attacker).
    const sent = await sendReply(client, {
      to: email.fromAddress,
      subject: email.subject,
      body: parsed.data.body,
      inReplyTo: email.messageIdHeader,
      threadId: email.threadId,
    });
    await prisma.email.update({
      where: { id },
      data: { replySentAt: new Date(), replyGmailId: sent.id, suggestedReplyStatus: "sent", actionDone: email.actionType === "reply" ? true : email.actionDone },
    });
    await prisma.agentRun.create({
      data: { emailId: id, agent: "reply", status: "ok", outcome: `Reply sent with your approval to ${email.fromAddress} (${replySubject(email.subject).slice(0, 80)})`, durationMs: Date.now() - started },
    });
    await store.audit({ actor: "user", action: "reply.sent", emailId: id, details: { approvedByUser: true, recipientDomain: email.fromAddress.split("@")[1], gmailMessageId: sent.id } });
    return Response.json({ ok: true, gmailMessageId: sent.id });
  } catch (err) {
    const status = (err as { status?: number; response?: { status?: number } })?.response?.status ?? (err as { status?: number })?.status;
    logger.error("reply.send_failed", { httpStatus: status });
    await prisma.agentRun.create({ data: { emailId: id, agent: "reply", status: "error", outcome: `Sending failed${status ? ` (HTTP ${status})` : ""}`, durationMs: Date.now() - started } });
    await store.audit({ actor: "user", action: "reply.send_failed", emailId: id, details: { httpStatus: status ?? null } });
    return Response.json({ error: status === 403 ? "Gmail refused: send permission missing. Reconnect Gmail in Settings." : "Sending failed. Try again." }, { status: 502 });
  }
}
