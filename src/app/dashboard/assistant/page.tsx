import { requireOrg } from "@/lib/auth/session";
import { config } from "@/lib/config";
import { listDocuments } from "@/lib/db/repositories";
import { AssistantSettings } from "@/components/assistant-settings";
import { AssistantPreview } from "@/components/assistant-preview";

export default async function AssistantPage() {
  const org = await requireOrg();
  const documents = listDocuments(org.id).filter((d) => d.status === "ready");

  return (
    <div className="space-y-7">
      <div>
        <h1 className="text-2xl font-semibold">Assistant &amp; embed</h1>
        <p className="mt-1 text-sm muted">
          Your public assistant URL and the code to embed it in any website.
        </p>
      </div>

      <AssistantSettings
        token={org.assistant_token}
        baseUrl={config.publicBaseUrl}
        allowedOrigins={
          org.allowed_origins ? org.allowed_origins.split(",").map((s) => s.trim()).filter(Boolean) : []
        }
      />

      <AssistantPreview
        token={org.assistant_token}
        orgName={org.name}
        hasDocuments={documents.length > 0}
      />
    </div>
  );
}
