/**
 * Per-worker database isolation.
 *
 * vitest runs test files in parallel forks. They all inherit one DATA_DIR from
 * tests/global-setup.ts, so without this they would share a single SQLite file
 * — and `resetDatabase()` in one file would delete rows another file was
 * mid-way through asserting on ("database is locked", stray FOREIGN KEY and
 * UNIQUE failures). Giving every worker its own database file keeps the suites
 * parallel and each one hermetic.
 *
 * This runs as a setup file, which vitest loads before the test module, so the
 * env var is in place before `@/lib/config` reads it.
 */
import path from "node:path";

const worker =
  process.env.VITEST_POOL_ID ?? process.env.VITEST_WORKER_ID ?? String(process.pid);

process.env.DATABASE_PATH = path.join(
  process.env.DATA_DIR ?? process.cwd(),
  `test-${worker}.db`,
);
