import Link from "next/link";
import { Suspense } from "react";
import { connection } from "next/server";
import { prisma } from "@/lib/db/client";
import { formatDateTime } from "@/components/format";

export default function AuditPage() {
  return (
    <Suspense fallback={<div className="h-96 animate-pulse rounded-lg bg-slate-100" />}>
      <Audit />
    </Suspense>
  );
}

async function Audit() {
  await connection();
  const rows = await prisma.auditLog.findMany({ orderBy: { createdAt: "desc" }, take: 300 });
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold">Audit log</h1>
        <p className="text-sm text-slate-500">Every agent decision and user action. Metadata only — no email content or credentials are recorded.</p>
      </div>
      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs uppercase text-slate-500">
            <tr>
              <th className="px-3 py-2">Time</th>
              <th className="px-3 py-2">Actor</th>
              <th className="px-3 py-2">Action</th>
              <th className="px-3 py-2">Details</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="whitespace-nowrap px-3 py-2 text-slate-600">{formatDateTime(r.createdAt)}</td>
                <td className="px-3 py-2">{r.actor}</td>
                <td className="px-3 py-2 font-medium">
                  {r.emailId ? <Link className="text-sky-700 hover:underline" href={`/emails/${r.emailId}`}>{r.action}</Link> : r.action}
                </td>
                <td className="px-3 py-2 font-mono text-xs text-slate-600">{JSON.stringify(r.details)}</td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr><td colSpan={4} className="px-3 py-6 text-center text-slate-500">No entries yet.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
