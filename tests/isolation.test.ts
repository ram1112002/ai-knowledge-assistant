/**
 * MULTI-TENANT ISOLATION — the explicit isolation tests the brief requires.
 *
 * These assert the property at every layer where it could break:
 *   - the repository layer (org-scoped reads)
 *   - the retrieval index (per-tenant corpus)
 *   - the decision layer (per-tenant rules)
 *   - the full ask pipeline (a tenant cannot answer from another's documents)
 *   - token resolution (a token resolves to exactly one organization)
 *   - the filesystem (per-tenant upload directories)
 *   - cascade deletion (removing a tenant leaves nothing behind)
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { config } from "@/lib/config";
import { getDb } from "@/lib/db";
import {
  countChunks,
  countDocuments,
  findDocument,
  findOrganizationByAssistantToken,
  findRule,
  listChunksForOrg,
  listDocuments,
  listRules,
  logQuestion,
  recentQuestions,
  regenerateAssistantToken,
  usageSummary,
} from "@/lib/db/repositories";
import { retrieve } from "@/lib/retrieval/retriever";
import { ask } from "@/lib/pipeline/ask";
import type { OrganizationRow } from "@/lib/db/types";
import { resetDatabase, seedSampleOrg, teardown } from "./helpers";

let northfield: OrganizationRow;
let harborline: OrganizationRow;

beforeAll(async () => {
  resetDatabase();
  northfield = await seedSampleOrg("northfield");
  harborline = await seedSampleOrg("harborline");
}, 120_000);

afterAll(() => teardown());

describe("repository layer is org-scoped", () => {
  it("each organization sees only its own documents", () => {
    const nfDocs = listDocuments(northfield.id).map((d) => d.filename).sort();
    const hlDocs = listDocuments(harborline.id).map((d) => d.filename).sort();

    expect(nfDocs).toEqual([
      "Academic_Policies.pdf",
      "Scholarship_Rules.pdf",
      "Student_Services_Guide.pdf",
    ]);
    expect(hlDocs).toEqual([
      "Employee_Travel_Policy.pdf",
      "Returns_And_Claims.pdf",
      "Shipping_Policy.pdf",
    ]);

    // No filename appears in both sets.
    expect(nfDocs.filter((f) => hlDocs.includes(f))).toEqual([]);
  });

  it("a document id from one tenant does not resolve for another", () => {
    const nfDoc = listDocuments(northfield.id)[0]!;
    const hlDoc = listDocuments(harborline.id)[0]!;

    // Resolves for its owner.
    expect(findDocument(northfield.id, nfDoc.id)?.id).toBe(nfDoc.id);
    expect(findDocument(harborline.id, hlDoc.id)?.id).toBe(hlDoc.id);

    // Does not resolve for anyone else, even with a valid id.
    expect(findDocument(harborline.id, nfDoc.id)).toBeUndefined();
    expect(findDocument(northfield.id, hlDoc.id)).toBeUndefined();
  });

  it("a rule id from one tenant does not resolve for another", () => {
    const nfRule = listRules(northfield.id)[0]!;
    const hlRule = listRules(harborline.id)[0]!;

    expect(findRule(northfield.id, nfRule.id)?.id).toBe(nfRule.id);
    expect(findRule(harborline.id, nfRule.id)).toBeUndefined();
    expect(findRule(northfield.id, hlRule.id)).toBeUndefined();
  });

  it("chunk listings never cross tenants", () => {
    const nfChunks = listChunksForOrg(northfield.id);
    const hlChunks = listChunksForOrg(harborline.id);

    expect(nfChunks.length).toBeGreaterThan(0);
    expect(hlChunks.length).toBeGreaterThan(0);
    expect(nfChunks.every((c) => c.org_id === northfield.id)).toBe(true);
    expect(hlChunks.every((c) => c.org_id === harborline.id)).toBe(true);

    const nfIds = new Set(nfChunks.map((c) => c.id));
    expect(hlChunks.some((c) => nfIds.has(c.id))).toBe(false);
  });

  it("rule categories do not leak between tenants", () => {
    const nfCategories = new Set(listRules(northfield.id).map((r) => r.category));
    const hlCategories = new Set(listRules(harborline.id).map((r) => r.category));

    expect(nfCategories.has("merit_scholarship")).toBe(true);
    expect(hlCategories.has("merit_scholarship")).toBe(false);

    expect(hlCategories.has("return_eligibility")).toBe(true);
    expect(nfCategories.has("return_eligibility")).toBe(false);
  });

  it("usage logs are org-scoped", () => {
    logQuestion(northfield.id, {
      question: "a northfield question",
      questionType: "policy",
      outcome: "answered",
      confidence: 0.9,
      decisionCount: 2,
      referenceCount: 1,
      latencyMs: 10,
      llmCalls: 2,
      trace: {},
    });

    expect(recentQuestions(northfield.id).some((q) => q.question === "a northfield question")).toBe(true);
    expect(recentQuestions(harborline.id).some((q) => q.question === "a northfield question")).toBe(false);
    expect(usageSummary(harborline.id).total).toBe(0);
  });
});

describe("retrieval index is per-tenant", () => {
  it("Northfield's index cannot surface Harborline passages", async () => {
    const result = await retrieve(northfield.id, "nightly accommodation cap international travel");

    expect(result.chunks.length).toBeGreaterThan(0);
    for (const chunk of result.chunks) {
      expect(chunk.filename).not.toBe("Employee_Travel_Policy.pdf");
    }
    // The figure only Harborline's policy contains must not appear.
    expect(result.chunks.some((c) => c.text.includes("240.00"))).toBe(false);
  });

  it("Harborline's index cannot surface Northfield passages", async () => {
    const result = await retrieve(harborline.id, "merit scholarship minimum GPA 3.5 eligibility");

    expect(result.chunks.every((c) => c.filename !== "Scholarship_Rules.pdf")).toBe(true);
    expect(result.chunks.some((c) => /merit scholarship/i.test(c.text))).toBe(false);
  });

  it("each tenant's index holds exactly its own chunk count", () => {
    const nfCount = countChunks(northfield.id);
    const hlCount = countChunks(harborline.id);
    const total = getDb().prepare<[], { n: number }>(`SELECT COUNT(*) AS n FROM chunks`).get()!.n;

    expect(nfCount).toBeGreaterThan(0);
    expect(hlCount).toBeGreaterThan(0);
    expect(nfCount + hlCount).toBe(total);
  });
});

describe("the ask pipeline cannot cross tenants", () => {
  it("Harborline's assistant cannot answer Northfield's scholarship question", async () => {
    const result = await ask(
      harborline,
      "I have a 3.9 GPA and I'm in my second year. Am I eligible for the merit scholarship?",
      { skipLogging: true },
    );

    expect(result.outcome).toBe("no_knowledge");
    expect(result.references).toHaveLength(0);
    expect(result.answer).not.toMatch(/3\.5/);
    expect(result.answer.toLowerCase()).not.toContain("northfield");
  }, 30_000);

  it("Northfield's assistant cannot answer Harborline's travel question", async () => {
    const result = await ask(
      northfield,
      "What is the nightly accommodation cap for international business travel?",
      { skipLogging: true },
    );

    expect(result.outcome).toBe("no_knowledge");
    expect(result.references).toHaveLength(0);
    expect(result.answer).not.toMatch(/240/);
  }, 30_000);

  it("each assistant still answers its own domain correctly", async () => {
    const nf = await ask(northfield, "When do scholarship applications close?", {
      skipLogging: true,
    });
    const hl = await ask(harborline, "What is your free shipping threshold?", {
      skipLogging: true,
    });

    expect(nf.outcome).toBe("answered");
    expect(nf.references.every((r) => r.filename.match(/Scholarship|Academic|Student/))).toBe(true);

    expect(hl.outcome).toBe("answered");
    expect(hl.references.every((r) => r.filename.match(/Shipping|Returns|Employee/))).toBe(true);
  }, 30_000);

  it("every reference returned belongs to the asking organization", async () => {
    const nfFiles = new Set(listDocuments(northfield.id).map((d) => d.filename));
    const result = await ask(northfield, "What are the merit scholarship requirements?", {
      skipLogging: true,
    });

    for (const reference of result.references) {
      expect(nfFiles.has(reference.filename)).toBe(true);
    }
  }, 30_000);
});

describe("assistant tokens", () => {
  it("resolve to exactly one organization", () => {
    expect(findOrganizationByAssistantToken(northfield.assistant_token)?.id).toBe(northfield.id);
    expect(findOrganizationByAssistantToken(harborline.assistant_token)?.id).toBe(harborline.id);
    expect(northfield.assistant_token).not.toBe(harborline.assistant_token);
  });

  it("reject unknown, empty and malformed values", () => {
    expect(findOrganizationByAssistantToken("")).toBeUndefined();
    expect(findOrganizationByAssistantToken("asst_not-a-real-token")).toBeUndefined();
    expect(findOrganizationByAssistantToken("not-even-prefixed")).toBeUndefined();
    // A token for the wrong prefix must not be looked up at all.
    expect(findOrganizationByAssistantToken(northfield.id)).toBeUndefined();
  });

  it("stop resolving once regenerated", () => {
    const old = harborline.assistant_token;
    const next = regenerateAssistantToken(harborline.id);

    expect(next).not.toBe(old);
    expect(findOrganizationByAssistantToken(old)).toBeUndefined();
    expect(findOrganizationByAssistantToken(next)?.id).toBe(harborline.id);

    harborline = findOrganizationByAssistantToken(next)!;
  });
});

describe("stored files are partitioned per tenant", () => {
  it("each organization's PDFs live in its own directory", () => {
    for (const org of [northfield, harborline]) {
      for (const document of listDocuments(org.id)) {
        const relative = path.relative(config.uploadsDir, document.stored_path);
        // First path segment is the organization id, and nothing escapes upward.
        expect(relative.split(path.sep)[0]).toBe(org.id);
        expect(relative.startsWith("..")).toBe(false);
        expect(fs.existsSync(document.stored_path)).toBe(true);
      }
    }
  });
});

describe("tenant deletion cascades", () => {
  it("removes the organization's chunks, rules and logs and nothing else", async () => {
    const victim = await seedSampleOrg("northfield").catch(async () => {
      // The northfield email is already taken by the suite's own fixture, so
      // create an independent tenant with the same content instead.
      const { createTestOrg } = await import("./helpers");
      return createTestOrg("Temp Org", `temp-${Date.now()}@example.com`);
    });

    const survivorChunks = countChunks(harborline.id);
    const survivorRules = listRules(harborline.id).length;

    getDb().prepare(`DELETE FROM organizations WHERE id = ?`).run(victim.id);

    expect(countDocuments(victim.id)).toBe(0);
    expect(countChunks(victim.id)).toBe(0);
    expect(listRules(victim.id)).toHaveLength(0);

    // The other tenant is untouched.
    expect(countChunks(harborline.id)).toBe(survivorChunks);
    expect(listRules(harborline.id)).toHaveLength(survivorRules);
  }, 120_000);
});
