import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { getStore } from "@/lib/server/services";

const Sender = z.string().trim().toLowerCase().max(200).regex(/^@?[a-z0-9._%+-]*@?[a-z0-9.-]+\.[a-z]{2,}$/, "Invalid sender");
const Body = z.object({
  p2Delivery: z.enum(["immediate", "digest"]),
  browserNotifications: z.boolean(),
  vipSenders: z.array(Sender).max(200),
  mutedSenders: z.array(Sender).max(200),
  autoSyncMinutes: z.number().int().min(0).max(1440),
});

export async function PUT(request: Request) {
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return Response.json({ error: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") }, { status: 400 });
  }
  await prisma.preference.upsert({ where: { id: "singleton" }, create: { id: "singleton", ...parsed.data }, update: parsed.data });
  await getStore().audit({
    actor: "user",
    action: "preferences.updated",
    details: { p2Delivery: parsed.data.p2Delivery, vip: parsed.data.vipSenders.length, muted: parsed.data.mutedSenders.length },
  });
  return Response.json({ ok: true });
}
