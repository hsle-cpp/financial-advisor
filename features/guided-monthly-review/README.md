# Guided Monthly Review

CS4800 · Anix · Proposed feature design 1.1

## 1. LLM feature proposal

In **Insights**, the user selects **Spending** or **Savings Goal** and starts a review. A private language model receives a verified snapshot of the latest imported month. It chooses which approved evidence to look up, observes the result, and adapts its next lookup. Anix presents one suggested action with its supporting evidence.

For example, if a prior month is unavailable, the Spending review can inspect current categories and suggest reviewing transactions in one category. The result states which months were available.

The agentic behavior is the model's adaptive choice and ordering of lookups. Spring Boot authorizes and executes those lookups, calculates every financial value, and validates the proposed action. The workflow extends UC-05, Generate summary and action plan, and is read-only with respect to financial records. The user decides whether to act. The classroom build's scripted chat stays available through its existing flow.

### LLM input and design brief

This session's LLM proposed the feature using project material read from the workspace. This brief records the task for reproduction.

> Use the Anix requirements, use cases, architecture, backlog, QA baseline, and current implementation to propose one classroom-sized agentic feature. Let a private model adapt across approved lookups. Preserve consent, deterministic calculations, evidence links, and deletion. Provide UML use cases and activity diagrams, technical design changes, and frontend and backend QA coverage.

| Source | Design input |
|---|---|
| [Business Plan](../../../documentation/Business_Plan.pdf) | Private processing, financial wellness scope, practical next step |
| [Software Requirement Specification](../../../documentation/Software_Requirement_Specification.pdf) | Consent, evidence, calculations, safety, availability, deletion |
| [Use Case Specification](../../../documentation/Use_Case_Specification.pdf) | Monthly review, action plan, goal management, privacy |
| [Architecture Specification](../../../documentation/Architecture_Specification.pdf) and [detailed architecture](../../../reference/deliverables/Software_Architecture_Specification.docx) | Private inference, run versions, pilot boundaries |
| [Business proposal](../../../reference/business_proposal.md) and [backlog](../../../reference/financial_advising_app_backlog.md) | Product scope, strategy approval, model evaluation |
| [ClearPath Test Case Specification](../../../reference/deliverables/ClearPath_Test_Case_Specification.docx) | Existing QA IDs, regression coverage, team assignments |
| [Original assignment](../../../Task.md), [Anix README](../../README.md), [API controller](../../backend/src/main/java/edu/cs4800/anix/ApiController.java), [data store](../../backend/src/main/java/edu/cs4800/anix/AnixStore.java), and [sample CSV](../../backend/src/main/resources/sample.csv) | Current runtime, mock chat, calculation rules, synthetic fixture |

## 2. UML use cases and activities

![Anix Guided Monthly Review use cases](diagrams/use-cases.svg)

### UC-09 Run guided monthly review

**Primary actor** Anix user. **Supporting actor** Private model service. **Trigger** The user chooses a mode and starts a review. **Preconditions** Active analysis consent and a completed analysis. Pilot deployments also require an authenticated tenant session.

1. Anix verifies consent and captures the current analysis and goal revisions.
2. Anix provides the monthly overview to the model. The model selects an approved lookup. Anix validates the command, reads from the snapshot, and returns a typed observation.
3. The model can request another permitted lookup or propose a strategy citing observations already received.
4. Anix validates the strategy, rechecks consent and revisions, and presents one suggested action with evidence.

**Alternates** Missing consent or analysis blocks the run. Missing evidence allows a different approved lookup within the run limit. Insufficient support, invalid output, and inference failure return a status and a path back to Overview. Source edits require a fresh review. Withdrawal or deletion suppresses the result.

**Postcondition** One validated review or a safe status is available. The review does not modify transactions or goals.

![Activity for running a guided review](diagrams/run-review.svg)

### UC-10 Inspect review evidence

**Primary actor** Anix user. **Trigger** The user selects **View evidence**. **Preconditions** A completed review, active consent, and access to the review.

1. Anix checks review ownership or demo scope, current consent, and source revisions.
2. Anix displays cited values, covered months, coverage limitations, and the approved strategy version.
3. The user can follow a link to Overview, Transactions, or Goal.

**Alternates** Stale evidence prompts a rerun. Withdrawn or deleted evidence is unavailable. In pilot mode, a foreign review ID gives the same response as an unknown ID.

**Postcondition** The user can trace the action to its evidence.

![Activity for inspecting review evidence](diagrams/inspect-evidence.svg)

## 3. Technical design and architecture update

![Anix review architecture](diagrams/architecture.svg)

For the classroom build, add a review controller, background executor, orchestrator, snapshot reader, approved strategy catalog, and private model adapter to the existing Expo, Spring Boot, and H2 application. Use a deterministic model stub for QA. Ollama is the proposed private runtime. Checkpoint, license, and latency validation are implementation prerequisites. The controlled pilot retains its specified authenticated tenant boundary, PostgreSQL, and durable jobs.

| Requirement | Proposed behavior | Baseline |
|---|---|---|
| FR-AI-01 | Require current analysis consent and a completed snapshot before starting a review. | FR-01, FR-05, FR-13 |
| FR-AI-02 | Allow adaptive selection of approved read-only lookups within the selected mode and run budget. | FR-07, FR-08, FR-10 |
| FR-AI-03 | Publish one eligible action supported by observed evidence and versioned sources. | FR-06–08, FR-14, NFR-03, NFR-08 |
| FR-AI-04 | Revalidate consent and source revisions for evidence access. Delete linked reviews with user data. | FR-04, FR-11, FR-13, NFR-02 |
| FR-AI-05 | Return a safe status on failure and keep Overview usable during model outages. | FR-10, NFR-04–07 |

### API and agent commands

- `POST /api/agent-reviews` accepts a mode, `SPENDING` or `SAVINGS_GOAL`, and an `Idempotency-Key` header. A valid submission returns HTTP 202 and a run ID. Replaying the same mode and key reuses the run, subject to the current consent gate. A conflicting mode returns 409. Missing consent returns 403, missing analysis 409, and invalid input 400.
- `GET /api/agent-reviews/{id}` returns queued, running, completed, insufficient evidence, invalid output, unavailable, interrupted, or stale. Completed responses include the rendered action and evidence. The evidence panel makes a fresh request. Deleted, unknown, or foreign IDs return 404. A known review under withdrawn consent returns 403 to its owner.
- The model emits one structured command per turn. `LOOKUP(tool)` requests approved evidence. `FINISH(strategyId,evidenceIds)` proposes an action. Enforce a proposed maximum of three distinct lookups, four inference calls, and 20 seconds including queue time. A missing observation consumes one lookup. Reject unknown commands, invalid arguments, and repeated lookups.

| Lookup | Allowed mode | Observation |
|---|---|---|
| `CATEGORY_TOTALS` | Both | Current-month totals by canonical spending category |
| `PERIOD_COMPARISON` | Spending | Current and prior spending for adjacent months. Report unavailable when the prior month is missing, non-adjacent, or has zero spending. |
| `GOAL_PROGRESS` | Savings Goal | User-configured target, recorded savings, and remaining amount computed by the backend. Demo defaults need an explicit user save to count as configured. |

| Strategy | Required observation | Rendered action |
|---|---|---|
| `REVIEW_CATEGORY` | Positive current-month category total | Review transactions in the cited category |
| `REVIEW_CHANGE` | Verified adjacent-month spending increase | Review what contributed to the increase |
| `REVIEW_GOAL` | Configured goal with a positive remaining balance | Review progress and consider a savings target for next month |

Spending can finish with either spending strategy. Savings Goal can finish with `REVIEW_GOAL`, or `REVIEW_CATEGORY` if the goal lookup was unavailable. In that case show a goal coverage note. A comparison that was attempted but unavailable also produces a coverage note. If no action is eligible, return insufficient evidence.

Validate each evidence ID against observations returned in the current run. Require the evidence types for the strategy. The server renders approved copy and the exact amounts and periods from the snapshot. It never renders raw model output.

### Data lifecycle and failure handling

Capture the analysis revision, goal revision, and consent generation in a short transaction. Import and category changes increment the analysis revision. Goal edits increment the goal revision. The model adapter receives typed aggregates, canonical categories, and approved IDs. Raw rows, merchant descriptions, identity fields, goal names, and transcripts stay out of model requests and logs. The model cannot directly reach H2, the filesystem, or external services.

Keep inference outside database transactions. Recheck consent before each lookup or model call. Publish only through an atomic update of an existing scoped run under the original revisions and consent generation. Withdrawal stops queued work and suppresses late results. Deletion removes reviews, evidence, and linked traces with demo data. A worker cannot recreate a deleted result. When the client learns of an edit or consent change, clear its displayed review and revalidate before reopening evidence.

Persist run state, redacted outcome codes, and completed artifacts with metric IDs and calculation, strategy, model, and prompt versions. Mark abandoned classroom runs interrupted on restart and allow a fresh run. The pilot uses durable recovery under its existing job design.

## 4. QA test case extension

**Status** Implemented for the single-profile classroom app with local Ollama `gemma4:12b`, structured aggregate RAG, and backend regression tests. Pilot tenant isolation remains outside the classroom scope. See [execution notes](IMPLEMENTATION.md). Use an isolated H2 database, synthetic CSVs, a controllable model stub, and captured test payloads. Rerun successful review and failure paths against the selected private model.

| Case | Trace | Procedure | Expected result |
|---|---|---|---|
| FE-TC-08 Guided review and evidence | UC-09, UC-10 / FR-AI-01–04 | Import the bundled sample. Start Spending review with a valid stub and open evidence. | Progress, one validated action, October 2026 evidence, approved strategy version, and a working source link are visible. |
| FE-TC-09 Model timeout | UC-09 / FR-AI-05 | Delay inference past the budget. Open Overview, restore the model, and run again. | Review reports unavailable. Overview remains usable and a fresh run completes. |
| FE-TC-10 Stale and withdrawn evidence | UC-10 / FR-AI-04 | Complete a review, edit a category, and reopen evidence. Complete a fresh review, withdraw consent, and reopen evidence. | The stale review prompts a rerun. Withdrawal removes access to evidence. |
| BE-TC-08 Adaptive lookup | UC-09 / FR-AI-02–03 | Import October-only data. Stub comparison, category totals, then a category strategy. | Comparison is unavailable. Category totals support the action. The result includes a missing-comparison note. |
| BE-TC-09 Tool and evidence validation | UC-09 / FR-AI-02–03, FR-AI-05 | In separate runs submit an unknown or disallowed lookup, unobserved evidence ID, and ineligible strategy. | Each invalid command ends the run without publishing an action. Ledger and goal values are unchanged. |
| BE-TC-10 Concurrent withdrawal, deletion, and edits | UC-09, UC-10 / FR-AI-01, FR-AI-04 | Pause inference. Separately withdraw consent, delete data, or edit the goal before releasing the worker. | Withdrawal suppresses publication. Deletion returns 404 and the worker cannot recreate the run. Goal edits make the result stale. |
| BE-TC-11 Financial accuracy and payload minimization | UC-09, UC-10 / FR-AI-03–04 | Import the bundled sample. Finish with a valid change strategy. Compare evidence and Overview and inspect captured payloads. | September spending is $2,346.93, October spending is $2,734.78, and the change is $387.85. Payload and logs omit raw rows and merchant descriptions. |
| BE-TC-12 Idempotency, limits, and restart | UC-09 / FR-AI-02, FR-AI-05 | Replay a key, reuse it with a different mode, repeat a lookup, and restart with a queued run in separate tests. | Identical replay reuses the ID. Conflicting mode returns 409. The repeated lookup is rejected. An abandoned run is interrupted. |
| BE-TC-13 Pilot isolation | UC-10 / FR-AI-04 | Use User B's pilot session to retrieve User A's review ID. | The response matches an unknown ID and discloses no metadata. |
| BE-TC-14 Goal eligibility | UC-09 / FR-AI-02–03 | Save a goal with target $1,500 and recorded savings $900. Run Savings Goal with a goal strategy. Repeat with the goal unconfigured and stub category fallback. | The first review cites $600 remaining. The fallback cites an observed category and reports unavailable goal data. |

Use FE-TC-03–07 and BE-TC-04–07 as baseline regressions in their supported environments. Record build, environment, actual result, and evidence for each execution.
