import { disconnect } from "@/lib/gmail/oauth";
import { getStore } from "@/lib/server/services";

export async function POST() {
  await disconnect();
  await getStore().audit({ actor: "user", action: "gmail.disconnected" });
  return Response.json({ ok: true });
}
