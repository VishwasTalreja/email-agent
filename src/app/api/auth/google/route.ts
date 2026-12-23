import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { buildAuthUrl } from "@/lib/gmail/oauth";

/** Start the Gmail OAuth flow (read-only scope) with a CSRF state cookie. */
export async function GET() {
  try {
    const state = randomBytes(24).toString("hex");
    const jar = await cookies();
    jar.set("oauth_state", state, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: 600, path: "/" });
    return Response.redirect(buildAuthUrl(state), 302);
  } catch (err) {
    return Response.json({ error: err instanceof Error ? err.message : "OAuth not configured" }, { status: 400 });
  }
}
