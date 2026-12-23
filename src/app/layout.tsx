import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { connection } from "next/server";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { prisma } from "@/lib/db/client";
import { VIEWS, viewCounts, type View } from "@/lib/server/queries";
import { SidebarNav, type NavItem } from "@/components/sidebar-nav";
import { SyncControls } from "@/components/sync-controls";
import { NotificationBell } from "@/components/notification-bell";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "Inbox Agent",
  description: "AI email triage: only what needs your attention",
};

const TONES: Partial<Record<View, NavItem["tone"]>> = { critical: "red", review: "amber", needs_response: "amber" };
const ORDER: View[] = ["critical", "important", "needs_response", "waiting_action", "deadlines", "review", "auto_replied", "summary", "ignored", "all"];

async function Sidebar() {
  await connection();
  const counts = await viewCounts(prisma);
  const items: NavItem[] = ORDER.map((v) => ({ view: v, label: VIEWS[v], count: counts[v], tone: TONES[v] }));
  return <SidebarNav items={items} />;
}

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <body className="min-h-full font-sans">
        <header className="sticky top-0 z-10 border-b border-slate-200 bg-white/90 backdrop-blur">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-3 px-4 py-3">
            <Link href="/" className="flex items-center gap-2 font-semibold text-slate-900">
              <span className="grid h-7 w-7 place-items-center rounded-md bg-slate-900 text-xs text-white">IA</span>
              Inbox Agent
            </Link>
            <div className="ml-auto flex flex-wrap items-center gap-2">
              <SyncControls />
              <NotificationBell />
              <Link href="/agents" className="rounded-md px-2 py-1.5 text-sm font-medium text-violet-800 hover:bg-violet-50">Agents</Link>
              <Link href="/settings" className="rounded-md px-2 py-1.5 text-sm text-slate-700 hover:bg-slate-100">Settings</Link>
              <Link href="/audit" className="rounded-md px-2 py-1.5 text-sm text-slate-700 hover:bg-slate-100">Audit log</Link>
            </div>
          </div>
        </header>
        <div className="mx-auto flex max-w-7xl flex-col gap-6 px-4 py-6 md:flex-row">
          <aside className="md:w-60 md:shrink-0">
            <Suspense fallback={<div className="h-64 animate-pulse rounded-lg bg-slate-100" />}>
              <Sidebar />
            </Suspense>
          </aside>
          <main className="min-w-0 flex-1">{children}</main>
        </div>
      </body>
    </html>
  );
}
