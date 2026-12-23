"use client";
import { useRouter } from "next/navigation";

export function GmailConnection({ configured, connected, canSend, email }: { configured: boolean; connected: boolean; canSend: boolean; email: string | null }) {
  const router = useRouter();
  if (!configured) {
    return (
      <p className="text-sm text-slate-700">
        Gmail OAuth is not configured. Set <code className="rounded bg-slate-100 px-1">GOOGLE_CLIENT_ID</code> and{" "}
        <code className="rounded bg-slate-100 px-1">GOOGLE_CLIENT_SECRET</code> in <code className="rounded bg-slate-100 px-1">.env.local</code> (see README), then restart the server.
      </p>
    );
  }
  if (!connected) {
    return (
      <div className="space-y-2">
        <a href="/api/auth/google" className="btn-primary inline-block">Connect Gmail</a>
        <p className="text-xs text-slate-500">
          Requests <b>read</b> access (to analyse mail) and <b>send</b> access (only used when you approve a reply). The agent can never delete, archive or modify your email.
        </p>
      </div>
    );
  }
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-sm text-emerald-800">✓ Connected{email ? ` as ${email}` : ""}</span>
        <span className="rounded bg-slate-100 px-1.5 text-xs text-slate-700">read</span>
        {canSend ? (
          <span className="rounded bg-sky-100 px-1.5 text-xs text-sky-800">send replies (with your approval)</span>
        ) : (
          <span className="rounded bg-amber-100 px-1.5 text-xs text-amber-900">replies disabled</span>
        )}
        <button
          className="btn-secondary"
          onClick={async () => {
            if (!confirm("Disconnect Gmail and revoke the token?")) return;
            await fetch("/api/auth/google/disconnect", { method: "POST" });
            router.refresh();
          }}
        >
          Disconnect
        </button>
      </div>
      {!canSend && (
        <div className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">
          Your connection is read-only, so replies can’t be sent yet.{" "}
          <a href="/api/auth/google" className="font-medium underline">Reconnect Gmail</a> and tick the “Send email on your behalf” permission on Google’s consent screen.
        </div>
      )}
    </div>
  );
}
