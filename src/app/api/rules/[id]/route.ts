import { z } from "zod";
import { requireOrg } from "@/lib/auth/session";
import { deleteRule, findRule, setRuleEnabled } from "@/lib/db/repositories";
import { AppError } from "@/lib/util/errors";
import { handler, ok } from "@/lib/util/api";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

const PatchSchema = z.object({ enabled: z.boolean() });

/** PATCH /api/rules/:id — enable or disable a rule. */
export const PATCH = handler(async (request: Request, { params }: Params) => {
  const org = await requireOrg();
  const { id } = await params;
  const body = PatchSchema.parse(await request.json());

  if (!findRule(org.id, id)) throw AppError.notFound("That rule does not exist.");

  setRuleEnabled(org.id, id, body.enabled);
  return ok({ id, enabled: body.enabled });
});

/** DELETE /api/rules/:id */
export const DELETE = handler(async (_request: Request, { params }: Params) => {
  const org = await requireOrg();
  const { id } = await params;

  if (!deleteRule(org.id, id)) throw AppError.notFound("That rule does not exist.");
  return ok({ deleted: id });
});
