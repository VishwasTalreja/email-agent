import { syncGmail } from "@/lib/server/services";
import { logger } from "@/lib/logger";

/** Poll Gmail (read-only) and run new emails through the agent pipeline. */
export async function POST() {
  try {
    const r = await syncGmail();
    if ("error" in r) return Response.json({ error: r.error }, { status: 400 });
    return Response.json({
      processed: r.processed.length,
      skipped: r.skippedAlreadyProcessed,
      duplicates: r.duplicates,
      fallbacks: r.llmFallbacks,
      failures: r.failures,
    });
  } catch (err) {
    logger.error("api.sync_failed", { error: err instanceof Error ? err.name : "unknown" });
    return Response.json({ error: "Sync failed. Check server logs." }, { status: 500 });
  }
}
