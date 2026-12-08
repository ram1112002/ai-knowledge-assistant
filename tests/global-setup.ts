/**
 * Vitest global setup: point every test at a throwaway database so a test run
 * can never touch the developer's seeded data.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export default function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "akda-test-"));
  process.env.DATA_DIR = dir;
  process.env.DATABASE_PATH = path.join(dir, "test.db");
  // Tests assert deterministic decision behaviour; never call a live model.
  process.env.LLM_PROVIDER = "mock";
  process.env.SESSION_SECRET = "test-secret-not-used-in-production";

  return () => {
    fs.rmSync(dir, { recursive: true, force: true });
  };
}
