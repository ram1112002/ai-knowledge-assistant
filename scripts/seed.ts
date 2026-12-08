/**
 * Seeds the system with two organizations, their PDFs, and their decision rules.
 *
 *   npm run seed                  curated rules from sample-data/rules.ts (default)
 *   npm run seed -- --extract     run the real ingest-time LLM rule extraction
 *   npm run seed -- --force       wipe and re-seed even if organizations exist
 *
 * The curated path is the default so that a fresh clone with no API key still
 * produces a complete, working demo. `--extract` exercises the production code
 * path end to end.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { config } from "../src/lib/config";
import { closeDb } from "../src/lib/db";
import {
  createOrganization,
  findOrganizationByEmail,
  insertRule,
  listDocuments,
  updateOrganizationSettings,
} from "../src/lib/db/repositories";
import { hashPassword } from "../src/lib/auth/password";
import { ingestPdf } from "../src/lib/ingest/service";
import { llmStatus } from "../src/lib/llm";
import { SAMPLE_ORGANIZATIONS } from "../sample-data/documents";
import { SEED_RULES } from "../sample-data/rules";

const args = new Set(process.argv.slice(2));
const useLlmExtraction = args.has("--extract") || args.has("--extract-rules");
const force = args.has("--force");

const PDF_DIR = path.resolve(process.cwd(), "sample-data", "pdfs");

async function main() {
  const status = llmStatus();
  console.log("AI Knowledge & Decision Assistant — seeding\n");
  console.log(`  database        ${path.relative(process.cwd(), config.databasePath)}`);
  console.log(`  LLM provider    ${status.provider}${status.live ? "" : " (offline)"}`);
  console.log(
    `  rule source     ${useLlmExtraction ? "LLM extraction at ingest time" : "curated (sample-data/rules.ts)"}\n`,
  );

  if (useLlmExtraction && !status.live) {
    console.log(
      "  Note: --extract was requested but no live model is configured, so the\n" +
        "        deterministic extractor will run instead. Set ANTHROPIC_API_KEY for\n" +
        "        the real extraction pass.\n",
    );
  }

  const tokens: Array<{
    name: string;
    token: string;
    blurb: string;
    sampleQuestions: string[];
  }> = [];

  for (const sample of SAMPLE_ORGANIZATIONS) {
    console.log(`${sample.name}`);

    const existing = findOrganizationByEmail(sample.email);
    if (existing && !force) {
      console.log(`  already seeded (${existing.email}) — skipping. Use --force to re-seed.\n`);
      tokens.push({
        name: existing.name,
        token: existing.assistant_token,
        blurb: sample.blurb,
        sampleQuestions: sample.sampleQuestions,
      });
      continue;
    }

    const org = existing
      ? existing
      : createOrganization({
          name: sample.name,
          email: sample.email,
          passwordHash: await hashPassword(sample.password),
        });

    updateOrganizationSettings(org.id, { assistantGreeting: sample.greeting });
    console.log(`  organization    ${org.id}`);
    console.log(`  login           ${sample.email} / ${sample.password}`);

    // ---- documents --------------------------------------------------------
    const alreadyUploaded = new Set(listDocuments(org.id).map((d) => d.filename));

    for (const document of sample.documents) {
      if (alreadyUploaded.has(document.filename)) {
        console.log(`  · ${document.filename} already present — skipping`);
        continue;
      }

      const pdfPath = path.join(PDF_DIR, sample.key, document.filename);
      let bytes: Buffer;
      try {
        bytes = await fs.readFile(pdfPath);
      } catch {
        console.error(
          `  ! ${document.filename} not found at ${path.relative(process.cwd(), pdfPath)}.\n` +
            "    Run `npm run seed:pdfs` first.",
        );
        process.exitCode = 1;
        continue;
      }

      const result = await ingestPdf(
        org.id,
        org.name,
        { filename: document.filename, bytes: new Uint8Array(bytes) },
        // Only hit the LLM extractor when explicitly asked for.
        { extractRules: useLlmExtraction },
      );

      console.log(
        `  · ${document.filename}  ${result.pageCount} pages, ` +
          `${result.chunkCount} passages` +
          (useLlmExtraction ? `, ${result.ruleCount} rules extracted` : ""),
      );
      for (const warning of result.warnings) console.log(`      warning: ${warning}`);
    }

    // ---- curated rules ----------------------------------------------------
    if (!useLlmExtraction) {
      const documentIds = new Map(listDocuments(org.id).map((d) => [d.filename, d.id]));
      const rules = SEED_RULES[sample.key] ?? [];
      let inserted = 0;

      for (const rule of rules) {
        const documentId = documentIds.get(rule.documentFilename) ?? null;
        if (!documentId) {
          console.log(`  ! rule "${rule.name}" references a missing document — skipped`);
          continue;
        }

        insertRule(org.id, {
          documentId,
          name: rule.name,
          category: rule.category,
          decisionType: rule.decisionType,
          definition: {
            combinator: rule.combinator,
            ...(rule.threshold !== undefined ? { threshold: rule.threshold } : {}),
            conditions: rule.conditions,
          },
          weight: rule.weight ?? 1,
          sourcePage: rule.sourcePage,
          sourceQuote: rule.sourceQuote,
        });
        inserted += 1;
      }

      const categories = new Set(rules.map((r) => r.category));
      console.log(
        `  rules           ${inserted} across ${categories.size} categor${categories.size === 1 ? "y" : "ies"}`,
      );
    }

    console.log(`  assistant URL   ${config.publicBaseUrl}/a/${org.assistant_token}\n`);

    tokens.push({
      name: org.name,
      token: org.assistant_token,
      blurb: sample.blurb,
      sampleQuestions: sample.sampleQuestions,
    });
  }

  // ---- write the tokens the static embed demo page reads ------------------
  const demoFile = path.resolve(process.cwd(), "public", "embed-demo-tokens.json");
  await fs.writeFile(
    demoFile,
    `${JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        note: "Written by `npm run seed`. Read by public/embed-demo.html. Safe to delete.",
        organizations: tokens,
      },
      null,
      2,
    )}\n`,
  );
  console.log(`Wrote public/embed-demo-tokens.json for the embed demo page.`);

  console.log("\nSeeding complete. Next:");
  console.log("  npm run dev          then open http://localhost:3000");
  console.log("  npm run eval         run the 24 bundled test questions");
  console.log("  open http://localhost:3000/embed-demo.html   (both assistants embedded)\n");
}

main()
  .catch((e) => {
    console.error("\nSeeding failed:", e);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
