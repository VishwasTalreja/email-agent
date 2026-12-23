import { prisma } from "@/lib/db/client";
import { getStore } from "@/lib/server/services";
import { RuleBody } from "@/lib/server/rule-schema";

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const parsed = RuleBody.partial().safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: parsed.error.issues[0]?.message ?? "Invalid rule" }, { status: 400 });
  const exists = await prisma.autoReplyRule.findUnique({ where: { id }, select: { id: true } });
  if (!exists) return Response.json({ error: "Not found" }, { status: 404 });
  const d = parsed.data;
  const rule = await prisma.autoReplyRule.update({
    where: { id },
    data: {
      ...(d.description !== undefined ? { description: d.description } : {}),
      ...(d.instructions !== undefined ? { instructions: d.instructions || null } : {}),
      ...(d.enabled !== undefined ? { enabled: d.enabled } : {}),
    },
  });
  await getStore().audit({ actor: "user", action: "auto_reply.rule_updated", details: { ruleId: id, enabled: rule.enabled } });
  return Response.json({ rule });
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const r = await prisma.autoReplyRule.deleteMany({ where: { id } });
  if (!r.count) return Response.json({ error: "Not found" }, { status: 404 });
  await getStore().audit({ actor: "user", action: "auto_reply.rule_deleted", details: { ruleId: id } });
  return Response.json({ ok: true });
}
