import crypto from "node:crypto";

/**
 * Password hashing with scrypt from Node's standard library.
 *
 * scrypt is memory-hard and bundled with Node, so there is no native build step
 * for a reviewer cloning the repo. Format: scrypt$N$r$p$salt$hash (all base64).
 */
const N = 16384; // CPU/memory cost
const R = 8;
const P = 1;
const KEYLEN = 32;
const SALT_BYTES = 16;

function scrypt(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(
      password.normalize("NFKC"),
      salt,
      KEYLEN,
      { N, r: R, p: P, maxmem: 64 * 1024 * 1024 },
      (err, key) => (err ? reject(err) : resolve(key)),
    );
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(SALT_BYTES);
  const key = await scrypt(password, salt);
  return ["scrypt", N, R, P, salt.toString("base64"), key.toString("base64")].join("$");
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;

  const salt = Buffer.from(parts[4]!, "base64");
  const expected = Buffer.from(parts[5]!, "base64");

  const key = await new Promise<Buffer>((resolve, reject) => {
    crypto.scrypt(
      password.normalize("NFKC"),
      salt,
      expected.length,
      {
        N: Number(parts[1]),
        r: Number(parts[2]),
        p: Number(parts[3]),
        maxmem: 64 * 1024 * 1024,
      },
      (err, k) => (err ? reject(err) : resolve(k)),
    );
  }).catch(() => null);

  if (!key || key.length !== expected.length) return false;
  return crypto.timingSafeEqual(key, expected);
}
