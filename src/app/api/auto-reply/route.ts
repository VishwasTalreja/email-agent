import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { getStore } from "@/lib/server/services";

/** Master switch for automatic replies. */
export async function PUT(request: Request) {
  const parsed = z.object({ enabled: z.boolean() }).safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Invalid request" }, { status: 400 });
  await prisma.preference.upsert({
    where: { id: "singleton" },
    create: { id: "singleton", autoReplyEnabled: parsed.data.enabled },
    update: { autoReplyEnabled: parsed.data.enabled },
  });
  await getStore().audit({ actor: "user", action: parsed.data.enabled ? "auto_reply.enabled" : "auto_reply.disabled" });
  return Response.json({ ok: true });
}
