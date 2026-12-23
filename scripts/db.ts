/**
 * Runs a real local PostgreSQL server (via the `embedded-postgres` package) so the
 * app works without installing Postgres or Docker. Keep this process running
 * while you use the app:  npm run db
 *
 * If you already have PostgreSQL, skip this and point DATABASE_URL at it.
 */
import EmbeddedPostgres from "embedded-postgres";
import path from "node:path";
import fs from "node:fs";

const port = Number(process.env.PG_PORT ?? 5433);
const dataDir = path.resolve(process.env.PG_DATA_DIR ?? ".data/pg");
const dbName = process.env.PG_DB ?? "email_agent";

export async function startEmbeddedPostgres(opts: { port: number; dataDir: string; dbName: string; persistent?: boolean }) {
  const pg = new EmbeddedPostgres({
    databaseDir: opts.dataDir,
    user: "postgres",
    password: "postgres",
    port: opts.port,
    persistent: opts.persistent ?? true,
    initdbFlags: ["--encoding=UTF8", "--locale=C"],
    onLog: () => {},
  });
  const fresh = !fs.existsSync(path.join(opts.dataDir, "PG_VERSION"));
  if (fresh) await pg.initialise();
  await pg.start();
  try {
    await pg.createDatabase(opts.dbName);
  } catch {
    // database already exists
  }
  return pg;
}

async function main() {
  const pg = await startEmbeddedPostgres({ port, dataDir, dbName });
  console.log(`PostgreSQL running on port ${port} (data: ${dataDir}). Press Ctrl+C to stop.`);
  const stop = async () => {
    await pg.stop();
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  setInterval(() => {}, 1 << 30);
}

if (process.argv[1] && process.argv[1].replace(/\\/g, "/").endsWith("scripts/db.ts")) {
  main().catch((e) => {
    console.error("Failed to start PostgreSQL:", e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
