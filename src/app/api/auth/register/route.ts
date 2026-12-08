import { z } from "zod";
import { config } from "@/lib/config";
import { createOrganization, findOrganizationByEmail } from "@/lib/db/repositories";
import { hashPassword } from "@/lib/auth/password";
import { startSession } from "@/lib/auth/session";
import { toPublicOrganization } from "@/lib/db/types";
import { AppError } from "@/lib/util/errors";
import { handler, ok } from "@/lib/util/api";

export const runtime = "nodejs";

const BodySchema = z.object({
  name: z.string().trim().min(2, "Organization name must be at least 2 characters.").max(120),
  email: z.string().trim().toLowerCase().email("Enter a valid email address."),
  password: z.string().min(8, "Password must be at least 8 characters.").max(200),
});

export const POST = handler(async (request: Request) => {
  const body = BodySchema.parse(await request.json());

  if (findOrganizationByEmail(body.email)) {
    throw AppError.conflict("CONFLICT", "An organization is already registered with that email.");
  }

  const org = createOrganization({
    name: body.name,
    email: body.email,
    passwordHash: await hashPassword(body.password),
  });

  await startSession(org.id);

  return ok(
    {
      organization: toPublicOrganization(org),
      assistantUrl: `${config.publicBaseUrl}/a/${org.assistant_token}`,
    },
    201,
  );
});
