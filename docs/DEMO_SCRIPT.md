# Demo video script (8–15 minutes)

A shot-by-shot script for the mandatory recording. Timings are a guide; the four
sections the brief requires are marked **[REQUIRED]**.

**Before you start**

```bash
npm run db:reset
npm run setup
npm run dev
```

Open these tabs in advance so no dead air is spent loading:

1. `http://localhost:3000/dashboard/knowledge` — logged in as Northfield
2. `http://localhost:3000/dashboard/assistant` — Northfield, trace preview
3. `http://localhost:3000/embed-demo.html` — both assistants side by side
4. Your editor, with `src/lib/pipeline/ask.ts` open
5. A terminal

Keep the two seeded logins to hand:

| Organization | Email | Password |
|---|---|---|
| Northfield University | `northfield@example.edu` | `demo-password-1` |
| Harborline Logistics | `ops@harborline.example.com` | `demo-password-2` |

One rule for the whole recording: **explain architecture and data flow, not
private chain-of-thought.** Narrate what each component does and why, and show
the structured trace the product itself exposes. Do not read out, or ask the
model to reveal, internal reasoning text.

---

## 0 · Opening (0:00 – 0:45)

> "This is a multi-tenant AI knowledge and decision assistant. An organization
> signs up, uploads its policy PDFs, and gets a shareable assistant URL plus an
> embed snippet. Visitors ask questions with no account and get answers grounded
> in that organization's documents, with page-level references.
>
> The thing I want to show you is not that it answers questions — it's *how* the
> answer is produced. The language model reads the question and writes the final
> prose. Everything in between is deterministic code: four System 1 decision
> models and the application logic that combines them."

---

## 1 · Product walkthrough **[REQUIRED]** (0:45 – 4:00)

**Registration** — `/register`. Create a throwaway organization live, so it is
clear the flow is real and not seeded. Point out: organization name, email,
password; you land in the dashboard.

**Knowledge base** — `/dashboard/knowledge` (switch to the seeded Northfield
account, which already has three documents).

- Show the three documents with page counts and chunk counts.
- Show the limit counter: *"3 of 10 documents."*
- **Upload a 4th PDF** and let it process. Show the status going to `ready`.
- **Now trigger the limits deliberately** — this is worth the screen time:
  - upload a `.txt` renamed to `.pdf` → `"not a readable PDF"`;
  - upload a PDF over 20 pages → the page count and the limit, by name;
  - upload the same file twice → duplicate detected by content hash.
- Delete the document you uploaded, and say that deleting cascades to its chunks
  and its extracted rules, so no orphaned evidence can be retrieved.

**Decision rules** — `/dashboard/rules`.

> "These are the structured decision rules extracted from the documents at
> ingest time. Nineteen for Northfield. Each one records the document, the page,
> and the exact quote it came from — so a decision can cite the clause it
> applied, not just the document."

Expand one rule and show its conditions as data: operator, field, value.

**Assistant** — `/dashboard/assistant`.

- The assistant URL, with the `asst_…` token.
- The iframe snippet and the JS snippet, both copyable.
- **Regenerate the token**, then point out that every previously issued embed is
  now invalid — rotation is instant and self-service.
- Mention the optional embed origin allowlist.

**Visitor view** — open `/a/<token>` in a fresh window.

> "No login. This is what a visitor sees."

Ask: **"How do I appeal a scholarship decision?"** Show the answer and the
`Scholarship_Rules.pdf — Page N` references underneath.

Then ask something deliberately absent: **"What is the campus parking permit fee
for staff vehicles?"**

> "It says the knowledge base doesn't cover that, instead of inventing a number.
> That's a gate in application logic, not a politeness instruction in a prompt —
> I'll show you the mechanism in a moment."

**Embedded** — `/embed-demo.html`.

> "A plain static HTML page. No framework, no build step — just the two iframe
> snippets copied out of each dashboard. Two organizations, same backend, on one
> page."

**Usage** — `/dashboard/usage`. Questions asked, answered, unable to answer.

---

## 2 · Architecture **[REQUIRED]** (4:00 – 7:00)

Switch to the editor, with the README's architecture diagram or
`src/lib/pipeline/ask.ts` on screen.

**Stack, in one breath:** Next.js App Router with TypeScript, SQLite via
`better-sqlite3`, `pdfjs-dist` for extraction, Anthropic Claude for the two
language stages — and a deterministic offline provider so the whole thing runs
with no API key.

**Ingest path.** Walk `src/lib/ingest/`:

> "Validate — magic bytes and size *before* parsing, so a huge upload never
> reaches the PDF engine; page count immediately after open. Extract text per
> page. Then chunking, and this is the part I'd defend hardest:"

Open `src/lib/ingest/chunker.ts`.

> "A heading is a hard boundary. A new section always starts a new chunk.
> Merging 'Returns' with 'Non-returnable items' would let a retrieval hit on one
> cite the page of the other — and the page citation is the product promise.
> Overlap exists to keep a rule that straddles a paragraph break intact, and it
> never crosses a page or a section. Before this rewrite the median chunk was a
> thousand characters spanning three pages. Now it's about five hundred, on one
> page."

**Retrieval.** Open `src/lib/retrieval/retriever.ts`.

> "Two channels. BM25 for exact policy vocabulary — 'concealed damage', 'merit
> scholarship' — field-weighted so headings count for more. And a dense channel
> for morphology and typos. I'll be straight about that one: it's a
> deterministic lexical projection, not a trained neural embedding. It buys
> robustness, not paraphrase. The interface is a single `embed()` function, so
> swapping in a real embedding model is a one-file change — that's in the
> README's limitations section.
>
> The two channels are fused with reciprocal rank fusion, then neighbour
> expansion pulls in adjacent chunks so a rule split across a boundary arrives
> whole."

**The groundedness signal** — scroll to `computeCoverage`.

> "This is how it knows when *not* to answer. Four absolute signals, dominated
> by IDF-weighted evidence term coverage — did the retrieved text actually
> contain the question's distinctive words? A missing rare word gets maximum
> weight, because it's the strongest possible evidence of a miss.
>
> An earlier version derived this from the fusion score, and that can't work:
> ranking always puts *something* first, so a rank-derived score saturates for
> every query, including 'who won the football match last night?'
>
> Measured against the bundled question set: in-domain questions score 0.53 to
> 0.95, out-of-domain and cross-tenant ones 0.21 to 0.44. The gate sits at 0.48,
> inside that gap."

---

## 3 · AI decision flow **[REQUIRED]** (7:00 – 11:00)

> "This is the core of the design. The brief asks for meaningful separation
> between the language model, the structured decision models, and the
> application logic. Here it is."

Show the seven-stage comment block at the top of `src/lib/pipeline/ask.ts`, then
name the four System 1 models from `src/lib/decisions/`:

| Model | What it decides | Key property |
|---|---|---|
| Boolean | does a rule's conditions hold | **tri-state** — `true` / `false` / `unknown` |
| Choice | which option applies | **abstains** on a narrow margin |
| Score | how strongly supported, 0–100 | a **blocking failure caps** the score |
| Classification | what kind of question this is | linear features + softmax |

Dwell on tri-state:

> "A condition whose fact the visitor never supplied is `unknown`, not `false`.
> 'You are not eligible' and 'I can't tell yet because you haven't told me your
> GPA' are completely different answers, and conflating them is exactly how an
> assistant ends up confidently wrong."

### The live trace — this is the centrepiece

Go to `/dashboard/assistant` and use the preview with trace enabled. Ask:

> **"I am a second-year student with a 3.8 GPA and I already have a sports
> scholarship. Am I eligible for the merit scholarship?"**

Walk the trace on screen, naming the engine beside each stage:

1. **Tenant resolution** — application logic. Token resolved, every later read
   scoped to this organization.

   *(Reference numbers for this question, so you know what to expect on screen:
   verdict `not_met` at 70% combination confidence, 4 decisions, 3 references,
   answer confidence 77%, coverage 0.75, support score 24/100 capped.)*
2. **Understanding** — LLM. Point at the extracted facts: GPA 3.8, year 2,
   sports scholarship true. And at the tasks it emitted.
   > "Note what the model did *not* do. It didn't decide anything. It read
   > language and produced structure."
   Mention the ask-clause split:
   > "'Sports scholarship' here is a stated *fact*, not what's being asked. If
   > you matched rule categories against the whole sentence you'd also evaluate
   > sports-scholarship eligibility and drag an unrelated 'unknown' into the
   > verdict. So the question is split into ask clauses first, and only the
   > clauses actually asking something get routed."
3. **Retrieval** — show the coverage number and the chunks with their pages.
4. **Decisions** — the multiple decision cards. For each: satisfied conditions,
   failed conditions, missing facts, and the page and quote it came from.
   > "These ran concurrently. The decomposition step is instructed to emit
   > independent tasks precisely so this is safe."
5. **Combination** — application logic.
   > "Fixed precedence: any boolean false means `not_met`; any unknown means
   > `indeterminate`; all true means `met`. Look at the Score card beside it:
   > 24 out of 100, 'capped because a required condition is not met'. GPA and
   > year both pass, so the raw weighted score would have been high — and the
   > model refuses to report a reassuring number next to a refusal. Even if it
   > did, the combiner reads the booleans and nothing else when it sets the
   > verdict." "
6. **Grounding gate** — coverage above threshold, so proceed.
7. **Generation** — LLM, writing from the verdict, the satisfied and failed
   conditions, and the evidence.
   > "A writer with a brief, not a decision-maker."

**Now the multi-decision case [REQUIRED: at least one question needing several
decisions].** Log in as Harborline and ask:

> **"I'm shipping an 8 kg box of lithium batteries worth $120 domestically. Can I
> use Express and does it ship free?"**

> "Five decisions, confidence 83%, two of them independent booleans with
> separate grounds.
> Weight passes. Order value passes the free-shipping threshold. But the
> hazardous classification fails Express *and* fails free shipping, through two
> different rules — and the answer explains both refusals separately instead of
> averaging them into one vague 'it depends'."

Then show the honest-uncertainty case. Ask Northfield:

> **"Am I eligible for the merit scholarship?"**

> "No facts at all. Verdict `indeterminate` — not 'no'. It states the criteria
> and asks for exactly the facts it's missing."

---

## 4 · Multi-tenant isolation **[REQUIRED]** (11:00 – 13:30)

> "Isolation is the one thing in the brief that can't be partly done. It's
> enforced in exactly one place."

Open `src/lib/db/repositories.ts` and read the header invariant:

> "Every function that touches tenant-owned data takes `orgId` as its *first*
> parameter and includes `org_id = ?` in the WHERE clause — including the
> by-primary-key lookups, where it's redundant for correctness but means a
> leaked or guessed id from one tenant can never resolve inside another. There's
> deliberately no 'get document by id' that omits the organization."

Show `findDocument`. Then name the reinforcing layers: schema-level `org_id` with
cascade deletes and foreign keys on; retrieval indexes keyed per organization, so
another tenant's chunks aren't even candidates; and the pipeline resolving the
organization first and threading its id through every read.

### Show it, with two organizations

Split-screen `/embed-demo.html`, or two windows side by side.

**Probe 1 — ask Harborline's assistant Northfield's headline question:**

> **"I have a 3.9 GPA and I'm in my second year. Am I eligible for the merit
> scholarship?"**

> "Well-formed question. The facts parse cleanly. Harborline's assistant finds
> nothing — zero references, coverage 0.31, below the gate. The evidence isn't
> unreachable because of a filter at the end; it was never a candidate."

**Probe 2 — the reverse. Ask Northfield's assistant:**

> **"What is the nightly accommodation cap for international business travel?"**

> "That's answerable — from Harborline's travel policy. Northfield's assistant
> can't see it."

**Then the token boundary:**

- Paste an assistant token into the dashboard URL, or `curl` an admin endpoint
  with it:

  ```bash
  curl -s -X POST http://localhost:3000/api/documents -H "x-assistant-token: asst_..."
  ```

  > "401. The assistant token is only ever read from the body of `/api/ask`. The
  > dashboard guard reads a signed session cookie and a sessions row — different
  > code path entirely. A token can't mint a session."

- Mention what the token *is*: a public, rotatable identifier, ~192 bits of
  entropy, carrying no organization id, slug or name — asserted in the test
  suite — validated server-side on every request.

**Finally, the tests.** In the terminal:

```bash
npm test
```

> "185 tests. Eighteen of them are the isolation suite specifically —
> cross-tenant repository reads, retrieval scoping, token resolution, pipeline
> leakage, cascade deletes. The brief asks for isolation to be tested
> explicitly; that's the file."

---

## 5 · Evaluation and close (13:30 – 15:00)

```bash
npm run eval
```

> "Twenty-four questions through the real pipeline: direct information, policy,
> procedural, multi-condition decisions, comparisons, questions with no answer
> in the knowledge base, and two cross-tenant isolation probes. Each one has
> written expectations — outcome, verdict, decision count, which document should
> be cited, coverage thresholds. Twenty-four out of twenty-four.
>
> And this runs with no API key, because the decision layer never calls a model.
> That's the whole argument of the architecture, stated as a test result."

Close on the limitations section of the README:

> "The README is honest about the edges — the dense channel isn't a trained
> embedding, the classifier weights are hand-tuned rather than learned, the
> coverage gate is one global threshold, rules are extracted and then trusted
> without a forced review step. Each one has a named upgrade path. I'd rather
> show you where the edges are than pretend there aren't any."

---

## Checklist before uploading

- [ ] 8–15 minutes, with voice narration throughout
- [ ] Product walkthrough: registration → upload → KB → assistant URL → embed →
      visitor question → answer with references
- [ ] Architecture explained: components and data flow
- [ ] AI decision flow shown, including **at least one question requiring
      multiple decisions** (`hl-06`)
- [ ] Multi-tenant isolation demonstrated with **at least two organizations**,
      both directions
- [ ] No API keys, tokens or passwords other than the demo ones visible on
      screen — check your terminal scrollback and `.env.local` before recording
- [ ] No private chain-of-thought read aloud or displayed; architecture and the
      product's own structured trace only
