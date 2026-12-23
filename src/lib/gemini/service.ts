/**
 * Centralized Gemini service. Every agent calls the LLM through `LlmService`;
 * nothing else in the codebase talks to Gemini directly.
 *
 * - Structured JSON output (responseJsonSchema) validated with Zod
 * - Retries with exponential backoff + jitter for 429 / 5xx / timeouts / invalid JSON
 * - Per-call timeout via AbortController
 * - Never logs prompts, responses or the API key
 */
import { z } from "zod";
import { logger } from "@/lib/logger";

export interface StructuredRequest<T> {
  /** Short task name used for logs/metrics only (e.g. "classify"). */
  task: string;
  system: string;
  prompt: string;
  schema: z.ZodType<T>;
}

export interface LlmService {
  generateStructured<T>(req: StructuredRequest<T>): Promise<T>;
}

/** Low-level transport: send a prompt, get raw text back. Mocked in tests. */
export interface ModelTransport {
  generate(args: {
    model: string;
    system: string;
    prompt: string;
    jsonSchema: unknown;
    signal: AbortSignal;
  }): Promise<string>;
}

export class GeminiError extends Error {
  constructor(
    message: string,
    public readonly kind: "rate_limit" | "timeout" | "server" | "invalid_output" | "auth" | "bad_request" | "unknown",
    public readonly retryable: boolean,
    public readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = "GeminiError";
  }
}

export interface GeminiServiceOptions {
  model: string;
  transport: ModelTransport;
  timeoutMs?: number;
  maxRetries?: number;
  baseDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function classifyError(err: unknown): GeminiError {
  if (err instanceof GeminiError) return err;
  const e = err as { status?: number; name?: string; message?: string };
  const msg = String(e?.message ?? err);
  const status = typeof e?.status === "number" ? e.status : undefined;
  if (e?.name === "AbortError" || /aborted|timed? ?out/i.test(msg)) {
    return new GeminiError("Gemini request timed out", "timeout", true);
  }
  if (status === 429 || /RESOURCE_EXHAUSTED|rate limit|quota/i.test(msg)) {
    const m = msg.match(/retry(?:Delay)?["\s:]*"?(\d+(?:\.\d+)?)s/i);
    return new GeminiError("Gemini rate limit reached", "rate_limit", true, m ? Number(m[1]) * 1000 : undefined);
  }
  if (status === 401 || status === 403 || /API key|PERMISSION_DENIED|UNAUTHENTICATED/i.test(msg)) {
    return new GeminiError("Gemini authentication failed (check GEMINI_API_KEY)", "auth", false);
  }
  if (status === 400 || status === 404) {
    return new GeminiError(`Gemini rejected the request (HTTP ${status})`, "bad_request", false);
  }
  if ((status && status >= 500) || /UNAVAILABLE|INTERNAL|overloaded|fetch failed|ECONNRESET|ENOTFOUND/i.test(msg)) {
    return new GeminiError("Gemini service unavailable", "server", true);
  }
  return new GeminiError("Gemini call failed", "unknown", true);
}

export class GeminiService implements LlmService {
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly baseDelayMs: number;
  private readonly sleep: (ms: number) => Promise<void>;
  /** Number of transport calls made (for cost tracking / tests). */
  public callCount = 0;

  constructor(private readonly opts: GeminiServiceOptions) {
    this.timeoutMs = opts.timeoutMs ?? 30_000;
    this.maxRetries = opts.maxRetries ?? 3;
    this.baseDelayMs = opts.baseDelayMs ?? 2_000;
    this.sleep = opts.sleep ?? defaultSleep;
  }

  async generateStructured<T>(req: StructuredRequest<T>): Promise<T> {
    const jsonSchema = z.toJSONSchema(req.schema, { target: "draft-7" });
    let lastErr: GeminiError | undefined;

    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      try {
        this.callCount++;
        const text = await Promise.race([
          this.opts.transport.generate({
            model: this.opts.model,
            system: req.system,
            prompt: req.prompt,
            jsonSchema,
            signal: controller.signal,
          }),
          new Promise<never>((_, reject) =>
            controller.signal.addEventListener("abort", () =>
              reject(new GeminiError("Gemini request timed out", "timeout", true)),
            ),
          ),
        ]);
        return parseStructured(text, req.schema);
      } catch (err) {
        lastErr = classifyError(err);
        const status = (err as { status?: unknown } | null)?.status;
        logger.warn("gemini.call_failed", {
          task: req.task,
          attempt,
          kind: lastErr.kind,
          httpStatus: typeof status === "number" ? status : undefined,
        });
        if (!lastErr.retryable || attempt === this.maxRetries) break;
        const backoff = this.baseDelayMs * 2 ** attempt + Math.floor(Math.random() * 250);
        await this.sleep(Math.max(backoff, lastErr.retryAfterMs ?? 0));
      } finally {
        clearTimeout(timer);
      }
    }
    throw lastErr ?? new GeminiError("Gemini call failed", "unknown", false);
  }
}

/** Parse model text as JSON and validate it. Tolerates ```json fences. */
export function parseStructured<T>(text: string, schema: z.ZodType<T>): T {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  let data: unknown;
  try {
    data = JSON.parse(cleaned);
  } catch {
    throw new GeminiError("Gemini returned invalid JSON", "invalid_output", true);
  }
  const parsed = schema.safeParse(data);
  if (!parsed.success) {
    throw new GeminiError(
      `Gemini output failed validation: ${parsed.error.issues.map((i) => i.path.join(".")).join(", ")}`,
      "invalid_output",
      true,
    );
  }
  return parsed.data;
}
