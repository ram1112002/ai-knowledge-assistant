import crypto from "node:crypto";
import { cookies } from "next/headers";
import { config } from "@/lib/config";
import { AppError } from "@/lib/util/errors";
import {
  createSession,
  deleteSession,
  findSessionOrg,
  pruneExpiredSessions,
} from "@/lib/db/repositories";
import type { OrganizationRow } from "@/lib/db/types";

const COOKIE = config.security.sessionCookieName;

/**
 * Session cookies carry `<random>.<hmac>`. The HMAC means a tampered or forged
 * cookie is rejected before it ever reaches the database, and only the SHA-256
 * of the random part is stored server-side, so a database dump cannot be
 * replayed as a live session.
 */
function sign(raw: string): string {
  return crypto
    .createHmac("sha256", config.security.sessionSecret)
    .update(raw)
    .digest("base64url");
}

function pack(raw: string): string {
  return `${raw}.${sign(raw)}`;
}

function unpack(cookieValue: string): string | null {
  const idx = cookieValue.lastIndexOf(".");
  if (idx <= 0) return null;
  const raw = cookieValue.slice(0, idx);
  const mac = cookieValue.slice(idx + 1);
  const expected = sign(raw);
  if (mac.length !== expected.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(expected))) return null;
  return raw;
}

/** Issues a dashboard session and sets the cookie. */
export async function startSession(orgId: string): Promise<void> {
  pruneExpiredSessions();
  const raw = crypto.randomBytes(32).toString("base64url");
  createSession(orgId, raw);

  const jar = await cookies();
  jar.set(COOKIE, pack(raw), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: config.security.sessionTtlHours * 3600,
  });
}

export async function endSession(): Promise<void> {
  const jar = await cookies();
  const value = jar.get(COOKIE)?.value;
  if (value) {
    const raw = unpack(value);
    if (raw) deleteSession(raw);
  }
  jar.delete(COOKIE);
}

/** Returns the signed-in organization, or null. Never throws. */
export async function getCurrentOrg(): Promise<OrganizationRow | null> {
  const jar = await cookies();
  const value = jar.get(COOKIE)?.value;
  if (!value) return null;
  const raw = unpack(value);
  if (!raw) return null;
  return findSessionOrg(raw) ?? null;
}

/**
 * Guard for administrative API routes and dashboard pages.
 *
 * An assistant token can never satisfy this: tokens live in request bodies and
 * are resolved by a different code path that returns no session at all.
 */
export async function requireOrg(): Promise<OrganizationRow> {
  const org = await getCurrentOrg();
  if (!org) throw AppError.unauthenticated();
  return org;
}
