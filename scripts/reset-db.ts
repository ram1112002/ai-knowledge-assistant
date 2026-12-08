/**
 * Deletes the SQLite database and every uploaded file, so `npm run seed` starts
 * from an empty system. Destructive by design — it is the reset button.
 */
import fs from "node:fs";
import path from "node:path";
import { config } from "../src/lib/config";

function removeIfExists(target: string) {
  if (!fs.existsSync(target)) return;
  fs.rmSync(target, { recursive: true, force: true });
  console.log(`  removed ${path.relative(process.cwd(), target)}`);
}

// WAL mode leaves two sidecar files beside the database.
removeIfExists(config.databasePath);
removeIfExists(`${config.databasePath}-wal`);
removeIfExists(`${config.databasePath}-shm`);
removeIfExists(config.uploadsDir);
removeIfExists(path.resolve(process.cwd(), "public", "embed-demo-tokens.json"));

fs.mkdirSync(config.uploadsDir, { recursive: true });
console.log("\nDatabase and uploads reset.");
