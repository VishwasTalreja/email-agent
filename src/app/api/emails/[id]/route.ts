import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { getStore } from "@/lib/server/services";
import { CATEGORIES, PRIORITIES } from "@/lib/agents/types";

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("correct"), category: z.enum(CATEGORIES).nullable(), priority: z.enum(PRIORITIES).nullable() }),
  z.object({ action: z.literal("review"), reviewed: z.boolean() }),
  z.object({ action: z.literal("done"), done: z.boolean() }),
  z.object({ action: z.literal("reply"), status: z.enum(["approved", "rejected"]) }),
]);

/** User actions on an email. None of these touch Gmail — they only update local state. */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Invalid request" }, { status: 400 });
  const exists = await prisma.email.findUnique({ where: { id }, select: { id: true, category: true, priority: true } });
  if (!exists) return Response.json({ error: "Not found" }, { status: 404 });

  const b = parsed.data;
  const store = getStore();
  switch (b.action) {
    case "correct":
      await prisma.email.update({ where: { id }, data: { userCategory: b.category, userPriority: b.priority, correctedAt: new Date() } });
      await store.audit({
        actor: "user",
        action: "classification.corrected",
        emailId: id,
        details: { fromCategory: exists.category, toCategory: b.category, fromPriority: exists.priority, toPriority: b.priority },
      });
      break;
    case "review":
      await prisma.email.update({ where: { id }, data: { reviewed: b.reviewed, reviewedAt: b.reviewed ? new Date() : null } });
      await store.audit({ actor: "user", action: b.reviewed ? "email.reviewed" : "email.review_reopened", emailId: id });
      break;
    case "done":
      await prisma.email.update({ where: { id }, data: { actionDone: b.done } });
      await store.audit({ actor: "user", action: b.done ? "email.action_done" : "email.action_reopened", emailId: id });
      break;
    case "reply":
      await prisma.email.update({ where: { id }, data: { suggestedReplyStatus: b.status } });
      await store.audit({ actor: "user", action: `suggested_reply.${b.status}`, emailId: id, details: { sent: false } });
      break;
  }
  return Response.json({ ok: true });
}
