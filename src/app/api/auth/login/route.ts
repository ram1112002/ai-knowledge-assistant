import { z } from "zod";
import { findOrganizationByEmail } from "@/lib/db/repositories";
import { verifyPassword } from "@/lib/auth/password";
import { startSession } from "@/lib/auth/session";
import { toPublicOrganization } from "@/lib/db/types";
import { AppError } from "@/lib/util/errors";
import { handler, ok } from "@/lib/util/api";

export const runtime = "nodejs";

const BodySchema = z.object({
  email: z.string().trim().toLowerCase().min(1, "Email is required."),
  password: z.string().min(1, "Password is required."),
});

export const POST = handler(async (request: Request) => {
  const body = BodySchema.parse(await request.json());

  const org = findOrganizationByEmail(body.email);

  // Always run the hash comparison, even for an unknown email, so response
  // timing does not reveal which addresses are registered.
  const valid = org
    ? await verifyPassword(body.password, org.password_hash)
    : await verifyPassword(body.password, "scrypt$16384$8$1$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=");

  if (!org || !valid) {
    throw new AppError("UNAUTHENTICATED", "That email and password do not match.", 401);
  }

  await startSession(org.id);
  return ok({ organization: toPublicOrganization(org) });
});
