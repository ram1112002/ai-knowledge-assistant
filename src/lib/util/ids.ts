import crypto from "node:crypto";

const ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyz";

/** Short, URL-safe, collision-resistant id with a readable type prefix. */
export function newId(prefix: string, length = 16): string {
  const bytes = crypto.randomBytes(length);
  let out = "";
  for (let i = 0; i < length; i += 1) {
    out += ALPHABET[bytes[i]! % ALPHABET.length];
  }
  return `${prefix}_${out}`;
}

/**
 * Generates a public assistant token.
 *
 * This value ships inside third-party HTML (the embed snippet), so it is a
 * public identifier rather than a credential: it is high-entropy, carries no
 * organization data, is validated server-side on every request, and can be
 * regenerated from the dashboard to invalidate old embeds instantly.
 */
export function newAssistantToken(): string {
  return `asst_${crypto.randomBytes(24).toString("base64url")}`;
}

export function sha256(input: string | Buffer): string {
  return crypto.createHash("sha256").update(input).digest("hex");
}

/** Length-safe constant-time string comparison. */
export function timingSafeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(sha256(a), "hex");
  const bb = Buffer.from(sha256(b), "hex");
  return crypto.timingSafeEqual(ab, bb);
}

export function slugify(input: string): string {
  return input
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\w\s-]/g, "")
    .trim()
    .replace(/[\s_]+/g, "-")
    .replace(/-+/g, "-")
    .slice(0, 48) || "org";
}
