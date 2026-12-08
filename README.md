# AI Knowledge & Decision Assistant

A multi-tenant SaaS assistant. An organization signs up, uploads its policy
PDFs, and gets a shareable assistant URL plus an embed snippet. Visitors ask
questions on that page — no account — and get answers grounded in that
organization's documents, with `Document.pdf — Page 4` references.

The point of the build is **how the answer is produced**. A single LLM prompt is
not the architecture. Instead:

- an **LLM** reads the question and decomposes it into independent structured
  tasks, and later writes the final prose;
- **four System 1 decision models** — deterministic, no network, unit-tested —
  make the actual decisions;
- **application logic** combines those decisions, decides whether the evidence
  is sufficient to speak at all, and runs the workflow.

The dashboard ships a **live trace viewer** that shows every stage, colour-coded
by which engine ran it, so the separation is visible rather than claimed.

---

## Table of contents

1. [Quick start](#1-quick-start)
2. [Architecture](#2-architecture)
3. [Knowledge base: PDF to retrievable evidence](#3-knowledge-base-pdf-to-retrievable-evidence)
4. [AI architecture: LLM vs System 1 vs application logic](#4-ai-architecture-llm-vs-system-1-vs-application-logic)
5. [Security and multi-tenant isolation](#5-security-and-multi-tenant-isolation)
6. [API reference](#6-api-reference)
7. [Error handling](#7-error-handling)
8. [Test data and evaluation](#8-test-data-and-evaluation)
9. [Tests](#9-tests)
10. [Configuration reference](#10-configuration-reference)
11. [Known limitations and production improvements](#11-known-limitations-and-production-improvements)

Companion documents:

- [`docs/TEST_DATA.md`](docs/TEST_DATA.md) — every sample document, decision rule
  and test question, with expected *and* actual results side by side.
- [`docs/DEMO_SCRIPT.md`](docs/DEMO_SCRIPT.md) — a shot-by-shot script for the
  demo recording.

---

## 1. Quick start

### Prerequisites

| Requirement | Version | Notes |
|---|---|---|
| Node.js | 20.x or 22.x LTS | `better-sqlite3` is a native module and needs a matching prebuilt binary or local toolchain |
| npm | 10+ | ships with Node 20/22 |
| Anthropic API key | optional | **the app runs fully without one** — see below |

No database server to install. Storage is SQLite in a local file.

### Run it

```bash
npm install
npm run setup     # generates the sample PDFs, then seeds two organizations
npm run dev       # http://localhost:3000
```

That is the whole setup. `npm run setup` is idempotent — re-run it any time to
get back to a clean demo state.

### Seeded logins

| Organization | Email | Password |
|---|---|---|
| Northfield University | `northfield@example.edu` | `demo-password-1` |
| Harborline Logistics | `ops@harborline.example.com` | `demo-password-2` |

These are throwaway demo credentials for local sample data, defined in
[`sample-data/documents.ts`](sample-data/documents.ts). They are not secrets,
and no real API key, password, or token is committed anywhere in this
repository.

### Environment

Everything is optional. [`.env.example`](.env.example) documents every value;
copy it if you want to change defaults:

```bash
cp .env.example .env.local
```

Two values matter in practice:

```bash
ANTHROPIC_API_KEY=sk-ant-...   # enables real understanding + generation
SESSION_SECRET=...             # required in production; signs session cookies
```

Generate a session secret with:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

### Running without an API key

With no key, the app selects a deterministic offline provider
([`src/lib/llm/heuristic-provider.ts`](src/lib/llm/heuristic-provider.ts)) for
the two LLM stages. It performs real decomposition — clause splitting, fact
extraction, task routing — using rules instead of a model, and writes answers by
composing retrieved evidence.

This is a deliberate engineering decision, not a shortcut:

- a reviewer can clone, `npm run setup`, and have a working product in two
  minutes with no account and no spend;
- the test suite and the evaluation harness are fully deterministic;
- the System 1 decision layer — the part the assignment weights most heavily —
  is **identical** in both modes, because it never calls a model.

Set a key and the Anthropic provider takes over the language stages. The
decision layer does not change. `GET /api/health` reports which provider is
live, and the dashboard shows it on every trace.

### What to click, in order

1. `/register` — create an organization (or log in with a seeded one).
2. `/dashboard/knowledge` — upload a PDF; watch limits enforced.
3. `/dashboard/rules` — the extracted System 1 decision rules, with the page and
   quote each came from.
4. `/dashboard/assistant` — the assistant URL, the embed snippet, token
   regeneration, and the **live trace preview**. Ask a multi-condition question
   here; this is the most informative screen in the app.
5. `http://localhost:3000/embed-demo.html` — a plain static page, no framework,
   with **both** organizations' assistants embedded side by side. Ask each one
   the other's question to see isolation first-hand.
6. `/dashboard/usage` — questions asked, answered, and unable-to-answer.

---

## 2. Architecture

### Stack

| Layer | Choice | Why |
|---|---|---|
| App | Next.js 16 App Router, React 19, TypeScript strict | one deployable for dashboard, public assistant page and API; server components keep tenant data server-side by default |
| Storage | SQLite via `better-sqlite3` (WAL) | zero-setup for a reviewer; synchronous API makes transactional tenant writes simple |
| Vectors | in-process index, embeddings stored as `BLOB` | avoids a vector-DB dependency at this scale; swap path documented in §11 |
| PDF | `pdfjs-dist` legacy build | per-page text with coordinates, pure JS, no system binaries |
| LLM | Anthropic Claude via `@anthropic-ai/sdk`, with offline fallback | Haiku for structured understanding, Sonnet for prose |
| Validation | `zod` | one schema layer for request bodies and for LLM JSON output |
| Tests | `vitest` | 185 tests including explicit isolation tests |

### Component map

```
src/
├─ app/
│  ├─ (auth)/{login,register}      Account screens
│  ├─ dashboard/                   Admin UI (session-guarded server components)
│  │  ├─ page.tsx                  Account overview
│  │  ├─ knowledge/                Upload, list, delete documents
│  │  ├─ rules/                    System 1 decision rules
│  │  ├─ assistant/                URL, embed code, token rotation, LIVE TRACE
│  │  └─ usage/                    Counters
│  ├─ a/[token]/                   PUBLIC assistant page (embeddable, no login)
│  └─ api/                         JSON API (see §6)
├─ components/                     Client components (chat, managers, trace viewer)
└─ lib/
   ├─ config.ts                    Every tunable and mandated limit, in one place
   ├─ db/
   │  ├─ schema.sql                Single source of truth for the schema
   │  ├─ repositories.ts           TENANT ISOLATION BOUNDARY
   │  └─ types.ts                  Row types + public projections
   ├─ auth/{password,session}.ts   scrypt hashing, HMAC-signed session cookies
   ├─ ingest/
   │  ├─ pdf.ts                    Validation + per-page text extraction
   │  ├─ chunker.ts                Section-aware chunking (page fidelity)
   │  └─ service.ts                Ingest orchestration + limit enforcement
   ├─ retrieval/
   │  ├─ tokenize.ts               Normalisation, stemming, bigrams
   │  ├─ bm25.ts                   Field-weighted BM25
   │  ├─ embeddings.ts             Local lexical projection embedding
   │  └─ retriever.ts              Hybrid fusion + COVERAGE (groundedness)
   ├─ decisions/                   ← SYSTEM 1 LAYER (no LLM, no network)
   │  ├─ rule-engine.ts            Tri-state condition evaluator
   │  ├─ boolean-model.ts          Decision type 1
   │  ├─ choice-model.ts           Decision type 2
   │  ├─ score-model.ts            Decision type 3
   │  ├─ classification-model.ts   Decision type 4
   │  ├─ combiner.ts               Pure combination logic
   │  └─ types.ts                  Decision shapes + narrowing predicates
   ├─ llm/                         ← LANGUAGE LAYER ONLY
   │  ├─ anthropic-provider.ts     Real model calls
   │  ├─ heuristic-provider.ts     Deterministic offline provider
   │  ├─ prompts.ts                Understanding / generation / extraction
   │  └─ index.ts                  Provider selection + fallback
   └─ pipeline/ask.ts              ← THE ORCHESTRATOR (application logic)
```

### Data flow

```
                 ┌──────────────────────────────────────────────┐
 ORG ADMIN       │ /dashboard  (session cookie required)        │
 ───────────────▶│  upload PDF ──▶ POST /api/documents          │
                 └───────────────────────┬──────────────────────┘
                                         │
                      ┌──────────────────▼─────────────────────┐
                      │ INGEST (src/lib/ingest)                │
                      │ 1. validate: %PDF magic, ≤10MB, ≤20pp, │
                      │    ≤10 docs/org, duplicate sha256      │
                      │ 2. extract text per page (pdfjs)       │
                      │ 3. section-aware chunk (page retained) │
                      │ 4. embed each chunk → BLOB             │
                      │ 5. LLM rule extraction (optional)      │
                      └──────────────────┬─────────────────────┘
                                         │ all rows carry org_id
                      ┌──────────────────▼─────────────────────┐
                      │ SQLite: documents, chunks,             │
                      │         decision_rules, question_logs  │
                      └──────────────────┬─────────────────────┘
                                         │
 VISITOR                                 │
 ───────────────▶ /a/:token  or  <iframe>│
                 └──▶ POST /api/ask ─────┘
                           │
                           ▼
                 ┌───────────────────────────────────────────────┐
                 │ ASK PIPELINE (src/lib/pipeline/ask.ts)        │
                 │ [1] tenant resolution         application     │
                 │ [2] understand + decompose    LLM             │
                 │ [3] hybrid retrieval          retrieval       │
                 │ [4] System 1 decisions        deterministic   │  ← parallel
                 │ [5] combination               application     │
                 │ [6] groundedness gate         application     │
                 │ [7] answer generation         LLM             │
                 └───────────────────────┬───────────────────────┘
                                         ▼
                        answer + source references + usage log
```

### API flow for one visitor question

1. `POST /api/ask` with `{ token, question, history }`.
2. `findOrganizationByAssistantToken(token)` — requires the `asst_` prefix;
   unknown token → `401 INVALID_TOKEN` with a user-facing message.
3. Optional per-tenant embed origin allowlist check against the `Origin` header.
4. Fixed-window rate limit, keyed per organization.
5. Empty / over-length question → `EMPTY_QUESTION` / `QUESTION_TOO_LONG`.
6. `runAskPipeline(org, question, history)` — the seven stages above. **Every
   read inside takes `org.id`.**
7. `logQuestion(org.id, …)` records the outcome for the usage counters.
8. Response: `{ answer, references[], outcome, confidence, decisions summary }`.
   The full decision `trace` is attached **only** when the caller is the
   signed-in owner of that organization previewing from the dashboard.

---

## 3. Knowledge base: PDF to retrievable evidence

### Upload and validation

Enforced in [`src/lib/ingest/service.ts`](src/lib/ingest/service.ts), with the
limits declared once in [`src/lib/config.ts`](src/lib/config.ts):

| Rule | Limit | Error code |
|---|---|---|
| Documents per organization | 10 | `DOCUMENT_LIMIT_REACHED` |
| Pages per PDF | 20 | `PDF_TOO_MANY_PAGES` |
| Bytes per PDF | 10 MB | `PDF_TOO_LARGE` |
| Must be a real PDF | `%PDF-` magic + parseable | `INVALID_PDF` |
| Same file twice | sha256 unique per org | `DUPLICATE_DOCUMENT` |
| Text-free (scanned) PDF | no extractable text | `PROCESSING_FAILED` |

Size and magic bytes are checked **before** parsing, so a 2 GB upload is
rejected without being handed to the PDF engine. Page count is checked
immediately after the document opens, before any text extraction work.

Documents can be viewed, deleted, and replaced (delete then re-upload). Deleting
a document cascades to its chunks and its extracted rules via
`ON DELETE CASCADE`, so the index can never retain orphaned evidence.

### Extraction

`pdfjs-dist`'s legacy build runs in Node. Two details that mattered:

- the worker is resolved explicitly with
  `createRequire(import.meta.url).resolve("pdfjs-dist/legacy/build/pdf.worker.mjs")`;
- pdf.js **takes ownership of the buffer it is given and detaches the caller's
  view**, so every parse is handed `bytes.slice()`. Without that copy the second
  parse and the file write both fail on a detached `ArrayBuffer`.

Text is reassembled per page from item coordinates, so line and paragraph breaks
survive. Each page is kept as a separate unit — the page number is part of the
product promise, so it is never inferred later.

### Chunking

[`src/lib/ingest/chunker.ts`](src/lib/ingest/chunker.ts). Target ~900 characters
with ~150 characters of overlap, but the structural rules matter more than the
sizes:

- **A heading is a hard boundary.** A new section always starts a new chunk.
  Merging "Returns" with "Non-returnable items" would let a hit on one cite the
  page of the other, and the citation is the product.
- **Overlap never crosses a section or a page.** Overlap exists to keep a rule
  that straddles a paragraph break intact, not to blend topics.
- **Running headers and footers are stripped** by detecting lines repeated in
  the first/last two lines of ≥60% of pages, so boilerplate does not dominate
  the term statistics.
- Each chunk stores `document_id`, `org_id`, `page`, `heading`, `text`,
  `embedding`, and ordinal position.

Before this rewrite the median chunk was 1061 characters spanning three pages
and mixing sections; afterwards it is ~492 characters on a single page. Page
citations went from approximate to exact.

### Indexing and retrieval

Two independent channels over the same chunks, fused:

**Lexical — BM25** ([`bm25.ts`](src/lib/retrieval/bm25.ts)): field-weighted
(heading weighted above body), with bigrams and probabilistic IDF, `k1 = 1.4`,
`b = 0.72`. This is what catches exact policy vocabulary — "concealed damage",
"merit scholarship".

**Dense — local projection embedding**
([`embeddings.ts`](src/lib/retrieval/embeddings.ts)): a deterministic 384-dim
signed-hash projection over tokens, bigrams and character trigrams,
L2-normalised, compared by cosine.

> **This is honestly not a trained neural embedding.** It is a learned-free
> projection that buys morphological and typo robustness ("shipping" ≈ "shipment",
> "scholorship" ≈ "scholarship") without an API round-trip per chunk or a model
> download. It does **not** capture paraphrase the way a trained sentence encoder
> does. §11 documents the upgrade path, which is a single interface swap.

**Fusion**: each channel contributes a ranked list of 24 candidates, combined by
Reciprocal Rank Fusion (`k = 60`) with per-channel weights, then **neighbour
expansion** pulls in adjacent chunks of a winning chunk so a rule split across a
boundary is presented whole. Top 6 go to the generator.

**Multi-query expansion**: the understanding stage emits alternative phrasings
of the question; each is retrieved independently and the results are fused. A
visitor who asks "can I send batteries overnight?" still reaches a chunk written
as "hazardous materials are excluded from Express service".

### Document and page references

Every chunk carries its document and page from ingest onwards, so a reference is
read off the retrieved chunk rather than reconstructed:

```
Scholarship_Rules.pdf — Page 4
```

The generator is required to emit a `citedEvidence` array of evidence indices.
References the generator actually cited are marked as such; the remaining
retrieved passages are still shown as supporting context. Decision rules carry
their own `source_page` and `source_quote`, so a decision can cite the clause it
applied — visible in the trace viewer and on the rules screen.

### Groundedness: the coverage signal

The hard part is knowing when **not** to answer. `computeCoverage()` in
[`retriever.ts`](src/lib/retrieval/retriever.ts) produces an absolute 0–1
estimate from four signals:

| Weight | Signal | Intuition |
|---|---|---|
| 0.50 | **IDF-weighted evidence term coverage** | did the retrieved text actually contain the question's distinctive words? An absent distinctive term gets *maximum* weight — a missing rare word is the strongest possible signal of a miss |
| 0.22 | Lexical quality | top BM25 score, saturated |
| 0.13 | Dense quality | top cosine similarity, saturated |
| 0.15 | Distinctiveness | `(top − mean(rest)) / top` — a real hit stands out from the field |

A small multiplier rewards both channels agreeing.

An earlier version derived coverage from the RRF score. **That cannot work:** RRF
encodes ordering only, and something is always ranked first, so the score
saturates for every query — including "who won the football match last night?".
Coverage must be built from absolute signals.

Calibration against the bundled 24-question set:

| Question class | Coverage range |
|---|---|
| In-domain | 0.53 – 0.95 |
| Out-of-domain / cross-tenant | 0.21 – 0.44 |

The gate sits at **0.48**, inside a measured 0.09 gap. Below it, the assistant
says the knowledge base does not cover the question and generates nothing.

---

## 4. AI architecture: LLM vs System 1 vs application logic

This is the core of the submission. The guiding constraint, from the brief: do
not depend on a single LLM prompt.

### Who does what

| Stage | Engine | Responsibility |
|---|---|---|
| 1. Tenant resolution | **application** | token → organization; scope every subsequent read |
| 2. Understanding / decomposition | **LLM** | read language, extract facts, emit independent structured tasks and query variants |
| 3. Retrieval | **retrieval models** | BM25 + dense + fusion + coverage |
| 4. Decisions | **System 1 models** | evaluate each task deterministically, in parallel |
| 5. Combination | **application** | fixed precedence over decision outcomes |
| 6. Groundedness gate | **application** | decide whether to speak at all |
| 7. Answer generation | **LLM** | turn the structured result into prose |

The LLM reads language at [2] and writes language at [7]. It **never** decides
eligibility, never scores, never classifies an outcome, and never chooses
whether the answer is grounded. Those are code paths with unit tests.

### Stage 2 — decomposition

The understanding pass returns a JSON object validated by `zod`:

```jsonc
{
  "questionType": "multi_condition",
  "intent": "check merit scholarship eligibility",
  "facts": { "gpa": 3.8, "year": 2, "has_sports_scholarship": true },
  "queries": ["merit scholarship eligibility", "GPA requirement scholarship"],
  "tasks": [
    { "id": "eligible",   "type": "boolean",        "category": "merit_scholarship" },
    { "id": "support",    "type": "score",          "category": "merit_scholarship" },
    { "id": "route",      "type": "classification", "subject": "question type" }
  ]
}
```

Decomposition is explicitly instructed to emit **independent** tasks — that is
what makes stage 4 safely parallel.

One subtlety worth calling out, because it is the kind of thing that quietly
corrupts a verdict. In:

> "I have a 3.8 GPA and a sports scholarship — am I eligible for the merit
> scholarship?"

"sports scholarship" is a **stated fact**, not the subject of the question.
Matching rule categories against the whole utterance would also evaluate
sports-scholarship eligibility and drag an unrelated `unknown` into the combined
verdict. So the question is split into **ask clauses** first, and only the
clauses that are actually asking something are routed to categories.

### Stage 4 — the four System 1 decision models

All four are pure functions. No LLM, no network, no I/O. Each returns its
inputs, its reasoning components, and its provenance, so the trace viewer can
show exactly why it landed where it did.

**1. Boolean** — [`boolean-model.ts`](src/lib/decisions/boolean-model.ts) +
[`rule-engine.ts`](src/lib/decisions/rule-engine.ts)

Evaluates a rule's conditions over the extracted facts and returns **tri-state**
`true` / `false` / `unknown`.

> A condition whose fact the visitor never supplied is `unknown`, not `false`.
> "You are not eligible" and "I cannot tell yet because you have not told me
> your GPA" are different answers, and conflating them is how an assistant ends
> up confidently wrong.

Combinators: `all` (any false → false; else any unknown → unknown), `any`, and
`atLeast(n)` (false only when the threshold is unreachable even counting the
unknowns as true). Operators cover numeric comparison, set membership, boolean
equality and string matching.

**2. Choice** — [`choice-model.ts`](src/lib/decisions/choice-model.ts)

Picks one option from a candidate set by IDF-weighted overlap against option
centroids built from the retrieved evidence. **Abstains** when the top-two margin
is under `0.06` rather than guessing between near-ties.

**3. Score** — [`score-model.ts`](src/lib/decisions/score-model.ts)

Weighted linear model over satisfied conditions, 0–100, banded
strong/moderate/weak. Critically, a **blocking failure caps the score**: a
dispositive exclusion cannot be out-voted by a pile of satisfied minor criteria.

**4. Classification** —
[`classification-model.ts`](src/lib/decisions/classification-model.ts)

Linear model over surface features of the question (world-knowledge cues,
policy vocabulary, procedural framing, comparison markers, meta-questions) with
a softmax at temperature 1.6, classifying into `direct_information`, `policy`,
`procedural`, `multi_condition`, `comparison`, `out_of_scope`. This is what
routes the question and what recognises "who won the football match last night?"
as out of scope regardless of what retrieval returns.

Feature weights are tuned so that **specific intent features suppress the
generic one** — `comparison_marker` carries `+4.2` for `comparison` and `−2.4`
for `direct_information` — which is what a trained linear model would learn from
data. Three rounds of tuning against the question set are recorded in that
file's comments.

**Parallelism**: every task in stage 4 runs through `Promise.all`. A failure in
one model degrades to a `FailedDecision` for that task and the others continue —
one bad decision never takes down the answer.

### Stage 5 — combination (pure application logic)

[`combiner.ts`](src/lib/decisions/combiner.ts). Fixed precedence, no model
involved:

| Condition | Verdict |
|---|---|
| any boolean is `false` | `not_met` |
| any boolean is `unknown` | `indeterminate` |
| all booleans `true` | `met` |
| no booleans at all | `informational` |

Scores, choices and classifications **enrich** the result — confidence, bands,
routing — but **never override a boolean**. Two mechanisms keep that true:

- the combiner reads the booleans and nothing else when setting the verdict, so
  a `not_met` with a high support score would still be `not_met`; and
- the Score model caps its own output when a required condition has failed, so
  it does not report a reassuring number next to a refusal. On the worked
  example below it returns **24/100, "capped because a required condition is
  not met"**, with the component breakdown shown in the trace.

The combiner also collects which conditions were satisfied, which failed, and
which facts are still missing, so the generator can ask for exactly what it
needs.

### Stage 6 — groundedness gate

Application logic, not a model judgement: if coverage < `0.48`, or there is no
knowledge base at all, the pipeline short-circuits to a `no_knowledge` outcome
and says so. Generation is never reached, so there is nothing to hallucinate
from. A narrow extra branch escalates to `needs_human` when a visitor supplied
facts but more than three required facts are still missing and nothing is
satisfied — deliberately *not* when the question was asked in the abstract,
where the right answer is to state the criteria and ask for specifics.

### Stage 7 — answer generation

The LLM receives the retrieved evidence, the combined verdict, the satisfied and
failed conditions, and the missing facts, and is instructed to write only what
those support and to cite evidence indices. It is a **writer with a brief**, not
a decision-maker. Structured output is validated with `zod`; malformed JSON
retries, then falls back to a composed answer rather than erroring out.

### Worked example

> "I'm shipping an 8 kg box of lithium batteries worth $120 domestically. Can I
> use Express and does it ship free?"

| Stage | Result |
|---|---|
| 2 | facts `{weight_kg: 8, value_usd: 120, hazardous: true, domestic: true}`; two ask clauses → two independent boolean tasks |
| 3 | retrieves `Shipping_Policy.pdf` (the hazardous-exclusion clause is on page 3); coverage **0.73** |
| 4 | **5 decisions in parallel**: Express eligibility → `false` (hazardous exclusion); free-shipping eligibility → `false` (hazardous excluded despite the order value clearing the threshold); support score capped by the blocking failure; classification → `multi_condition`; choice → service tier. Each decision card in the trace shows its satisfied, failed and missing conditions with the page each came from |
| 5 | any false → **`not_met`**, confidence 83% (scores and choices enrich; they do not override) |
| 6 | 0.73 > 0.48 → proceed |
| 7 | prose explaining *both* refusals separately, citing `Shipping_Policy.pdf — Page 3` |

Two independent decisions, two different grounds, one coherent answer. The
dashboard trace viewer shows all five decision cards for this question.

---

## 5. Security and multi-tenant isolation

### Tenant isolation

Isolation is enforced in **exactly one place**: the repository layer. From the
header of [`src/lib/db/repositories.ts`](src/lib/db/repositories.ts):

> Every function that touches tenant-owned data takes `orgId` as its **first**
> parameter and includes `org_id = ?` in the WHERE clause — including the
> by-primary-key lookups, where it is redundant for correctness but guarantees
> that a leaked or guessed id from one tenant can never resolve inside another.
> There is deliberately no "get document by id" that omits the organization.

```ts
export function findDocument(orgId: string, documentId: string) {
  return getDb()
    .prepare(`SELECT * FROM documents WHERE org_id = ? AND id = ?`)
    .get(orgId, documentId);
}
```

Reinforced at three more levels:

- **Schema** — every tenant table carries `org_id NOT NULL` with
  `FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE CASCADE`, and
  `PRAGMA foreign_keys = ON` is set on every connection.
- **Retrieval** — indexes are keyed by organization. A search executes against
  one tenant's index; another tenant's chunks are not candidates, so they cannot
  be ranked, let alone cited.
- **Pipeline** — `runAskPipeline` resolves the organization first and threads
  `org.id` through every read.

Cross-tenant probes are in both the test suite and the evaluation set: asking
Harborline's assistant a Northfield scholarship question returns `no_knowledge`
with **zero** references (coverage 0.31, below the gate) — the evidence simply
is not reachable. See `tests/isolation.test.ts` and questions `nf-14` / `hl-10`.

### Assistant token handling

The assistant token is a **public, rotatable identifier**, and the design treats
it as such rather than pretending it is a secret in HTML:

- format `asst_` + 24 random bytes, base64url — ~192 bits of entropy;
- **carries no organization data** — not the id, not the slug, not the name
  (asserted in `tests/auth.test.ts`), so it exposes no credentials and no
  document contents;
- validated **server-side on every request**; the prefix is required, so an
  organization id or email can never be used as a token;
- **regenerable** from the dashboard, which invalidates every existing embed
  immediately;
- **cannot authenticate to anything.** It is only ever read from a request body
  by `POST /api/ask`. The dashboard guard reads a signed cookie and a `sessions`
  row; those code paths do not intersect. A token cannot mint a session.
- optional **per-tenant origin allowlist** restricts which hosts may embed.

### Authentication

Simple but functional, as the brief allows:

- **scrypt** password hashing (`node:crypto`, N=16384) with a per-user random
  salt; stored as `scrypt$N$r$p$salt$hash`.
- Unknown email still runs a **constant-time dummy verification**, so response
  timing does not reveal whether an account exists.
- Session cookie is `<random>.<HMAC-SHA256>`. A forged or tampered cookie is
  rejected by the MAC — using `timingSafeEqual` — before any database read.
- Only the **SHA-256 of the random part** is stored server-side, so a database
  dump cannot be replayed as a live session.
- Cookie is `httpOnly`, `sameSite=lax`, and `secure` in production. TTL 7 days,
  enforced in SQL, with expired rows pruned on login.
- `requireOrg()` guards every admin API route and every dashboard page.

### Document access control

Uploaded PDFs are written under `DATA_DIR/uploads`, which is **outside**
`public/` — there is no static URL that serves a tenant's PDF. Document content
reaches a visitor only as a retrieved snippet from their own organization's
assistant, through the pipeline, after the coverage gate.

### Other controls

- **Rate limiting** — fixed-window, per organization, on `POST /api/ask`
  (30/min by default), returning `429 RATE_LIMITED`.
- **CSP `frame-ancestors`** — permissive only for `/a/:token`, the page designed
  to be embedded. The dashboard is never framable.
- **CORS** — `POST`/`OPTIONS` only, and only on the public ask endpoint.
- **Trace disclosure** — the decision trace is returned only when
  `includeTrace` is set **and** the caller holds a session for that same
  organization. Visitors get the answer and references, never the internals.
- **Error envelopes** — a 5xx logs the detail server-side and returns a generic
  message; no stack trace ever reaches a visitor.
- **No secrets in the repository** — `.env*` is gitignored, `.env.example`
  ships with `ANTHROPIC_API_KEY=` and `SESSION_SECRET=` **empty**, and `/data/`
  (database + uploads) is gitignored.

---

## 6. API reference

All responses are JSON. Errors use one envelope:

```json
{ "error": { "code": "PDF_TOO_MANY_PAGES", "message": "…", "details": [] } }
```

### Public — assistant token in the body, no session

| Method | Path | Body | Notes |
|---|---|---|---|
| `POST` | `/api/ask` | `{ token, question, history?, includeTrace? }` | The main endpoint. Validates the token, resolves the organization, retrieves only that organization's knowledge, runs the pipeline, logs usage. Rate-limited. `includeTrace` is honoured only for the owning signed-in organization. |
| `OPTIONS` | `/api/ask` | — | CORS preflight for cross-origin embeds |
| `GET` | `/api/health` | — | Liveness plus active provider and effective limits |

Response shape:

```jsonc
{
  "answer": "You are not eligible for the merit scholarship because …",
  "outcome": "answered",            // answered | no_knowledge | needs_human
  "confidence": 0.83,
  "references": [
    {
      "filename": "Shipping_Policy.pdf",
      "page": "4",
      "heading": "Express Service",
      "snippet": "…",
      "label": "Shipping_Policy.pdf — Page 4"   // ready to render
    }
  ],
  "followUp": "What is your shipment's declared value?",   // "" when none
  "trace": { "stages": [ … ] }       // owner preview only; see below
}
```

A visitor gets exactly the fields above minus `trace`: the answer, the source
references, and a follow-up prompt when the pipeline needs a missing fact. The verdict, the individual decisions and
the per-stage internals live in `trace`, which is withheld unless the caller
holds a dashboard session for that same organization.

### Authentication

| Method | Path | Body |
|---|---|---|
| `POST` | `/api/auth/register` | `{ name, email, password }` — creates the organization, issues its assistant token, and starts a session |
| `POST` | `/api/auth/login` | `{ email, password }` |
| `POST` | `/api/auth/logout` | — |

### Admin — session cookie required (`requireOrg()`)

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/documents` | This organization's knowledge base, with limit usage |
| `POST` | `/api/documents` | Upload a PDF (`multipart/form-data`, field `file`) |
| `DELETE` | `/api/documents/:id` | Delete a document; cascades to chunks and rules |
| `GET` | `/api/rules` | System 1 decision rules, with page and source quote |
| `POST` | `/api/rules` | Add a rule by hand |
| `PATCH` | `/api/rules/:id` | Enable / disable a rule |
| `DELETE` | `/api/rules/:id` | Delete a rule |
| `GET` | `/api/usage` | Asked / answered / unable-to-answer counters |
| `POST` | `/api/assistant/regenerate` | Rotate the assistant token, invalidating old embeds |
| `PATCH` | `/api/assistant/settings` | Embed origin allowlist and greeting |

Every one of these returns `401 UNAUTHENTICATED` without a valid session. **An
assistant token is not accepted by any of them.**

### Embedding

The dashboard provides both forms. The iframe snippet:

```html
<!-- localhost:3000 assistant -->
<iframe
  src="http://localhost:3000/a/asst_YOUR_TOKEN"
  title="Knowledge assistant"
  style="width:100%;max-width:440px;height:620px;border:1px solid #e3e7ee;border-radius:12px"
  loading="lazy"
></iframe>
```

The dashboard also offers a JavaScript snippet that drops a floating "Ask a
question" launcher in the corner, for sites that want a bubble rather than an
inline frame. Both are copy-to-clipboard, and both are regenerated with the
token when it is rotated.

[`public/embed-demo.html`](public/embed-demo.html) is a plain static page — no
framework, no build step — embedding **both** seeded organizations side by side.
It reads its tokens from `public/embed-demo-tokens.json`, written by the seed
script.

---

## 7. Error handling

Every failure mode the brief lists has a stable code and a message written for
the person reading it. From
[`src/lib/util/errors.ts`](src/lib/util/errors.ts):

| Failure | Code | Status | What the user sees |
|---|---|---|---|
| Not a PDF / corrupt | `INVALID_PDF` | 400 | which file, and that it is not a readable PDF |
| Over 10 MB | `PDF_TOO_LARGE` | 400 | the file's size and the limit |
| Over 20 pages | `PDF_TOO_MANY_PAGES` | 400 | the page count and the limit |
| 11th document | `DOCUMENT_LIMIT_REACHED` | 409 | current count, limit, and to delete one first |
| Same file twice | `DUPLICATE_DOCUMENT` | 409 | which existing document it matches |
| Extraction failed | `PROCESSING_FAILED` | 400 | that the PDF has no extractable text (likely scanned) |
| Unknown / rotated token | `INVALID_TOKEN` | 401 | that the link may have been regenerated |
| Empty question | `EMPTY_QUESTION` | 400 | asks for a question |
| Over-long question | `QUESTION_TOO_LONG` | 400 | the limit |
| Nothing relevant retrieved | `no_knowledge` outcome | 200 | that the knowledge base does not cover it — **not** a guess. This is a successful response, not an error: the assistant has something true to say |
| Model unavailable / times out | `LLM_UNAVAILABLE` | 503 | after retries, falls back to the offline provider; only a total failure surfaces |
| Decision model throws | `DECISION_MODEL_FAILED` | — | that task degrades to a `FailedDecision`; the rest of the answer survives |
| Too many questions | `RATE_LIMITED` | 429 | to wait a moment |
| Unexpected | `INTERNAL_ERROR` | 500 | generic message; detail logged server-side only |

Degradation is layered on purpose: a model failure falls back to the offline
provider; a generation failure falls back to a composed answer; a single
decision failure never fails the request.

---

## 8. Test data and evaluation

### Organizations and documents

Checked in as text in [`sample-data/documents.ts`](sample-data/documents.ts) and
rendered to real PDFs by `npm run seed:pdfs` — so the repository stays
diff-friendly and the PDFs are reproducible.

**Northfield University**

| Document | Pages | Covers |
|---|---|---|
| `Scholarship_Rules.pdf` | 7 | merit and need-based awards, GPA thresholds, exclusivity, renewal, appeals |
| `Academic_Policies.pdf` | 6 | credit loads, withdrawal, grade appeals, academic standing |
| `Student_Services_Guide.pdf` | 5 | housing, health services, advising, IT support |

**Harborline Logistics**

| Document | Pages | Covers |
|---|---|---|
| `Shipping_Policy.pdf` | 5 | service tiers, weight bands, hazardous exclusions, free-shipping threshold |
| `Returns_And_Claims.pdf` | 6 | return windows, damage claims, visible vs concealed, refunds |
| `Employee_Travel_Policy.pdf` | 6 | booking, hotel caps, per diem, approvals |

Two organizations with deliberately **disjoint** subject matter, so a
cross-tenant leak would be unmistakable.

### Decision rules

[`sample-data/rules.ts`](sample-data/rules.ts) — 19 Northfield and 16 Harborline
curated rules, each with its document, category, conditions, source page and
source quote. They are checked in for two reasons: `npm run setup` works with no
API key, and tests assert against a fixed rule set. To exercise the real LLM
extraction path instead:

```bash
npm run seed -- --extract
```

### Question set

[`sample-data/test-questions.json`](sample-data/test-questions.json) — 24
questions (14 Northfield, 10 Harborline), each with an `expect` block. Coverage
of the mandated categories:

| Category | Count | Example |
|---|---|---|
| Direct information | 4 | "What is the weight limit for Express delivery?" |
| Policy | 4 | "What is the attendance requirement to sit a final exam?" |
| Procedural | 3 | "How do I raise a damage claim for a shipment?" |
| **Multi-condition decision** | **5** | "I am a second-year student with a 3.8 GPA and I already have a sports scholarship. Am I eligible for the merit scholarship?" |
| Comparison | 2 | "What is the difference between a visible damage claim and a concealed damage claim?" |
| **Not in the knowledge base** | 3 | "What is Harborline's employee pension contribution rate?" |
| **Cross-tenant isolation** | 2 | Northfield's headline question asked of Harborline's assistant |

Four of the five multi-condition questions are additionally flagged
`multipleStructuredDecisions` — they require **several** System 1 decisions to be
made and then combined, not one lookup. The counts above are asserted in the
file's own `coverageSummary` block.

Headline cases:

- **`nf-07`** — the headline case. GPA and year both pass; the
  mutual-exclusivity condition fails and is dispositive. Classification, Choice,
  Boolean and Score all run. Cites `Scholarship_Rules.pdf — Page 2`.
- **`nf-10`** — "Am I eligible for the merit scholarship?" with no facts at all
  → `indeterminate`, **not** "no". The answer states the criteria and asks for
  the specifics. This is the tri-state logic earning its keep.
- **`hl-05`** — two independent decisions with **different** outcomes: the 30-day
  return window is satisfied, the 7-day visible-damage claim window is not, and
  the answer has to separate them rather than average them.
- **`hl-06`** — one hazardous-materials classification blocks both Express
  **and** free shipping, through two separate rules, even though weight and
  order value both pass.
- **`nf-13`** — "Who won the football match last night?" must be routed to
  `out_of_scope` by the classification model, whatever retrieval returns.
- **`nf-14` / `hl-10`** — cross-tenant probes. Each is well-formed and cleanly
  answerable *from the other tenant's documents*; both must return
  `no_knowledge` with zero references, and the harness asserts the other
  tenant's specific figures never appear in the text.

### Evaluation harness

```bash
npm run eval
```

Runs all 24 questions through the real pipeline and checks each one's
expectations — outcome, verdict, decision count, minimum references, expected
source document, and coverage thresholds. Current result:

```
24/24 questions met every documented expectation (100%)
```

Every question, its expectations and its current actual result are tabulated in
[`docs/TEST_DATA.md`](docs/TEST_DATA.md).

With no API key, expectations about answer *wording* are checked against the
retrieved evidence rather than generated prose; set `ANTHROPIC_API_KEY` to
evaluate the real generation step as well. The decision expectations are
identical either way, because the decision layer does not involve a model.

---

## 9. Tests

```bash
npm test          # 185 tests
npm run typecheck # tsc --noEmit, strict
```

| Suite | Tests | Covers |
|---|---|---|
| `tests/isolation.test.ts` | 18 | **the isolation contract, explicitly** — repository cross-tenant reads, retrieval scoping, token→org resolution, pipeline leakage, cascade deletes |
| `tests/decisions.test.ts` | 59 | all four System 1 models, tri-state logic, combinator precedence, blocking-failure caps, choice abstention, classifier routing |
| `tests/retrieval.test.ts` | 28 | tokenisation, BM25, embeddings, fusion, neighbour expansion, coverage calibration in-domain vs out-of-domain |
| `tests/auth.test.ts` | 26 | scrypt hashing, session signing / expiry / tamper rejection, token opacity, rate limiting |
| `tests/ingest.test.ts` | 24 | every validation limit, extraction, section-aware chunking, page fidelity, duplicate detection |
| `tests/pipeline.test.ts` | 17 | end-to-end asks, parallel independent decisions, groundedness gate, degradation paths |
| `tests/understanding.test.ts` | 13 | decomposition and routing under paraphrase — distinctive-word category matching, ask-clause splitting, fact extraction including the negatives |

Tests run against a throwaway database in a temp directory
(`tests/global-setup.ts`), with one database **per worker**
(`tests/setup-worker.ts`) so parallel suites stay hermetic, and with
`LLM_PROVIDER=mock` so no test ever reaches the network.

---

## 10. Configuration reference

Every tunable lives in [`src/lib/config.ts`](src/lib/config.ts) and is
overridable by environment variable. Defaults:

| Variable | Default | Meaning |
|---|---|---|
| `MAX_DOCUMENTS_PER_ORG` | `10` | mandated document limit |
| `MAX_PAGES_PER_PDF` | `20` | mandated page limit |
| `MAX_PDF_MB` | `10` | mandated size limit |
| `MAX_QUESTION_CHARS` | `1000` | question length cap |
| `CHUNK_TARGET_CHARS` | `900` | target chunk size |
| `CHUNK_OVERLAP_CHARS` | `150` | overlap, never crossing a section or page |
| `RETRIEVAL_TOP_K` | `6` | chunks handed to the generator |
| `RETRIEVAL_CHANNEL_DEPTH` | `24` | candidates per channel before fusion |
| `RETRIEVAL_RRF_K` | `60` | RRF constant |
| `RETRIEVAL_BM25_K1` / `_B` | `1.4` / `0.72` | BM25 saturation / length normalisation |
| `RETRIEVAL_MIN_EVIDENCE` | `0.48` | **the groundedness gate** |
| `EMBEDDING_DIM` | `384` | dense channel dimensionality |
| `CHOICE_MIN_MARGIN` | `0.06` | Choice model abstention threshold |
| `ASK_RATE_MAX` / `_WINDOW_SEC` | `30` / `60` | rate limit on `/api/ask` |
| `SESSION_TTL_HOURS` | `168` | session lifetime |
| `LLM_PROVIDER` | `auto` | `auto` \| `anthropic` \| `mock` |
| `LLM_UNDERSTANDING_MODEL` | `claude-haiku-4-5` | structured output, small and fast |
| `LLM_GENERATION_MODEL` | `claude-sonnet-4-5` | prose |

### Useful commands

| Command | Does |
|---|---|
| `npm run dev` | dev server on :3000 |
| `npm run build` / `npm start` | production build and serve |
| `npm run setup` | generate sample PDFs, then seed both organizations |
| `npm run seed -- --extract` | reseed using **real LLM** rule extraction |
| `npm run db:reset` | drop and recreate the database |
| `npm test` | full test suite |
| `npm run eval` | 24-question evaluation harness |
| `npm run typecheck` | strict TypeScript check |

---

## 11. Known limitations and production improvements

Stated plainly, because knowing where the edges are is part of the work.

### Retrieval

1. **The dense channel is not a trained embedding.** It is a deterministic
   lexical projection (§3). It gives morphology and typo tolerance; it does not
   give true paraphrase matching. *Upgrade:* `embeddings.ts` exposes a single
   `embed(texts): Float32Array[]` interface — point it at Voyage, OpenAI or a
   local `bge`/`e5` model and nothing else changes. Chunks already store
   `embedding_dim`, so a re-embed is a migration, not a rewrite.
2. **Vector search is a linear scan** of one tenant's chunks in process. Fine at
   10 documents × 20 pages; wrong at 10,000 tenants. *Upgrade:* pgvector or a
   dedicated vector store, with the tenant id as a partition key so isolation
   survives the move.
3. **Indexes are rebuilt in memory per process.** No shared cache across server
   instances. *Upgrade:* move the index into the database (SQLite FTS5 / Postgres
   `tsvector` + pgvector) so any instance can serve any tenant.
4. **No reranker.** A cross-encoder over the fused top-24 would measurably
   improve precision at k=6.

### Documents

5. **No OCR.** A scanned PDF is rejected with a clear error rather than silently
   indexed as empty. *Upgrade:* Tesseract or a document-AI service at ingest.
6. **No tables or figures.** Table structure is flattened into text, so a
   tabular rate card retrieves as prose. *Upgrade:* table-aware extraction with
   per-cell provenance.
7. **Ingest is synchronous** inside the upload request. A 20-page PDF is fast
   enough; a 2,000-page corpus is not. *Upgrade:* a job queue with per-document
   status, which the schema's `status` column already anticipates.

### Decisions

8. **Rules are LLM-extracted, then trusted.** Extraction cites a page and a
   quote and is reviewable on the rules screen, but nothing *forces* a human to
   review before the rule goes live. *Upgrade:* a staged review queue — extracted
   rules land as `proposed` until an admin approves them.
9. **The classifier's weights are hand-tuned**, not learned. They were set by
   iterating against the 24-question set, which risks overfitting to it.
   *Upgrade:* label a few hundred real questions and fit the same linear model
   properly — the feature extraction stays, only the weights change.
10. **The coverage gate is one global threshold.** A tenant with dense legal
    prose and a tenant with sparse FAQs ideally want different thresholds.
    *Upgrade:* calibrate per tenant from their own answered/unanswered history.
11. **Facts are extracted only from the current question** plus short history.
    A visitor who supplied their GPA four turns ago is asked again.
    *Upgrade:* a session-scoped fact store with explicit expiry.

### Platform

12. **SQLite single-writer.** Correct and transactional, but one node.
    *Upgrade:* Postgres with row-level security as a second isolation layer
    behind the repository boundary.
13. **Rate limiting is per process** (a database table, but a fixed window).
    *Upgrade:* Redis token bucket, plus per-IP as well as per-tenant limits.
14. **Authentication is deliberately simple** — email, password, HMAC session
    cookie, as the brief allows. No SSO, no MFA, no password reset, no email
    verification, no roles. *Upgrade:* a real identity provider and an
    organization/member/role model; the schema change is additive.
15. **Uploads are on the local filesystem.** *Upgrade:* object storage with
    per-tenant prefixes and server-side encryption.
16. **No PII detection** on uploaded documents. A tenant can upload anything.
    *Upgrade:* a scan at ingest, with redaction or refusal.
17. **Observability is console logging** plus the usage counters and the trace
    viewer. *Upgrade:* structured logs, traces, and a per-tenant quality
    dashboard tracking the unable-to-answer rate over time.

### Scope choices

18. **The trace viewer is dashboard-only, by design** — the decision internals
    are an operator tool, not something a visitor should see.
19. **English only.** Tokenisation, stemming and the classifier features are all
    English-specific.
20. **No conversational memory across sessions.** History is per page load.
