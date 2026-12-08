import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { config } from "@/lib/config";

let instance: Database.Database | null = null;

function schemaSql(): string {
  // Read at runtime rather than importing, so the .sql file stays the single
  // source of truth and is readable in the repo without a build step.
  const candidates = [
    path.join(process.cwd(), "src", "lib", "db", "schema.sql"),
    path.join(__dirname, "schema.sql"),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return fs.readFileSync(candidate, "utf8");
  }
  throw new Error("schema.sql not found — expected at src/lib/db/schema.sql");
}

/**
 * Lazily opens (and on first use, migrates) the SQLite database.
 * Safe to call from any request handler or script.
 */
export function getDb(): Database.Database {
  if (instance) return instance;

  fs.mkdirSync(path.dirname(config.databasePath), { recursive: true });
  fs.mkdirSync(config.uploadsDir, { recursive: true });

  const db = new Database(config.databasePath);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");
  db.exec(schemaSql());

  instance = db;
  return db;
}

/** Closes the handle. Used by tests and the reset script. */
export function closeDb(): void {
  instance?.close();
  instance = null;
}

/** Runs `fn` inside a transaction. */
export function transaction<T>(fn: () => T): T {
  const db = getDb();
  return db.transaction(fn)();
}
