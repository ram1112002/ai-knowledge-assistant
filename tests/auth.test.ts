/**
 * AUTHENTICATION AND ACCESS CONTROL.
 */
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import {
  checkRateLimit,
  createSession,
  deleteSession,
  findOrganizationByAssistantToken,
  findOrganizationByEmail,
  findSessionOrg,
  listOrganizations,
  updateOrganizationSettings,
} from "@/lib/db/repositories";
import { getDb } from "@/lib/db";
import { config } from "@/lib/config";
import { newAssistantToken, slugify } from "@/lib/util/ids";
import { toPublicOrganization } from "@/lib/db/types";
import { createTestOrg, resetDatabase, teardown } from "./helpers";

beforeEach(() => resetDatabase());
afterAll(() => teardown());

describe("password hashing", () => {
  it("verifies a correct password", async () => {
    const hash = await hashPassword("correct horse battery staple");
    expect(await verifyPassword("correct horse battery staple", hash)).toBe(true);
  });

  it("rejects an incorrect password", async () => {
    const hash = await hashPassword("correct horse battery staple");
    expect(await verifyPassword("wrong password", hash)).toBe(false);
    expect(await verifyPassword("", hash)).toBe(false);
  });

  it("never stores the password in the hash", async () => {
    const hash = await hashPassword("super-secret-value");
    expect(hash).not.toContain("super-secret-value");
    expect(hash.startsWith("scrypt$")).toBe(true);
  });

  it("salts, so identical passwords hash differently", async () => {
    const a = await hashPassword("same password");
    const b = await hashPassword("same password");
    expect(a).not.toBe(b);
    expect(await verifyPassword("same password", a)).toBe(true);
    expect(await verifyPassword("same password", b)).toBe(true);
  });

  it("rejects a malformed stored hash instead of throwing", async () => {
    expect(await verifyPassword("anything", "")).toBe(false);
    expect(await verifyPassword("anything", "not-a-hash")).toBe(false);
    expect(await verifyPassword("anything", "bcrypt$1$2$3$4$5")).toBe(false);
    expect(await verifyPassword("anything", "scrypt$a$b$c$d$e")).toBe(false);
  });

  it("handles unicode and long passwords", async () => {
    const password = "пароль-🔐-".repeat(10);
    const hash = await hashPassword(password);
    expect(await verifyPassword(password, hash)).toBe(true);
  });
});

describe("organization records", () => {
  it("assigns a unique slug and assistant token", async () => {
    const a = await createTestOrg("Acme Corp", "a@example.com");
    const b = await createTestOrg("Acme Corp", "b@example.com");

    expect(a.slug).toBe("acme-corp");
    expect(b.slug).not.toBe(a.slug);
    expect(a.assistant_token).not.toBe(b.assistant_token);
  });

  it("stores emails lowercased and finds them case-insensitively", async () => {
    await createTestOrg("Case Test", "MixedCase@Example.COM");
    expect(findOrganizationByEmail("mixedcase@example.com")).toBeDefined();
    expect(findOrganizationByEmail("MIXEDCASE@EXAMPLE.COM")).toBeDefined();
  });

  it("enforces unique emails at the database level", async () => {
    await createTestOrg("First", "dup@example.com");
    await expect(createTestOrg("Second", "dup@example.com")).rejects.toThrow();
  });

  it("strips credentials from the public representation", async () => {
    const org = await createTestOrg("Public Test", "public@example.com");
    const serialised = JSON.stringify(toPublicOrganization(org));

    expect(serialised).not.toContain(org.password_hash);
    expect(serialised).not.toContain("scrypt$");
    // The assistant token IS public — it ships in the embed snippet.
    expect(serialised).toContain(org.assistant_token);
  });

  it("round-trips the embed allowlist", async () => {
    const org = await createTestOrg("Origins Test", "origins@example.com");
    const updated = updateOrganizationSettings(org.id, {
      allowedOrigins: ["example.com", " docs.example.com "],
    });
    expect(toPublicOrganization(updated).allowedOrigins).toEqual([
      "example.com",
      "docs.example.com",
    ]);
  });
});

describe("sessions", () => {
  it("resolves a valid session to its organization", async () => {
    const org = await createTestOrg("Session Test", "session@example.com");
    createSession(org.id, "raw-session-token");
    expect(findSessionOrg("raw-session-token")?.id).toBe(org.id);
  });

  it("stores only a hash of the session token", async () => {
    const org = await createTestOrg("Hash Test", "hash@example.com");
    createSession(org.id, "a-secret-session-value");

    const rows = getDb().prepare<[], { id: string }>(`SELECT id FROM sessions`).all();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.id).not.toContain("a-secret-session-value");
    expect(rows[0]!.id).toHaveLength(64); // sha256 hex
  });

  it("rejects an unknown session token", () => {
    expect(findSessionOrg("never-issued")).toBeUndefined();
  });

  it("stops resolving after logout", async () => {
    const org = await createTestOrg("Logout Test", "logout@example.com");
    createSession(org.id, "token-to-delete");
    deleteSession("token-to-delete");
    expect(findSessionOrg("token-to-delete")).toBeUndefined();
  });

  it("rejects an expired session and cleans it up", async () => {
    const org = await createTestOrg("Expiry Test", "expiry@example.com");
    createSession(org.id, "expiring");

    getDb()
      .prepare(`UPDATE sessions SET expires_at = datetime('now', '-1 hour') WHERE org_id = ?`)
      .run(org.id);

    expect(findSessionOrg("expiring")).toBeUndefined();
    const remaining = getDb().prepare<[], { n: number }>(`SELECT COUNT(*) AS n FROM sessions`).get();
    expect(remaining!.n).toBe(0);
  });

  it("deletes an organization's sessions when the organization is removed", async () => {
    const org = await createTestOrg("Cascade Test", "cascade@example.com");
    createSession(org.id, "cascade-token");

    getDb().prepare(`DELETE FROM organizations WHERE id = ?`).run(org.id);
    expect(findSessionOrg("cascade-token")).toBeUndefined();
  });
});

describe("assistant tokens", () => {
  it("are high-entropy and prefixed", () => {
    const tokens = new Set(Array.from({ length: 200 }, () => newAssistantToken()));
    expect(tokens.size).toBe(200);
    for (const token of tokens) {
      expect(token.startsWith("asst_")).toBe(true);
      expect(token.length).toBeGreaterThan(30);
    }
  });

  it("carry no organization data", async () => {
    const org = await createTestOrg("Opaque Org", "opaque@example.com");
    expect(org.assistant_token).not.toContain(org.id);
    expect(org.assistant_token.toLowerCase()).not.toContain("opaque");
    expect(org.assistant_token).not.toContain(org.slug);
  });

  it("cannot be used to look up an organization by any other identifier", async () => {
    const org = await createTestOrg("Lookup Org", "lookup@example.com");
    // An org id, slug or email is not an assistant token.
    expect(findOrganizationByAssistantToken(org.id)).toBeUndefined();
    expect(findOrganizationByAssistantToken(org.slug)).toBeUndefined();
    expect(findOrganizationByAssistantToken(org.email)).toBeUndefined();
  });
});

describe("rate limiting", () => {
  it("allows requests up to the configured maximum, then blocks", () => {
    const key = `test-bucket-${Date.now()}`;
    const max = config.security.askRateLimit.max;

    for (let i = 0; i < max; i += 1) {
      expect(checkRateLimit(key).allowed, `request ${i + 1} should be allowed`).toBe(true);
    }
    expect(checkRateLimit(key).allowed).toBe(false);
  });

  it("tracks buckets independently", () => {
    const a = `bucket-a-${Date.now()}`;
    const b = `bucket-b-${Date.now()}`;

    for (let i = 0; i < config.security.askRateLimit.max; i += 1) checkRateLimit(a);

    expect(checkRateLimit(a).allowed).toBe(false);
    expect(checkRateLimit(b).allowed).toBe(true);
  });

  it("reports the remaining allowance", () => {
    const key = `remaining-${Date.now()}`;
    const first = checkRateLimit(key);
    expect(first.remaining).toBe(config.security.askRateLimit.max - 1);
  });
});

describe("slug generation", () => {
  it("produces URL-safe slugs", () => {
    expect(slugify("Northfield University")).toBe("northfield-university");
    expect(slugify("  Acme  &  Co.  ")).toBe("acme-co");
    expect(slugify("Ünïcödé Örg")).toBe("unicode-org");
    expect(slugify("!!!")).toBe("org");
    expect(slugify("")).toBe("org");
  });

  it("truncates very long names", () => {
    expect(slugify("x".repeat(200)).length).toBeLessThanOrEqual(48);
  });
});

describe("organization listing", () => {
  it("returns organizations in creation order", async () => {
    await createTestOrg("First Org", "first@example.com");
    await createTestOrg("Second Org", "second@example.com");

    const names = listOrganizations().map((o) => o.name);
    expect(names).toEqual(["First Org", "Second Org"]);
  });
});
