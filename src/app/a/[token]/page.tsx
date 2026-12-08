import { notFound } from "next/navigation";
import { findOrganizationByAssistantToken, listDocuments } from "@/lib/db/repositories";
import { VisitorChat } from "@/components/visitor-chat";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The public, login-free assistant. Designed to be framed by third-party pages
 * (see next.config.ts, which allows framing for this route only).
 *
 * The token is resolved server-side here purely to render the organization's
 * name and greeting. Nothing about the knowledge base is exposed, and the page
 * ships no credentials — the same public token is then used for /api/ask.
 */
export default async function AssistantPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const org = findOrganizationByAssistantToken(token);

  // An unknown token is a 404, not an error page that confirms the format.
  if (!org) notFound();

  const hasDocuments = listDocuments(org.id).some((d) => d.status === "ready");

  return (
    <VisitorChat
      token={token}
      orgName={org.name}
      greeting={org.assistant_greeting}
      hasDocuments={hasDocuments}
    />
  );
}
