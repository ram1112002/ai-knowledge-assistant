import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { AppError, describeError } from "@/lib/util/errors";

export function ok<T>(data: T, status = 200): NextResponse {
  return NextResponse.json(data, { status });
}

/**
 * Single error funnel for every route. Converts AppError / ZodError into a
 * stable `{ error: { code, message, details? } }` envelope and makes sure an
 * unexpected throw never leaks a stack trace to a visitor.
 */
export function fail(e: unknown): NextResponse {
  if (e instanceof ZodError) {
    return NextResponse.json(
      {
        error: {
          code: "VALIDATION_ERROR",
          message: "Some of the values you sent are not valid.",
          details: e.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
        },
      },
      { status: 400 },
    );
  }

  const { code, message, status } = describeError(e);

  if (status >= 500) {
    // Server-side faults are logged in full but reported generically.
    console.error("[api] unhandled error:", e);
  }

  const details = e instanceof AppError ? e.details : undefined;
  return NextResponse.json(
    { error: { code, message, ...(details !== undefined ? { details } : {}) } },
    { status },
  );
}

/** Wraps a handler so every thrown error becomes a well-formed JSON response. */
export function handler<Args extends unknown[]>(
  fn: (...args: Args) => Promise<NextResponse>,
): (...args: Args) => Promise<NextResponse> {
  return async (...args: Args) => {
    try {
      return await fn(...args);
    } catch (e) {
      return fail(e);
    }
  };
}

/** Permissive CORS for the public assistant endpoint only. */
export function withCors(response: NextResponse, origin: string | null): NextResponse {
  response.headers.set("Access-Control-Allow-Origin", origin ?? "*");
  response.headers.set("Access-Control-Allow-Methods", "POST, OPTIONS");
  response.headers.set("Access-Control-Allow-Headers", "Content-Type");
  response.headers.set("Vary", "Origin");
  return response;
}
