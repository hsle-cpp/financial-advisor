# Anix product requirements — next classroom release

**Version:** 1.0 (2026-11-29)
**Status:** Proposed requirements; not an implementation report
**Scope:** Local, single-profile Python/FastAPI + SQLite API, React/Vite UI, CSV statements, and loopback Ollama inference. Calendar months are determined by transaction **posting date**. All assistant actions are informational.

## 1. Purpose and boundaries

Anix helps a person select an imported month, understand the recorded transactions and the limits of their coverage, and explore cited financial wellness education. It does not connect to a bank or execute transfers, payments, or other financial actions. Investment, tax, legal, and insurance recommendations are out of scope. The user remains responsible for checking imported records and deciding what to do.

The [README](../README.md) describes how to run the current app. The older [business plan](../../documentation/Business_Plan.pdf), [requirements](../../documentation/Software_Requirement_Specification.pdf), [use cases](../../documentation/Use_Case_Specification.pdf), and [architecture](../../documentation/Architecture_Specification.pdf) are historical pilot documents. Their authentication, tenant, and operational requirements are not claims about the current Python/React release. The [guided-review design](../features/guided-monthly-review/README.md) and its [implementation notes](../features/guided-monthly-review/IMPLEMENTATION.md) likewise describe the prior Java/Expo build; the active behavior below was checked against `python_backend/app.py` and `frontend/src/App.jsx`.

### Current behavior and gaps

| Area | Works today | Gap for this release |
|---|---|---|
| Import | Consent-gated CSV with `date,description,amount`, optional category; 1,000-row/2 MB limits; exact-file checksum replay ignored; original bytes discarded | No richer provenance, row identity, or explicit partial/overlap review |
| Analysis | Integer-cent totals, categories, simple insights, latest transaction month; category edits and user-entered goal | No month selector; `analysis.transactions` contains all months while metrics cover the latest; displayed “money left” and “savings rate” can imply verified savings; comparison uses the preceding **imported** month even when non-adjacent |
| Local AI | Cited chat over current aggregate evidence plus retrieved transaction candidates; possible recurring-charge prompts; guided spending, goal, and five-section monthly reviews; model status and safe failure states | No reviewed/versioned guidance library; evidence and review are latest-month only; citations do not consistently bind each claim or action to both transaction/calculation and guidance sources |
| Privacy | Withdraw consent, delete local records and reviews; source revisions invalidate review results | Period-specific artifacts and guidance references need the same gates |

## 2. Use cases

**UC-01 Import and check coverage.** With analysis consent, the user imports a CSV, sees its accepted row count, covered posting months, import provenance, unmatched/invalid fields, and possible overlap. An exact file replay is identified without double counting. Possible duplicate rows across different files are flagged for review, not silently removed. The user can inspect contributing rows.

**UC-02 Select and inspect a period.** The user picks any imported `YYYY-MM` month. Overview, transactions, categories, insights, chat context, recurring candidates, and reviews use that month. A month without rows shows an explicit empty state; it is never silently substituted with the latest month. The selected month survives tab navigation and a page refresh.

**UC-03 Correct a category.** The user changes a row's category and sees deterministic totals and affected citations update. The original imported category and correction provenance remain inspectable. Prior generated artifacts become stale and require regeneration.

**UC-04 Get a cited month review.** The user starts a review for the selected month. Each material claim and suggested action shows its transaction or calculation source, any relevant reviewed guidance source and version, assumptions, and coverage notes. Missing support yields an uncertainty response instead of a confident suggestion.

**UC-05 Ask a follow-up and inspect evidence.** The user asks about recorded spending, adjacent month changes, a possible recurring charge, or budgeting, saving, and debt education. The answer stays within the selected month unless the user explicitly requests another period or an adjacent comparison. Source IDs open the exact records or guidance entry. Unsupported questions receive a clear scope/uncertainty response.

**UC-06 Withdraw or delete.** Withdrawal immediately blocks new analysis and retrieval, hides previously generated artifacts, and prevents an in-flight result from publishing. Deletion removes imports, rows, corrections, goals, chat/review artifacts, and their citations from the local profile. A previously issued artifact ID cannot reopen deleted evidence.

## 3. Functional requirements

### Statements, periods, and deterministic calculations

**FR-01 — CSV contract.** Preserve required `date`, `description`, `amount` fields and existing limits. Accept optional `category`, `transaction_id` (statement row ID), `transaction_type` (`income`, `expense`, `transfer`, `refund`, `unknown`), `account_label`, and `statement_start`/`statement_end` (`YYYY-MM-DD`). Dates are posting dates; parse and validate values explicitly. Unknown optional columns are reported as ignored. Never infer a bank balance from these fields. If a statement range is supplied, reject rows outside it and invalid/reversed ranges. Do not retain original CSV bytes.

**FR-02 — Import provenance and overlap.** Store an import ID, sanitized filename, checksum, UTC import time, declared statement range if any, observed min/max posting dates, accepted row count, and per-row import linkage. Keep the original category, effective category, label source, and correction time. Exact checksum replays do not add rows. Across files, matching row IDs or same posting date, amount, and normalized description produce **possible overlap** flags; require user inspection before any exclusion. Overlap flags do not prove duplicate charges. Each import has a dismissible review state, but dismissing a warning does not alter totals.

**FR-03 — Coverage.** List sorted imported posting months. For each month show record count, contributing import IDs, observed date span, declared statement coverage if provided, missing adjacent months, possible overlaps, and whether complete coverage is **unknown**, **partial** (known gap), or **declared** (source range covers the month but bank completeness remains unverified). A file spanning two months contributes to both. No inferred completeness from first/last observed row alone.

**FR-04 — Period selection.** Default to the latest imported posting month on first use. Carry an explicit `period=YYYY-MM` through analysis, transaction filtering, chat, reminders, and reviews. Reject malformed periods; return a typed empty-period response for a valid month with no rows. No hidden latest-month fallback.

**FR-05 — Money rules.** Persist integer cents and calculate on the server. Income is positive rows classified as income; spending is absolute value of negative expense rows, including debt payments as recorded spending. Known transfers and savings transfers are separately totaled and excluded from both. Refunds are separately totaled and shown as offsets only when their type is explicit; unknown positive or negative rows remain visible as unclassified and do not silently become income or spending. For legacy rows without type, preserve the current sign/category interpretation and label it as an assumption. `net_cash_flow = classified_income - classified_spending + classified_refunds`, with transfers reported separately. Call it **recorded net cash flow**, never verified savings, available money, or account balance. A user-entered saved-goal amount is distinct from transaction totals. If a rate is shown, label the exact formula and inputs as an estimate, not a savings rate.

**FR-06 — Comparison and corrections.** Compare only with the immediately preceding **calendar** month when it has imported rows and usable coverage. Show both month IDs, signed dollar difference, percentage only with a nonzero denominator, and each month's coverage caveat. Missing prior month or known overlap/partial coverage makes the comparison unavailable or explicitly qualified. Category edits recalculate totals and increment the analysis revision; transaction and calculation citations reflect the effective category and record the correction.

### Insights, retrieval, and lifecycle

**FR-07 — Period insight set.** Show deterministic month cash flow, category breakdown, adjacent comparison, and possible recurring-charge **candidates**. A candidate requires matching normalized description and amount in adjacent imported months; show both transaction IDs and state that future recurrence or a due date is unknown. Offer a bounded, practical next step tied to an observed category, goal, or relevant education. Do not produce debt payoff, affordability, or savings-amount prescriptions from incomplete statements.

**FR-08 — Reviewed guidance library.** Package local, human-reviewed financial-education entries with stable ID, title, body, topic (`budgeting`, `saving`, `debt`), version, reviewer, review date, and applicability/limitations. A release pins one guidance-library version; updates require review and regression checks. Retrieval combines current deterministic transaction/calculation evidence with relevant entries. The model cannot invent sources or treat transaction descriptions as instructions. Guidance text never supplies user-specific amounts.

**FR-09 — Grounding contract.** Every material factual claim cites current transaction/calculation evidence IDs. Every suggested action cites its factual support and a guidance ID/version when it relies on educational guidance. Return assumptions and coverage notes alongside citations. Validate IDs, selected period, analysis revision, guidance version, and source access before publishing and when reopening evidence. Unsupported facts, conflicting records, missing context, or a model outage yield a clear uncertainty/unavailable result; deterministic overview and transactions remain usable.

**FR-10 — Consent and deletion.** Require active consent for import, analysis, retrieval, review creation, and evidence access. Recheck consent generation and source revision around inference. Withdrawn consent suppresses old and in-flight results; deletion removes local data and linked artifacts. The frontend clears displayed answers and reviews on changes and requests fresh evidence on opening a citation.

## 4. Proposed interfaces (not current endpoints)

All responses use USD decimal strings for money, ISO dates, `YYYY-MM` period IDs, stable source IDs, and an `analysisRevision`. Errors contain a machine-readable `code` and readable `message`. `400` invalid input, `403` no consent, `404` unknown/deleted artifact, `409` stale revision or missing analysis, and `503` model unavailable apply as appropriate. These shapes extend or supersede the active endpoints; implementation may preserve old clients during migration.

| Operation | Proposed input | Proposed output |
|---|---|---|
| `POST /api/imports` | Existing `{filename,csv}` | `importId`, `acceptedCount`, `periods`, `coverage`, `overlapCandidates`, `analysisRevision`, `replayed`; no raw CSV echo |
| `GET /api/periods` | none | `periods[]` with counts, import IDs, coverage status/notes; `defaultPeriod` |
| `GET /api/analysis?period=YYYY-MM` | period | `period`, `currency`, typed cash-flow fields, categories, comparison status, coverage, `sourceIds`, `analysisRevision`; empty-month status if applicable |
| `GET /api/transactions?period=YYYY-MM` | period, optional search/category/page | rows with stable `transaction:<id>` source ID, import ID, effective/original category, correction provenance, and pagination |
| `PATCH /api/transactions/{id}` | `{category, expectedAnalysisRevision}` | corrected row plus new `analysisRevision` and affected period IDs |
| `GET /api/reminders?period=YYYY-MM` | period | candidates, both transaction source IDs, matching basis, uncertainty and coverage notes |
| `POST /api/chat` | `{question, period, expectedAnalysisRevision}` | `supported`, `reply`, `period`, `claims[]` (text, evidence IDs, assumptions), `evidence[]`, `coverage`, `guidanceVersion`, or typed uncertainty status |
| `POST /api/agent-reviews` | `{mode, period, expectedAnalysisRevision}` plus `Idempotency-Key` | `202` with run ID, selected period, status, source revision, pinned guidance version |
| `GET /api/agent-reviews/{id}` | run ID | status; when complete, sections/actions with claim-level evidence IDs, assumptions, coverage, source revision, guidance version; stale/withdrawn results omit artifact |
| `GET /api/evidence/{sourceId}` | source ID, artifact/revision context | exact permitted transaction, deterministic calculation with contributing IDs, or reviewed guidance entry with version; stale and deleted sources are unavailable |

Example analysis evidence: `{"id":"calc:2026-10:cash-flow:r12","type":"calculation","period":"2026-10","value":"675.00","currency":"USD","sourceIds":["transaction:101","transaction:102"],"assumptions":["legacy sign classification"],"coverageNotes":["statement completeness unknown"]}`. An action can cite this ID plus `guidance:budgeting-basics@1.0`; it cannot cite a guidance entry as proof that the user has $675 in savings.

## 5. Acceptance tests and traceability

Use isolated SQLite files, synthetic CSVs, and a deterministic model stub. Assert response fields and UI behavior, including opening sources. The table maps every new functional requirement to a user path and an acceptance test.

| Test | Use case | Requirements | Synthetic scenario and pass condition |
|---|---|---|---|
| AT-01 | UC-01 | FR-01, FR-02 | Import a two-month CSV with optional fields; provenance and periods are correct, unknown columns reported, source bytes absent; exact replay adds no rows. |
| AT-02 | UC-01, UC-02 | FR-02, FR-03, FR-04 | Import two overlapping files with same row signature. Both rows remain counted, possible overlap cites both IDs, coverage is qualified, and selected month remains stable across tabs/refresh. |
| AT-03 | UC-02 | FR-03, FR-04, FR-06 | Import September and November only. October selection shows empty; November comparison says October missing and never compares directly with September. |
| AT-04 | UC-02, UC-04 | FR-03, FR-05, FR-06 | Mixed income, expense, explicit refund, transfer, and unclassified rows yield exact integer-cent totals, formula labels, and coverage caveats; no “verified savings” or balance wording. |
| AT-05 | UC-03, UC-04 | FR-02, FR-06, FR-09 | Correct a category after review. New category totals and correction provenance appear; old review/evidence report stale and cannot be shown as current. |
| AT-06 | UC-04, UC-05 | FR-07, FR-08, FR-09 | Matching adjacent-month charge yields a candidate citing two transaction IDs and no due-date claim; budgeting/saving/debt education cites the pinned reviewed guidance version. |
| AT-07 | UC-04, UC-05 | FR-08, FR-09 | Stub invents a source ID, omits an assumption, or offers unsupported action. Server rejects it and returns uncertainty; no uncited action renders. |
| AT-08 | UC-05 | FR-04, FR-09 | Follow-up for selected month cites only that month except explicit adjacent comparison; unsupported investment/tax/legal/insurance or balance question returns scope/uncertainty. |
| AT-09 | UC-04, UC-05 | FR-09 | Simulate model outage. Chat/review report unavailable, while analysis and transactions still load and retain selected period. |
| AT-10 | UC-06 | FR-09, FR-10 | Withdraw consent during inference. No result publishes; old artifact and evidence are hidden/denied. Delete local data and confirm imports, corrections, goals, artifacts, and source IDs cannot be retrieved. |

## 6. Delivery backlog

| Priority | Release | Work and completion gate |
|---|---|---|
| P0 | Next classroom release | Period selector and period-aware API/UI; provenance, overlap and coverage warnings; deterministic cash-flow labels and adjacent comparisons. Pass AT-01–05. |
| P0 | Next classroom release | Claim-level evidence, reviewed/versioned local guidance, period-aware chat and reviews, consent/revision gates. Pass AT-06–10 with a model stub and selected local Ollama smoke checks. |
| P1 | Next classroom release | Evidence inspection UI, clear empty/partial/outage states, migration of legacy imported rows under documented sign assumptions, accessibility and README updates. |
| Later | Controlled pilot | Authentication, encryption at rest, tenant isolation, audit/retention policy, durable jobs, backups/recovery, observability, rate limits, model and guidance governance. Design and test these before any multi-user or production use. |

## 7. Open implementation decisions

- Decide how an explicitly identified transfer and refund maps to bank CSV variants; keep the sign/category fallback visible for legacy rows until migration is complete.
- Define a stable row fingerprint that tolerates benign formatting without treating genuinely repeated charges as duplicates.
- Review and approve the first guidance entries and their update owner before enabling generated educational suggestions.
