/**
 * Minimal structured logger. Only metadata is ever logged — callers must not pass
 * email bodies, subjects, tokens or keys. As defence in depth, known-sensitive keys
 * are redacted and long strings are truncated.
 */
const SENSITIVE_KEYS = /body|content|text|token|secret|key|password|authorization|cookie|subject|snippet|prompt/i;

function redact(meta: Record<string, unknown> = {}): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(meta)) {
    if (SENSITIVE_KEYS.test(k)) out[k] = "[redacted]";
    else if (typeof v === "string") out[k] = v.length > 120 ? v.slice(0, 120) + "…" : v;
    else out[k] = v;
  }
  return out;
}

function write(level: "info" | "warn" | "error", event: string, meta?: Record<string, unknown>) {
  if (process.env.NODE_ENV === "test" && !process.env.LOG_IN_TESTS) return;
  const line = JSON.stringify({ level, event, ...redact(meta), ts: new Date().toISOString() });
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

export const logger = {
  info: (event: string, meta?: Record<string, unknown>) => write("info", event, meta),
  warn: (event: string, meta?: Record<string, unknown>) => write("warn", event, meta),
  error: (event: string, meta?: Record<string, unknown>) => write("error", event, meta),
  redact,
};
