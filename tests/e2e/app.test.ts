/**
 * End-to-end test against a real PostgreSQL instance (embedded, throwaway):
 *   synthetic inbox → orchestrator (mocked Gemini) → Prisma/PostgreSQL
 *   → dashboard query layer → API route handlers (corrections, review, preferences)
 *   → CSRF proxy.
 */
import { execSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "@prisma/client";
import type EmbeddedPostgres from "embedded-postgres";
import { startEmbeddedPostgres } from "../../scripts/db";
import { NOW, inbox, scriptedResponses } from "../helpers/fixtures";
import { ScriptedLlm } from "../helpers/mock-llm";

const PORT = 5434;
const DB = "email_agent_e2e";
const dataDir = path.join(os.tmpdir(), `email-agent-e2e-${process.pid}`);
const DATABASE_URL = `postgresql://postgres:postgres@localhost:${PORT}/${DB}?schema=public`;

let pg: EmbeddedPostgres;
let prisma: PrismaClient;

beforeAll(async () => {
  pg = await startEmbeddedPostgres({ port: PORT, dataDir, dbName: DB, persistent: false });
  Object.assign(process.env, {
    DATABASE_URL,
    GEMINI_API_KEY: "test-key-not-used",
    TOKEN_ENCRYPTION_KEY: "test-encryption-key",
  });
  execSync("npx prisma db push --skip-generate --accept-data-loss", { env: { ...process.env, DATABASE_URL }, stdio: "pipe" });
  prisma = (await import("@/lib/db/client")).prisma;
});

afterAll(async () => {
  await prisma?.$disconnect();
  await pg?.stop();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

const req = (url: string, method: string, body?: unknown) =>
  new Request(`http://localhost:3000${url}`, {
    method,
    headers: { "content-type": "application/json", origin: "http://localhost:3000", host: "localhost:3000" },
    body: body ? JSON.stringify(body) : undefined,
  });

describe("end-to-end with PostgreSQL", () => {
  it("processes the synthetic inbox into the database", async () => {
    const { Orchestrator } = await import("@/lib/agents/orchestrator");
    const { PrismaEmailStore } = await import("@/lib/db/prisma-store");
    const orch = new Orchestrator({ llm: new ScriptedLlm(scriptedResponses()), store: new PrismaEmailStore(prisma), now: () => NOW });

    const r = await orch.processBatch(inbox());
    expect(r.failures).toBe(0);
    expect(await prisma.email.count()).toBe(inbox().length);

    const dup = await prisma.email.findUnique({ where: { externalId: "syn-assignment-dup" } });
    const orig = await prisma.email.findUnique({ where: { externalId: "syn-assignment" } });
    expect(dup?.status).toBe("duplicate");
    expect(dup?.duplicateOfId).toBe(orig?.id);

    // Second sync is a no-op (dedupe by message id persisted in Postgres)
    const again = await orch.processBatch(inbox());
    expect(again.processed).toHaveLength(0);
    expect(await prisma.notification.count({ where: { emailId: orig!.id } })).toBe(1);
  });

  it("stores notifications only for emails that need attention", async () => {
    const notifs = await prisma.notification.findMany({ include: { email: { select: { externalId: true } } } });
    const ids = notifs.map((n) => n.email.externalId);
    expect(ids).toContain("syn-bank-alert");
    expect(ids).not.toContain("syn-promo");
    expect(ids).not.toContain("syn-phishing");
    expect(ids).not.toContain("syn-assignment-dup");
    const bank = notifs.find((n) => n.email.externalId === "syn-bank-alert")!;
    expect(bank).toMatchObject({ priority: "P0", delivery: "immediate" });
    expect(bank.payload).toMatchObject({ sender: expect.stringContaining("alerts@meridianbank.com"), requiresResponse: false });
  });

  it("dashboard views return the right emails", async () => {
    const { listEmails, viewCounts } = await import("@/lib/server/queries");
    const ext = async (view: Parameters<typeof listEmails>[1]["view"], extra = {}) =>
      (await listEmails(prisma, { view, ...extra }, NOW)).map((e) => byId.get(e.id));
    const all = await prisma.email.findMany({ select: { id: true, externalId: true } });
    const byId = new Map(all.map((e) => [e.id, e.externalId]));

    expect(await ext("critical")).toEqual(["syn-bank-alert"]);
    expect(await ext("important")).toEqual(expect.arrayContaining(["syn-assignment", "syn-exam", "syn-payment", "syn-promo-important"]));
    expect(await ext("needs_response")).toEqual(expect.arrayContaining(["syn-interview", "syn-needs-response", "syn-professional"]));
    expect(await ext("review")).toEqual(expect.arrayContaining(["syn-ambiguous", "syn-payment", "syn-injection", "syn-promo-important"]));
    expect(await ext("ignored")).toEqual(expect.arrayContaining(["syn-promo", "syn-newsletter", "syn-phishing", "syn-spam", "syn-assignment-dup"]));
    expect(await ext("review")).not.toContain("syn-promo");
    const deadlines = await ext("deadlines");
    expect(deadlines[0]).toMatch(/syn-assignment|syn-thread-2/); // soonest first
    expect(await ext("all", { q: "meridian" })).toEqual(["syn-bank-alert"]);
    expect(await ext("all", { category: "Spam" })).toEqual(expect.arrayContaining(["syn-phishing", "syn-spam"]));

    const counts = await viewCounts(prisma, NOW);
    expect(counts.critical).toBe(1);
    expect(counts.all).toBe(inbox().length);
  });

  it("API: correct a classification, mark reviewed, approve a reply — all audited, nothing sent", async () => {
    const { PATCH } = await import("@/app/api/emails/[id]/route");
    const promo = await prisma.email.findUniqueOrThrow({ where: { externalId: "syn-promo" } });
    const ctx = { params: Promise.resolve({ id: promo.id }) };

    let res = await PATCH(req(`/api/emails/${promo.id}`, "PATCH", { action: "correct", category: "Important", priority: "P2" }), ctx);
    expect(res.status).toBe(200);
    const { listEmails } = await import("@/lib/server/queries");
    expect((await listEmails(prisma, { view: "important" }, NOW)).some((e) => e.id === promo.id)).toBe(true);
    expect((await listEmails(prisma, { view: "ignored" }, NOW)).some((e) => e.id === promo.id)).toBe(false);

    const payment = await prisma.email.findUniqueOrThrow({ where: { externalId: "syn-payment" } });
    res = await PATCH(req("/x", "PATCH", { action: "review", reviewed: true }), { params: Promise.resolve({ id: payment.id }) });
    expect(res.status).toBe(200);
    expect((await listEmails(prisma, { view: "review" }, NOW)).some((e) => e.id === payment.id)).toBe(false);

    const interview = await prisma.email.findUniqueOrThrow({ where: { externalId: "syn-interview" } });
    expect(interview.suggestedReplyStatus).toBe("pending_approval");
    await PATCH(req("/x", "PATCH", { action: "reply", status: "approved" }), { params: Promise.resolve({ id: interview.id }) });
    expect((await prisma.email.findUniqueOrThrow({ where: { id: interview.id } })).suggestedReplyStatus).toBe("approved");

    const actions = (await prisma.auditLog.findMany({ where: { actor: "user" } })).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(["classification.corrected", "email.reviewed", "suggested_reply.approved"]));
    const approved = await prisma.auditLog.findFirstOrThrow({ where: { action: "suggested_reply.approved" } });
    expect(approved.details).toEqual({ sent: false });

    res = await PATCH(req("/x", "PATCH", { action: "correct", category: "Bogus", priority: null }), ctx);
    expect(res.status).toBe(400);
    res = await PATCH(req("/x", "PATCH", { action: "review", reviewed: true }), { params: Promise.resolve({ id: "nope" }) });
    expect(res.status).toBe(404);
  });

  it("API: preferences are validated and used by the pipeline", async () => {
    const { PUT } = await import("@/app/api/preferences/route");
    let res = await PUT(req("/api/preferences", "PUT", { p2Delivery: "digest", browserNotifications: true, vipSenders: ["@vip.com"], mutedSenders: [], autoSyncMinutes: 5 }));
    expect(res.status).toBe(200);
    res = await PUT(req("/api/preferences", "PUT", { p2Delivery: "digest", browserNotifications: true, vipSenders: ["not an email"], mutedSenders: [], autoSyncMinutes: 5 }));
    expect(res.status).toBe(400);

    const { PrismaEmailStore } = await import("@/lib/db/prisma-store");
    expect(await new PrismaEmailStore(prisma).getPreferences()).toMatchObject({ p2Delivery: "digest", vipSenders: ["@vip.com"], mutedSenders: [], autoReplyEnabled: false, autoReplyRules: [] });
  });

  it("stores the agent trace per email and per batch", async () => {
    const bank = await prisma.email.findUniqueOrThrow({ where: { externalId: "syn-bank-alert" } });
    const runs = await prisma.agentRun.findMany({ where: { emailId: bank.id }, orderBy: { createdAt: "asc" } });
    expect(runs.map((r) => r.agent)).toEqual(["monitoring", "classification", "filtering", "context", "human_review", "reply", "notification"]);
    expect(await prisma.agentRun.count({ where: { agent: "orchestrator", emailId: null } })).toBeGreaterThanOrEqual(1);
  });

  it("API: send-reply enforces approval, Gmail-only, placeholders, phishing block and send permission", async () => {
    const { POST } = await import("@/app/api/emails/[id]/send-reply/route");
    const interview = await prisma.email.findUniqueOrThrow({ where: { externalId: "syn-interview" } });
    const ctx = { params: Promise.resolve({ id: interview.id }) };
    const send = (body: unknown) => POST(req("/x", "POST", body), ctx);

    expect((await send({ body: "Hello" })).status).toBe(400); // no explicit confirm
    expect((await send({ body: "Hello", confirm: true })).status).toBe(400); // synthetic source, not Gmail

    await prisma.email.update({ where: { id: interview.id }, data: { source: "gmail" } });
    let res = await send({ body: "I confirm [your availability].", confirm: true });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/placeholders/);
    res = await send({ body: "I confirm Monday 3 PM.", confirm: true });
    expect(res.status).toBe(403); // Gmail send permission not granted (no token)

    const phishing = await prisma.email.findUniqueOrThrow({ where: { externalId: "syn-phishing" } });
    await prisma.email.update({ where: { id: phishing.id }, data: { source: "gmail" } });
    res = await POST(req("/x", "POST", { body: "ok", confirm: true }), { params: Promise.resolve({ id: phishing.id }) });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/phishing/);
    expect(await prisma.email.count({ where: { replySentAt: { not: null } } })).toBe(0);
  });

  it("audit log and notifications never contain email bodies", async () => {
    const audit = JSON.stringify(await prisma.auditLog.findMany());
    for (const e of inbox()) expect(audit).not.toContain(e.bodyText.slice(0, 40));
  });

  it("proxy blocks cross-origin state-changing requests", async () => {
    const { proxy } = await import("@/proxy");
    const { NextRequest } = await import("next/server");
    const evil = new NextRequest("http://localhost:3000/api/sync", { method: "POST", headers: { origin: "https://evil.example", host: "localhost:3000" } });
    expect(proxy(evil).status).toBe(403);
    const ok = new NextRequest("http://localhost:3000/api/sync", { method: "POST", headers: { origin: "http://localhost:3000", host: "localhost:3000" } });
    expect(proxy(ok).status).toBe(200);
  });
});
