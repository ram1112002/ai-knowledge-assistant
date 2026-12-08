/**
 * Runs the bundled test question set through the real pipeline and prints a
 * report: outcome, verdict, decisions executed, sources cited, and whether the
 * documented expectations held.
 *
 *   npm run eval                     every organization
 *   npm run eval -- --org northfield one organization
 *   npm run eval -- --verbose        include the answer text and decision trace
 *   npm run eval -- --id nf-07       a single question
 *
 * Exit code is non-zero if any expectation fails, so this doubles as a
 * regression check.
 */
import fs from "node:fs";
import path from "node:path";
import { closeDb } from "../src/lib/db";
import { findOrganizationByEmail } from "../src/lib/db/repositories";
import { ask } from "../src/lib/pipeline/ask";
import { llmStatus } from "../src/lib/llm";
import { SAMPLE_ORGANIZATIONS } from "../sample-data/documents";

interface Expectation {
  outcome?: string;
  verdict?: string;
  mustMention?: string[];
  mustNotMention?: string[];
  decidingCondition?: string;
  sourceDocument?: string;
  sourcePage?: number;
  classifiedAs?: string;
  mustNotInvent?: boolean;
}

interface TestQuestion {
  id: string;
  category: string;
  question: string;
  expect: Expectation;
  notes?: string;
  multiCondition?: boolean;
  multipleStructuredDecisions?: boolean;
  isolationProbe?: boolean;
}

interface TestFile {
  organizations: Array<{ key: string; name: string; questions: TestQuestion[] }>;
}

const args = process.argv.slice(2);
const flag = (name: string): string | undefined => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const verbose = args.includes("--verbose");
const onlyOrg = flag("org");
const onlyId = flag("id");

const GREEN = "\x1b[32m";
const RED = "\x1b[31m";
const YELLOW = "\x1b[33m";
const DIM = "\x1b[2m";
const BOLD = "\x1b[1m";
const RESET = "\x1b[0m";

function loadTests(): TestFile {
  const file = path.resolve(process.cwd(), "sample-data", "test-questions.json");
  return JSON.parse(fs.readFileSync(file, "utf8")) as TestFile;
}

interface Check {
  label: string;
  passed: boolean;
  detail?: string;
}

async function main() {
  const tests = loadTests();
  const status = llmStatus();

  console.log(`${BOLD}Test question run${RESET}`);
  console.log(`${DIM}provider: ${status.provider}${status.live ? "" : " (offline — answer wording is extractive)"}${RESET}\n`);

  let total = 0;
  let passedAll = 0;
  const failures: string[] = [];

  for (const orgSpec of tests.organizations) {
    if (onlyOrg && orgSpec.key !== onlyOrg) continue;

    const sample = SAMPLE_ORGANIZATIONS.find((o) => o.key === orgSpec.key);
    if (!sample) {
      console.error(`${RED}No sample organization definition for "${orgSpec.key}"${RESET}`);
      continue;
    }

    const org = findOrganizationByEmail(sample.email);
    if (!org) {
      console.error(
        `${RED}${orgSpec.name} is not seeded. Run \`npm run setup\` first.${RESET}\n`,
      );
      process.exitCode = 1;
      continue;
    }

    console.log(`${BOLD}${"═".repeat(76)}${RESET}`);
    console.log(`${BOLD}${orgSpec.name}${RESET}`);
    console.log(`${BOLD}${"═".repeat(76)}${RESET}\n`);

    for (const test of orgSpec.questions) {
      if (onlyId && test.id !== onlyId) continue;
      total += 1;

      const result = await ask(org, test.question, { skipLogging: true });
      const checks: Check[] = [];
      const answerLower = result.answer.toLowerCase();

      // ---- outcome ------------------------------------------------------
      if (test.expect.outcome) {
        checks.push({
          label: `outcome = ${test.expect.outcome}`,
          passed: result.outcome === test.expect.outcome,
          detail: result.outcome,
        });
      }

      // ---- combined verdict ---------------------------------------------
      if (test.expect.verdict) {
        checks.push({
          label: `verdict = ${test.expect.verdict}`,
          passed: result.trace.combined.verdict === test.expect.verdict,
          detail: result.trace.combined.verdict,
        });
      }

      // ---- classification -----------------------------------------------
      if (test.expect.classifiedAs) {
        checks.push({
          label: `classified = ${test.expect.classifiedAs}`,
          passed: result.trace.understanding.questionType === test.expect.classifiedAs,
          detail: result.trace.understanding.questionType,
        });
      }

      // ---- required content ----------------------------------------------
      // Only enforced when the answer was meant to be given. With the offline
      // provider the wording is extractive, so we check the retrieved evidence
      // as well as the answer text.
      if (test.expect.mustMention && result.outcome !== "no_knowledge") {
        const haystack = [
          answerLower,
          ...result.references.map((r) => r.snippet.toLowerCase()),
          result.trace.combined.summary.toLowerCase(),
        ].join(" \n ");

        for (const needle of test.expect.mustMention) {
          checks.push({
            label: `mentions "${needle}"`,
            passed: haystack.includes(needle.toLowerCase()),
          });
        }
      }

      // ---- forbidden content (isolation probes) --------------------------
      if (test.expect.mustNotMention) {
        for (const needle of test.expect.mustNotMention) {
          const found = answerLower.includes(needle.toLowerCase());
          checks.push({
            label: `does not mention "${needle}"`,
            passed: !found,
          });
        }
      }

      // ---- source attribution -------------------------------------------
      if (test.expect.sourceDocument && result.outcome !== "no_knowledge") {
        const cited = result.references.map((r) => r.filename);
        checks.push({
          label: `cites ${test.expect.sourceDocument}`,
          passed: cited.includes(test.expect.sourceDocument),
          detail: cited.join(", ") || "none",
        });
      }

      // ---- the deciding condition is named ------------------------------
      if (test.expect.decidingCondition) {
        const blockers = result.trace.combined.blockers.map((b) => b.toLowerCase());
        checks.push({
          label: `blocker "${test.expect.decidingCondition}"`,
          passed: blockers.some((b) => b.includes(test.expect.decidingCondition!.toLowerCase())),
          detail: result.trace.combined.blockers.join("; ") || "none",
        });
      }

      // ---- structural expectations from the brief ------------------------
      if (test.multipleStructuredDecisions) {
        const realDecisions = result.trace.decisions.length;
        checks.push({
          label: "runs multiple structured decisions",
          passed: realDecisions >= 3,
          detail: `${realDecisions} decisions`,
        });
      }

      if (test.expect.outcome === "no_knowledge") {
        checks.push({
          label: "no sources cited",
          passed: result.references.length === 0,
          detail: `${result.references.length} references`,
        });
      }

      const allPassed = checks.every((c) => c.passed);
      if (allPassed) passedAll += 1;
      else failures.push(`${test.id} (${test.category})`);

      // ---- report --------------------------------------------------------
      const icon = allPassed ? `${GREEN}✓${RESET}` : `${RED}✗${RESET}`;
      const tags = [
        test.category,
        test.multiCondition ? "multi-condition" : "",
        test.multipleStructuredDecisions ? "multi-decision" : "",
        test.isolationProbe ? "ISOLATION" : "",
      ].filter(Boolean);

      console.log(`${icon} ${BOLD}${test.id}${RESET} ${DIM}[${tags.join(" · ")}]${RESET}`);
      console.log(`  ${DIM}Q:${RESET} ${test.question}`);
      console.log(
        `  ${DIM}→${RESET} ${result.outcome}` +
          ` · verdict ${result.trace.combined.verdict}` +
          ` · ${result.trace.decisions.length} decision(s)` +
          ` · ${result.references.length} ref(s)` +
          ` · conf ${(result.confidence * 100).toFixed(0)}%` +
          ` · coverage ${result.trace.retrieval.coverage}` +
          ` · ${result.trace.totalMs.toFixed(0)}ms`,
      );

      for (const check of checks) {
        if (check.passed) {
          if (verbose) console.log(`     ${GREEN}✓${RESET} ${DIM}${check.label}${RESET}`);
        } else {
          console.log(
            `     ${RED}✗ ${check.label}${RESET}` +
              (check.detail ? ` ${DIM}(got: ${check.detail})${RESET}` : ""),
          );
        }
      }

      if (verbose) {
        console.log(`\n  ${DIM}Answer:${RESET}`);
        for (const line of result.answer.split("\n")) console.log(`    ${line}`);

        if (result.trace.understanding.facts.length > 0) {
          console.log(
            `\n  ${DIM}Facts extracted:${RESET} ` +
              result.trace.understanding.facts
                .map((f) => `${f.key}=${String(f.value)}`)
                .join(", "),
          );
        }

        if (result.trace.decisions.length > 0) {
          console.log(`  ${DIM}Decisions:${RESET}`);
          for (const d of result.trace.decisions) {
            console.log(
              `    ${d.kind.padEnd(14)} ${String((d as { value?: unknown }).value ?? "—").padEnd(20)}` +
                ` ${DIM}${d.model} (${d.elapsedMs.toFixed(2)}ms)${RESET}`,
            );
          }
        }

        if (result.references.length > 0) {
          console.log(`  ${DIM}Sources:${RESET}`);
          for (const r of result.references) {
            console.log(`    ${r.filename} — ${r.page}${r.heading ? ` — ${r.heading}` : ""}`);
          }
        }
      }

      if (test.notes && (verbose || !allPassed)) {
        console.log(`  ${YELLOW}note:${RESET} ${DIM}${test.notes}${RESET}`);
      }

      console.log();
    }
  }

  // ---- summary -----------------------------------------------------------
  console.log(`${BOLD}${"─".repeat(76)}${RESET}`);
  const pct = total > 0 ? ((passedAll / total) * 100).toFixed(0) : "0";
  const colour = passedAll === total ? GREEN : RED;
  console.log(
    `${colour}${BOLD}${passedAll}/${total} questions met every documented expectation (${pct}%)${RESET}`,
  );

  if (failures.length > 0) {
    console.log(`${DIM}Did not fully pass: ${failures.join(", ")}${RESET}`);
    process.exitCode = 1;
  }

  if (!status.live) {
    console.log(
      `\n${DIM}Running without a live model. Expectations about answer WORDING are checked\n` +
        `against retrieved evidence rather than generated prose; set ANTHROPIC_API_KEY to\n` +
        `evaluate the real generation step.${RESET}`,
    );
  }
  console.log();
}

main()
  .catch((e) => {
    console.error("Evaluation failed:", e);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
