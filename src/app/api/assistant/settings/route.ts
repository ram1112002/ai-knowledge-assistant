import { z } from "zod";
import { requireOrg } from "@/lib/auth/session";
import { updateOrganizationSettings } from "@/lib/db/repositories";
import { toPublicOrganization } from "@/lib/db/types";
import { handler, ok } from "@/lib/util/api";

export const runtime = "nodejs";

const BodySchema = z.object({
  allowedOrigins: z.array(z.string().trim().max(200)).max(20).optional(),
  assistantGreeting: z.string().trim().max(300).optional(),
});

/** PATCH /api/assistant/settings — embed allowlist and greeting. */
export const PATCH = handler(async (request: Request) => {
  const org = await requireOrg();
  const body = BodySchema.parse(await request.json());
  const updated = updateOrganizationSettings(org.id, body);
  return ok({ organization: toPublicOrganization(updated) });
});
