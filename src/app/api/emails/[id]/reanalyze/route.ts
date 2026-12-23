import { getOrchestrator, getStore } from "@/lib/server/services";

/** Re-run the agent pipeline on a stored email (e.g. after a Gemini outage). */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const raw = await getStore().getRawEmail(id);
  if (!raw) return Response.json({ error: "Not found" }, { status: 404 });
  const r = await (await getOrchestrator()).processOne(raw, { reprocess: true });
  return Response.json({ ok: true, priority: r?.notification.priority, aiStatus: r?.aiStatus });
}
