/**
 * Application error taxonomy. Each error carries an HTTP status and a stable
 * machine-readable code, so the API can return meaningful, user-facing messages
 * for every failure mode the brief calls out.
 */
export type AppErrorCode =
  | "VALIDATION_ERROR"
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "CONFLICT"
  | "INVALID_TOKEN"
  | "EMPTY_QUESTION"
  | "QUESTION_TOO_LONG"
  | "INVALID_PDF"
  | "PDF_TOO_LARGE"
  | "PDF_TOO_MANY_PAGES"
  | "DOCUMENT_LIMIT_REACHED"
  | "DUPLICATE_DOCUMENT"
  | "PROCESSING_FAILED"
  | "NO_KNOWLEDGE_BASE"
  | "LLM_UNAVAILABLE"
  | "DECISION_MODEL_FAILED"
  | "RATE_LIMITED"
  | "INTERNAL_ERROR";

export class AppError extends Error {
  readonly code: AppErrorCode;
  readonly status: number;
  readonly details?: unknown;

  constructor(code: AppErrorCode, message: string, status = 400, details?: unknown) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.status = status;
    this.details = details;
  }

  static validation(message: string, details?: unknown) {
    return new AppError("VALIDATION_ERROR", message, 400, details);
  }
  static unauthenticated(message = "You need to sign in to do that.") {
    return new AppError("UNAUTHENTICATED", message, 401);
  }
  static forbidden(message = "You do not have access to this resource.") {
    return new AppError("FORBIDDEN", message, 403);
  }
  static notFound(message = "Not found.") {
    return new AppError("NOT_FOUND", message, 404);
  }
  static conflict(code: AppErrorCode, message: string) {
    return new AppError(code, message, 409);
  }
  static rateLimited(message = "Too many questions. Please wait a moment and try again.") {
    return new AppError("RATE_LIMITED", message, 429);
  }
  static internal(message = "Something went wrong on our side.", details?: unknown) {
    return new AppError("INTERNAL_ERROR", message, 500, details);
  }
}

export function isAppError(e: unknown): e is AppError {
  return e instanceof AppError;
}

export function describeError(e: unknown): { code: AppErrorCode; message: string; status: number } {
  if (isAppError(e)) return { code: e.code, message: e.message, status: e.status };
  return {
    code: "INTERNAL_ERROR",
    message: "Something went wrong on our side.",
    status: 500,
  };
}
