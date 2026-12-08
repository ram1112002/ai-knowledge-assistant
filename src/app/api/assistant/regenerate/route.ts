import { config } from "@/lib/config";
import { requireOrg } from "@/lib/auth/session";
import { regenerateAssistantToken } from "@/lib/db/repositories";
import { handler, ok } from "@/lib/util/api";

export const runtime = "nodejs";

/**
 * POST /api/assistant/regenerate
 *
 * Rotates the public assistant token. Any embed still carrying the old token
 * stops resolving immediately, which is the revocation path for a snippet that
 * has been copied somewhere it should not be.
 */
export const POST = handler(async () => {
  const org = await requireOrg();
  const token = regenerateAssistantToken(org.id);

  return ok({
    assistantToken: token,
    assistantUrl: `${config.publicBaseUrl}/a/${token}`,
  });
});
