import { defineConfig } from "vitest/config";
import path from "node:path";
import os from "node:os";

export default defineConfig({
  // A fresh Vite cache per run: stale cache state under node_modules/.vite repeatedly
  // broke runs on this machine ("Vitest failed to find the runner").
  cacheDir: path.join(os.tmpdir(), `email-agent-vitest-${process.pid}`),
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "src"),
      "server-only": path.resolve(import.meta.dirname, "tests/helpers/empty.ts"),
    },
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    testTimeout: 30_000,
    hookTimeout: 180_000,
    fileParallelism: false,
    // The persistent transform cache went stale between runs on this machine; keep runs deterministic.
    fsModuleCache: false,
  },
});
