import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { GeminiError, GeminiService, classifyError, parseStructured, type ModelTransport } from "@/lib/gemini/service";

const Schema = z.object({ category: z.enum(["A", "B"]), confidence: z.number().min(0).max(1) });
const req = { task: "t", system: "sys", prompt: "p", schema: Schema };

function transport(...steps: (string | Error)[]): ModelTransport & { calls: number } {
  const t = {
    calls: 0,
    async generate() {
      const s = steps[Math.min(t.calls, steps.length - 1)];
      t.calls++;
      if (s instanceof Error) throw s;
      return s;
    },
  };
  return t;
}
const httpErr = (status: number, msg = `HTTP ${status}`) => Object.assign(new Error(msg), { status });
const noSleep = async () => {};

describe("GeminiService", () => {
  it("returns validated structured output", async () => {
    const svc = new GeminiService({ model: "m", transport: transport('{"category":"A","confidence":0.9}'), sleep: noSleep });
    await expect(svc.generateStructured(req)).resolves.toEqual({ category: "A", confidence: 0.9 });
  });

  it("passes model, system prompt and a JSON schema to the transport", async () => {
    const generate = vi.fn(async () => '{"category":"B","confidence":0.1}');
    const svc = new GeminiService({ model: "gemini-x", transport: { generate }, sleep: noSleep });
    await svc.generateStructured(req);
    const args = (generate.mock.calls[0] as unknown as [{ model: string; system: string; jsonSchema: { properties: object } }])[0];
    expect(args.model).toBe("gemini-x");
    expect(args.system).toBe("sys");
    expect(Object.keys(args.jsonSchema.properties)).toEqual(["category", "confidence"]);
  });

  it("retries on rate limit (429) and then succeeds", async () => {
    const t = transport(httpErr(429, "RESOURCE_EXHAUSTED"), '{"category":"A","confidence":1}');
    const sleeps: number[] = [];
    const svc = new GeminiService({ model: "m", transport: t, sleep: async (ms) => void sleeps.push(ms), baseDelayMs: 100 });
    await expect(svc.generateStructured(req)).resolves.toMatchObject({ category: "A" });
    expect(t.calls).toBe(2);
    expect(sleeps).toHaveLength(1);
  });

  it("honours the server's retry delay on rate limits", async () => {
    const t = transport(httpErr(429, 'quota exceeded "retryDelay": "7s"'), '{"category":"A","confidence":1}');
    const sleeps: number[] = [];
    const svc = new GeminiService({ model: "m", transport: t, sleep: async (ms) => void sleeps.push(ms), baseDelayMs: 10 });
    await svc.generateStructured(req);
    expect(sleeps[0]).toBeGreaterThanOrEqual(7000);
  });

  it("retries on 5xx and gives up after maxRetries", async () => {
    const t = transport(httpErr(503));
    const svc = new GeminiService({ model: "m", transport: t, sleep: noSleep, maxRetries: 3 });
    await expect(svc.generateStructured(req)).rejects.toMatchObject({ kind: "server" });
    expect(t.calls).toBe(4);
  });

  it("does not retry auth errors", async () => {
    const t = transport(httpErr(401, "API key not valid"));
    const svc = new GeminiService({ model: "m", transport: t, sleep: noSleep });
    await expect(svc.generateStructured(req)).rejects.toMatchObject({ kind: "auth", retryable: false });
    expect(t.calls).toBe(1);
  });

  it("retries invalid JSON and schema violations", async () => {
    const t = transport("not json", '{"category":"Z","confidence":2}', '{"category":"B","confidence":0.5}');
    const svc = new GeminiService({ model: "m", transport: t, sleep: noSleep });
    await expect(svc.generateStructured(req)).resolves.toEqual({ category: "B", confidence: 0.5 });
    expect(t.calls).toBe(3);
  });

  it("times out hung requests and retries", async () => {
    let calls = 0;
    const hanging: ModelTransport = {
      generate: ({ signal }) =>
        new Promise((resolve, reject) => {
          calls++;
          if (calls === 2) return resolve('{"category":"A","confidence":0.3}');
          signal.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })));
        }),
    };
    const svc = new GeminiService({ model: "m", transport: hanging, sleep: noSleep, timeoutMs: 20 });
    await expect(svc.generateStructured(req)).resolves.toMatchObject({ category: "A" });
    expect(calls).toBe(2);
  });

  it("parseStructured tolerates markdown fences", () => {
    expect(parseStructured('```json\n{"category":"A","confidence":0}\n```', Schema)).toEqual({ category: "A", confidence: 0 });
  });

  it("classifyError maps common failures", () => {
    expect(classifyError(httpErr(429)).kind).toBe("rate_limit");
    expect(classifyError(httpErr(500)).kind).toBe("server");
    expect(classifyError(httpErr(403)).kind).toBe("auth");
    expect(classifyError(httpErr(400)).retryable).toBe(false);
    expect(classifyError(new Error("fetch failed")).kind).toBe("server");
    expect(classifyError(new GeminiError("x", "timeout", true)).kind).toBe("timeout");
  });
});
