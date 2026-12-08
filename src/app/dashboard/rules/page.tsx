import { requireOrg } from "@/lib/auth/session";
import { listDocuments, listRules } from "@/lib/db/repositories";
import { RulesManager } from "@/components/rules-manager";

export default async function RulesPage() {
  const org = await requireOrg();
  const rules = listRules(org.id);
  const names = new Map(listDocuments(org.id).map((d) => [d.id, d.filename]));

  return (
    <div className="space-y-7">
      <div>
        <h1 className="text-2xl font-semibold">Decision rules</h1>
        <p className="mt-1 max-w-3xl text-sm muted">
          These are the System 1 models&apos; inputs. Each rule was extracted once from a document
          at upload time and is stored as typed, machine-evaluable JSON. When a visitor asks a
          question, the rule engine evaluates them with plain arithmetic — no language model is
          involved in any decision.
        </p>
      </div>

      <RulesManager
        initialRules={rules.map((r) => ({
          id: r.id,
          name: r.name,
          category: r.category,
          decisionType: r.decision_type,
          definition: r.definition,
          enabled: r.enabled === 1,
          sourceDocument: r.document_id ? (names.get(r.document_id) ?? null) : null,
          sourcePage: r.source_page,
          sourceQuote: r.source_quote,
        }))}
      />
    </div>
  );
}
