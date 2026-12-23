import { prisma } from "@/lib/db/client";
import { getStore } from "@/lib/server/services";
import { RuleBody } from "@/lib/server/rule-schema";


export async function GET() {
  const rules = await prisma.autoReplyRule.findMany({ orderBy: { createdAt: "asc" } });
  return Response.json({ rules });
}

export async function POST(request: Request) {
  const parsed = RuleBody.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: parsed.error.issues[0]?.message ?? "Invalid rule" }, { status: 400 });
  if ((await prisma.autoReplyRule.count()) >= 50) return Response.json({ error: "Maximum of 50 rules" }, { status: 400 });
  const rule = await prisma.autoReplyRule.create({
    data: { description: parsed.data.description, instructions: parsed.data.instructions || null, enabled: parsed.data.enabled ?? true },
  });
  await getStore().audit({ actor: "user", action: "auto_reply.rule_created", details: { ruleId: rule.id } });
  return Response.json({ rule });
}
