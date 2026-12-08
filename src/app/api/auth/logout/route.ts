import { endSession } from "@/lib/auth/session";
import { handler, ok } from "@/lib/util/api";

export const runtime = "nodejs";

export const POST = handler(async () => {
  await endSession();
  return ok({ success: true });
});
