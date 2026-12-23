import { z } from "zod";
import { prisma } from "@/lib/db/client";

/** Unread in-app notifications (immediate + digest). */
export async function GET() {
  const items = await prisma.notification.findMany({
    where: { read: false, delivery: { in: ["immediate", "digest"] } },
    orderBy: { createdAt: "desc" },
    take: 50,
    select: { id: true, emailId: true, priority: true, delivery: true, title: true, payload: true, createdAt: true },
  });
  return Response.json({ items });
}

const Body = z.object({ ids: z.array(z.string()).max(200).optional(), all: z.boolean().optional() });

export async function POST(request: Request) {
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Invalid request" }, { status: 400 });
  const where = parsed.data.all ? { read: false } : { id: { in: parsed.data.ids ?? [] } };
  const r = await prisma.notification.updateMany({ where, data: { read: true } });
  return Response.json({ updated: r.count });
}
