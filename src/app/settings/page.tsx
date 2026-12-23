import { Suspense } from "react";
import { connection } from "next/server";
import { prisma } from "@/lib/db/client";
import { getEnv, gmailConfigured } from "@/lib/env";
import { getConnection } from "@/lib/gmail/oauth";
import { PreferencesForm } from "@/components/preferences-form";
import { GmailConnection } from "@/components/gmail-connection";
import { AutoReplySettings } from "@/components/auto-reply-settings";

type SP = Promise<Record<string, string | string[] | undefined>>;

export default function SettingsPage({ searchParams }: { searchParams: SP }) {
  return (
    <Suspense fallback={<div className="h-96 animate-pulse rounded-lg bg-slate-100" />}>
      <Settings searchParams={searchParams} />
    </Suspense>
  );
}

const GMAIL_MESSAGES: Record<string, string> = {
  connected: "Gmail connected.",
  denied: "Gmail access was not granted.",
  invalid_state: "OAuth state check failed — please try again.",
  error: "Could not complete Gmail connection. Check server logs.",
};

async function Settings({ searchParams }: { searchParams: SP }) {
  await connection();
  const sp = await searchParams;
  const flash = typeof sp.gmail === "string" ? GMAIL_MESSAGES[sp.gmail] : undefined;
  const [prefs, conn, rules] = await Promise.all([
    prisma.preference.findUnique({ where: { id: "singleton" } }),
    getConnection(),
    prisma.autoReplyRule.findMany({ orderBy: { createdAt: "asc" } }),
  ]);
  const env = getEnv();

  return (
    <div className="space-y-5">
      <h1 className="text-xl font-semibold">Settings</h1>
      {flash && <p role="status" className="rounded-md bg-sky-50 p-3 text-sm text-sky-900">{flash}</p>}
      <section className="card space-y-3">
        <h2 className="font-semibold">Gmail</h2>
        <GmailConnection configured={gmailConfigured()} connected={!!conn} canSend={!!conn?.canSend} email={conn?.email ?? null} />
      </section>
      <section className="card space-y-3">
        <h2 className="font-semibold">Auto-reply rules</h2>
        <AutoReplySettings
          enabled={prefs?.autoReplyEnabled ?? false}
          canSend={!!conn?.canSend}
          rules={rules.map((r) => ({ id: r.id, description: r.description, instructions: r.instructions, enabled: r.enabled, sentCount: r.sentCount }))}
        />
      </section>
      <section className="card space-y-3">
        <h2 className="font-semibold">Notification preferences</h2>
        <PreferencesForm
          initial={{
            p2Delivery: prefs?.p2Delivery === "digest" ? "digest" : "immediate",
            browserNotifications: prefs?.browserNotifications ?? true,
            vipSenders: prefs?.vipSenders ?? [],
            mutedSenders: prefs?.mutedSenders ?? [],
            autoSyncMinutes: prefs?.autoSyncMinutes ?? 2,
          }}
        />
      </section>
      <section className="card text-sm text-slate-700">
        <h2 className="mb-2 font-semibold text-slate-900">AI</h2>
        <p>Model: <code className="rounded bg-slate-100 px-1">{env.GEMINI_MODEL}</code> (set <code>GEMINI_MODEL</code> in .env.local). The API key is only used on the server.</p>
      </section>
    </div>
  );
}
