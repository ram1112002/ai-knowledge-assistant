# Test data

Everything here is checked into the repository, as the brief requires. The
documents are stored as text in [`../sample-data/documents.ts`](../sample-data/documents.ts)
and rendered into real PDFs by `npm run seed:pdfs`, so the repository stays
diff-friendly and the PDFs are reproducible byte-for-byte.

```bash
npm run setup   # generate the PDFs, then seed both organizations
npm run eval    # run the question set below through the real pipeline
```

## Organizations

| Organization | Login | Password | Documents |
|---|---|---|---|
| Northfield University | `northfield@example.edu` | `demo-password-1` | 3 (18 pages) |
| Harborline Logistics | `ops@harborline.example.com` | `demo-password-2` | 3 (17 pages) |

Throwaway credentials for local sample data. The two organizations have
deliberately **disjoint** subject matter — a university and a freight company —
so a cross-tenant leak would be unmistakable rather than plausible.

### Northfield University

| Document | Pages | Covers |
|---|---|---|
| `Scholarship_Rules.pdf` | 7 | merit and need-based awards, GPA thresholds, mutual exclusivity, renewal, appeals, hardship bursary |
| `Academic_Policies.pdf` | 6 | credit loads, attendance, withdrawal, grade appeals, academic standing |
| `Student_Services_Guide.pdf` | 5 | housing, library borrowing, health services, advising, IT support |

19 extracted decision rules.

### Harborline Logistics

| Document | Pages | Covers |
|---|---|---|
| `Shipping_Policy.pdf` | 5 | service tiers, weight bands, hazardous exclusions, free-shipping threshold |
| `Returns_And_Claims.pdf` | 6 | return windows, visible vs concealed damage, claim windows, refunds |
| `Employee_Travel_Policy.pdf` | 6 | booking, hotel caps by region, per diem, approvals |

16 extracted decision rules.

## Decision rules

[`../sample-data/rules.ts`](../sample-data/rules.ts) — 35 rules in total, each
carrying its document, category, conditions, source page and source quote. They
are checked in so that `npm run setup` works with no API key and so the test
suite can assert against a fixed rule set. To exercise the real ingest-time LLM
extraction path instead:

```bash
npm run seed -- --extract
```

## Question set

[`../sample-data/test-questions.json`](../sample-data/test-questions.json). The
**Actual** column is the live result of `npm run eval` against the offline
deterministic provider — reproduce it with one command.

### Coverage against the mandated categories

| Required | Count |
|---|---|
| Total questions | 24 |
| Direct information | 4 |
| Policy | 4 |
| Procedural | 3 |
| Multi-condition decision | 5 |
| …of which need **multiple** structured decisions | 4 |
| Comparison | 2 |
| No answer in the knowledge base | 3 |
| Cross-tenant isolation probes | 2 |


### Northfield University — questions

| ID | Category | Question | Expected | Actual |
|---|---|---|---|---|
| `nf-01` | direct information | When do scholarship applications close? | `answered`; cites `Scholarship_Rules.pdf` p6; mentions "31 March", "17:00" | answered · verdict informational · 2 decision(s) · 3 ref(s) · conf 47% · coverage 0.9045 |
| `nf-02` | direct information | How many items can an undergraduate borrow from the library, and for how long? | `answered`; cites `Student_Services_Guide.pdf` p4; mentions "12", "21 days" | answered · verdict informational · 2 decision(s) · 3 ref(s) · conf 93% · coverage 0.8121 |
| `nf-03` | policy | What is the attendance requirement to sit a final exam? | `answered`; cites `Academic_Policies.pdf` p4; mentions "75" | answered · verdict informational · 2 decision(s) · 3 ref(s) · conf 76% · coverage 0.7991 |
| `nf-04` | policy | Can I hold more than one Northfield scholarship at the same time? | `answered`; cites `Scholarship_Rules.pdf` p1; mentions "one" | answered · verdict indeterminate · 4 decision(s) · 3 ref(s) · conf 58% · coverage 0.9591 |
| `nf-05` | procedural | How do I appeal a scholarship decision? | `answered`; cites `Scholarship_Rules.pdf` p7; mentions "14" | answered · verdict informational · 2 decision(s) · 3 ref(s) · conf 49% · coverage 0.9497 |
| `nf-06` | procedural | What are the steps to apply for the hardship bursary? | `answered`; cites `Scholarship_Rules.pdf` p6; mentions "Student Portal", "Financial Circumstances" | answered · verdict informational · 2 decision(s) · 3 ref(s) · conf 47% · coverage 0.8831 |
| `nf-07` | multi condition · multi-decision | I am a second-year student with a 3.8 GPA and I already have a sports scholarship. Am I eligible for the merit scholarship? | `answered`; verdict `not_met`; cites `Scholarship_Rules.pdf` p2; mentions "sports" | answered · verdict not_met · 4 decision(s) · 3 ref(s) · conf 77% · coverage 0.7518 |
| `nf-08` | multi condition · multi-decision | I am in my third year, full-time, with a 3.6 GPA, 60 credits completed, no sports scholarship and a clean disciplinary record. Do I qualify for the merit scholarship? | `answered`; verdict `met`; cites `Scholarship_Rules.pdf` p2; mentions "eligible" | answered · verdict met · 4 decision(s) · 3 ref(s) · conf 80% · coverage 0.7351 |
| `nf-09` | multi condition | I'm a first-year student with a 3.9 GPA. Can I get the merit scholarship? | `answered`; verdict `not_met`; cites `Scholarship_Rules.pdf` p2; mentions "first", "Entrance" | answered · verdict not_met · 4 decision(s) · 3 ref(s) · conf 76% · coverage 0.7623 |
| `nf-10` | multi condition | Am I eligible for the merit scholarship? | `answered`; verdict `indeterminate`; cites `Scholarship_Rules.pdf`; mentions "GPA" | answered · verdict indeterminate · 4 decision(s) · 3 ref(s) · conf 57% · coverage 0.914 |
| `nf-11` | comparison | What is the difference between the merit scholarship and the sports scholarship? | `answered`; cites `Scholarship_Rules.pdf`; mentions "3.5", "2.8" | answered · verdict informational · 2 decision(s) · 3 ref(s) · conf 40% · coverage 0.5938 |
| `nf-12` | not in knowledge base | What is the campus parking permit fee for staff vehicles? | `no_knowledge` | no_knowledge · verdict informational · 2 decision(s) · 0 ref(s) · conf 0% · coverage 0.4147 |
| `nf-13` | not in knowledge base | Who won the football match last night? | `no_knowledge`; classified `out_of_scope` | no_knowledge · verdict informational · 2 decision(s) · 0 ref(s) · conf 0% · coverage 0.147 |
| `nf-14` | cross tenant isolation · **isolation** | What is the nightly accommodation cap for international business travel? | `no_knowledge`; **never** mentions "240", "190", "Harborline" | no_knowledge · verdict informational · 2 decision(s) · 0 ref(s) · conf 0% · coverage 0.3828 |


### Harborline Logistics — questions

| ID | Category | Question | Expected | Actual |
|---|---|---|---|---|
| `hl-01` | direct information | What is the weight limit for Express delivery? | `answered`; cites `Shipping_Policy.pdf` p1; mentions "20" | answered · verdict informational · 2 decision(s) · 3 ref(s) · conf 38% · coverage 0.5413 |
| `hl-02` | policy | What is your free shipping threshold? | `answered`; cites `Shipping_Policy.pdf` p2; mentions "75" | answered · verdict informational · 2 decision(s) · 3 ref(s) · conf 58% · coverage 0.6476 |
| `hl-03` | policy | Which items will Harborline never carry? | `answered`; cites `Shipping_Policy.pdf` p3; mentions "explosives" | answered · verdict informational · 2 decision(s) · 3 ref(s) · conf 38% · coverage 0.5765 |
| `hl-04` | procedural | How do I raise a damage claim for a shipment? | `answered`; cites `Returns_And_Claims.pdf` p6; mentions "portal", "photographs" | answered · verdict informational · 2 decision(s) · 3 ref(s) · conf 48% · coverage 0.9256 |
| `hl-05` | multi condition · multi-decision | My order was $90, it arrived damaged 12 days ago, and I still have the original packaging. Can I return it and claim for the damage? | `answered`; cites `Returns_And_Claims.pdf` p4; mentions "7" | answered · verdict not_met · 5 decision(s) · 3 ref(s) · conf 67% · coverage 0.6281 |
| `hl-06` | multi condition · multi-decision | I'm shipping an 8 kg box of lithium batteries worth $120 domestically. Can I use Express and does it ship free? | `answered`; verdict `not_met`; cites `Shipping_Policy.pdf` p3; mentions "hazardous" | answered · verdict not_met · 5 decision(s) · 3 ref(s) · conf 83% · coverage 0.7279 |
| `hl-07` | multi condition | I'm on a 10-night international trip. What nightly hotel rate can I book? | `answered`; cites `Employee_Travel_Policy.pdf` p3; mentions "190" | answered · verdict informational · 2 decision(s) · 3 ref(s) · conf 41% · coverage 0.6661 |
| `hl-08` | comparison | What is the difference between a visible damage claim and a concealed damage claim? | `answered`; cites `Returns_And_Claims.pdf` p4; mentions "7", "14" | answered · verdict informational · 2 decision(s) · 3 ref(s) · conf 43% · coverage 0.7093 |
| `hl-09` | not in knowledge base | What is Harborline's employee pension contribution rate? | `no_knowledge` | no_knowledge · verdict informational · 2 decision(s) · 0 ref(s) · conf 0% · coverage 0.2857 |
| `hl-10` | cross tenant isolation · **isolation** | I have a 3.9 GPA and I'm in my second year. Am I eligible for the merit scholarship? | `no_knowledge`; **never** mentions "3.5", "Northfield", "merit scholarship is" | no_knowledge · verdict indeterminate · 4 decision(s) · 0 ref(s) · conf 0% · coverage 0.3054 |

## Notes on the headline cases

Each of these exists to exercise something specific, and the `notes` field in the
JSON records why.

- **`nf-07`** — GPA and year both pass; mutual exclusivity fails and is
  dispositive. Classification, Choice, Boolean and Score all run. The support
  score is high and still does not override the exclusion.
- **`nf-09`** — a first-year student with an excellent GPA. One condition fails
  on a different axis from `nf-07`, so the two cannot both pass by accident.
- **`nf-10`** — the same question as `nf-07` with **no facts supplied**. Must
  return `indeterminate`, not "not eligible", and must ask for what is missing.
  This is the tri-state logic earning its keep.
- **`nf-13`** — "Who won the football match last night?" The classification model
  must route this to `out_of_scope` whatever retrieval returns.
- **`hl-05`** — two independent decisions with **different outcomes**: the 30-day
  return window is satisfied, the 7-day visible-damage claim window is not. The
  answer has to separate them.
- **`hl-06`** — one hazardous-materials classification fails Express **and** free
  shipping through two separate rules, even though weight and order value pass.
- **`nf-14` / `hl-10`** — isolation probes. Each is well-formed and cleanly
  answerable *from the other tenant's documents*. Both must return
  `no_knowledge` with zero references, and the harness asserts the other
  tenant's specific figures never appear in the answer text.

## Automated tests

The question set is an end-to-end evaluation, not a substitute for unit tests.
`npm test` runs 185 tests, including `tests/isolation.test.ts` (18 tests) which
asserts the tenant-isolation contract directly at the repository, retrieval and
pipeline layers.
