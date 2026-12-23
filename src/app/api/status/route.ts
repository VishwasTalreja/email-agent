import { prisma } from "@/lib/db/client";
import { getEnv, gmailConfigured } from "@/lib/env";
import { getConnection } from "@/lib/gmail/oauth";

export async function GET() {
  const env = getEnv();
  const [conn, emails, prefs] = await Promise.all([
    getConnection(),
    prisma.email.count(),
    prisma.preference.findUnique({ where: { id: "singleton" } }),
  ]);
  return Response.json({
    model: env.GEMINI_MODEL,
    gmailConfigured: gmailConfigured(),
    gmailConnected: Boolean(conn),
    canSend: Boolean(conn?.canSend),
    emails,
    autoSyncMinutes: prefs?.autoSyncMinutes ?? 2,
    browserNotifications: prefs?.browserNotifications ?? true,
  });
}
