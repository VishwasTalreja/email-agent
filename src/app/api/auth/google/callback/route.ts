import { cookies } from "next/headers";
import type { NextRequest } from "next/server";
import { exchangeCode } from "@/lib/gmail/oauth";
import { getStore } from "@/lib/server/services";
import { logger } from "@/lib/logger";

export async function GET(request: NextRequest) {
  const url = request.nextUrl;
  const jar = await cookies();
  const expected = jar.get("oauth_state")?.value;
  jar.delete("oauth_state");
  const back = (q: string) => Response.redirect(new URL(`/settings?${q}`, url.origin), 302);

  if (url.searchParams.get("error")) return back("gmail=denied");
  const state = url.searchParams.get("state");
  const code = url.searchParams.get("code");
  if (!state || !expected || state !== expected || !code) return back("gmail=invalid_state");
  try {
    const { email } = await exchangeCode(code);
    await getStore().audit({ actor: "user", action: "gmail.connected", details: { scope: "gmail.readonly", account: email ? "connected" : "unknown" } });
    return back("gmail=connected");
  } catch (err) {
    logger.error("oauth.callback_failed", { error: err instanceof Error ? err.name : "unknown" });
    return back("gmail=error");
  }
}
