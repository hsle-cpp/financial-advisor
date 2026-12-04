# Anix API reference

This page describes the HTTP API that [`python_backend/app.py`](../python_backend/app.py) serves today. It was checked against the code and over HTTP on 2026-12-04. Section 4 of the [product specification](PRODUCT_SPEC_v1.0.md) describes *proposed* interfaces; where the two differ, this page describes what the server actually does. [Differences from the specification](#differences-from-the-specification) lists the main gaps.

FastAPI also generates interactive documentation at <http://127.0.0.1:8080/docs> (Swagger UI, which loads its scripts from a CDN), <http://127.0.0.1:8080/redoc>, and the schema at `/openapi.json`. Those pages list routes and fields but not the rules below.

## Basics

- **Base URL.** The start scripts run the API at `http://127.0.0.1:8080`. The web app calls relative `/api/...` paths, and Vite proxies them from port 5173. CORS allows `http://127.0.0.1:5173` and `http://localhost:5173`.
- **No sign-in.** There is one local profile and no authentication, so keep the API on the loopback address.
- **Requests** send JSON with `Content-Type: application/json`, except `GET /api/sample`, which returns CSV text.
- **Periods** are calendar months of the posting date, written `YYYY-MM`. A malformed period returns 400 `Period must be YYYY-MM.`
- **Money** is stored as integer cents, but endpoints return it in three formats:

  | Where | Format | Example |
  |---|---|---|
  | `GET /api/state` (`analysis`, `goal`) | JSON number of dollars | `4200.0` |
  | `GET /api/analysis`, `GET /api/transactions` | Decimal string | `"-15.60"` |
  | `amount` from `GET /api/evidence/transaction:{id}`, and evidence `text` | Display string | `"$-15.60"`, `"$1,450.00"` |

- **Consent.** Routes that read or analyze imported records need analysis consent. Without it they return 403 `Analysis consent required.`, or for imports `Give analysis consent before importing.` These routes work without consent: `GET /api/state`, `GET /api/sample`, `POST /api/consent`, `POST /api/imports/preview`, `PUT /api/goal`, `POST /api/feedback`, `DELETE /api/data`, and `GET /api/agent-reviews/setup`.
- **Revisions.** `analysisRevision` increases when a statement is imported or deleted, when the category of one or more rows changes, and when data is deleted. `goalRevision` increases when the goal is saved and when data is deleted. `GET /api/state` returns both. Every consent change also increases a consent generation, which is not exposed. Saving or removing a [category rule](#saved-category-rules) changes no revision, because rules apply only to later imports. Send `expectedAnalysisRevision` with a write or assistant request to get a 409 instead of acting on data that changed in the meantime.

## Errors

Errors raised by the app return `{"detail": "<message>"}`:

| Status | Meaning |
|---|---|
| 400 | Invalid input: CSV problems, bad period, filter, category, rule, goal, question, or review request. `PATCH /api/transactions/{id}` and `PATCH /api/transactions` also use 400 for an unknown ID. |
| 403 | Analysis consent is off. |
| 404 | Unknown or deleted review, statement, or category rule; an unknown transaction in `GET /api/transactions/{id}/similar`; or evidence that does not exist for the month. |
| 409 | Data changed since `expectedAnalysisRevision` or since the model was called; stale evidence; no imported rows for the month; or an idempotency key reused for another review. |
| 503 | The local model is unavailable or returned output that failed validation. |

When the request itself does not match the expected shape (a missing field or query parameter, or a wrong type), FastAPI returns **422** and `detail` is a list such as `[{"type": "missing", "loc": ["query", "period"], "msg": "Field required", "input": null}]`. `frontend/src/api.js` passes `detail` to `new Error()`, so a 422 would appear in the UI as "[object Object]". The spec's machine-readable `code` field is not implemented.

## Endpoints

| Method and path | Consent | Purpose |
|---|---|---|
| [`GET /api/state`](#get-apistate) | No | Profile, goal, latest month's analysis, and periods |
| [`POST /api/consent`](#post-apiconsent) | No | Turn analysis on or off |
| [`DELETE /api/data`](#delete-apidata) | No | Delete all local records |
| [`PUT /api/goal`](#put-apigoal) | No | Save the savings goal |
| [`POST /api/feedback`](#post-apifeedback) | No | Record a useful or not useful vote |
| [`GET /api/sample`](#get-apisample) | No | The bundled sample statement |
| [`POST /api/imports`](#post-apiimports) | Yes | Import a CSV statement |
| [`POST /api/imports/preview`](#post-apiimportspreview) | No | Check a CSV and show what it would add, without saving it |
| [`GET /api/imports`](#get-apiimports) | Yes | Import history and provenance |
| [`DELETE /api/imports/{id}`](#delete-apiimportsid) | Yes | Delete one statement and its rows |
| [`GET /api/periods`](#get-apiperiods) | Yes | Imported months and their coverage |
| [`GET /api/analysis`](#get-apianalysis) | Yes | Totals, categories, insights, coverage, and comparison for a month |
| [`GET /api/transactions`](#get-apitransactions) | Yes | A month's rows, filtered and paged |
| [`PATCH /api/transactions/{id}`](#patch-apitransactionsid) | Yes | Correct a row's category |
| [`PATCH /api/transactions`](#patch-apitransactions) | Yes | Correct the category of several rows at once |
| [`GET /api/transactions/{id}/similar`](#get-apitransactionsidsimilar) | Yes | Rows in any month from the same merchant |
| [`GET /api/reminders`](#get-apireminders) | Yes | Possible recurring charges |
| [`GET /api/category-rules`](#get-apicategory-rules) | Yes | Saved category rules |
| [`PUT /api/category-rules`](#put-apicategory-rules) | Yes | Save a category for a merchant's future rows |
| [`DELETE /api/category-rules/{id}`](#delete-apicategory-rulesid) | Yes | Remove a saved rule |
| [`GET /api/evidence/{sourceId}`](#get-apievidencesourceid) | Yes | Look up a cited source |
| [`GET /api/agent-reviews/setup`](#get-apiagent-reviewssetup) | No | Local model status |
| [`POST /api/chat`](#post-apichat) | Yes | Ask Anix a question |
| [`POST /api/labels/suggest`](#post-apilabelssuggest) | Yes | Suggest categories for rows in Other |
| [`POST /api/agent-reviews`](#post-apiagent-reviews) | Yes | Start a guided review |
| [`GET /api/agent-reviews/{id}`](#get-apiagent-reviewsid) | Yes | Poll a guided review |

## Profile and privacy

### `GET /api/state`

Returns what the web app needs on load:

| Field | Value |
|---|---|
| `consent` | `true` or `false` |
| `goal` | `{name, target, saved}` in dollars, returned even when consent is off |
| `last_import` | `{filename, imported_at, row_count}` for the newest import, or `null`. Always `null` when consent is off. |
| `analysis` | The latest month's analysis, in the shape of [`GET /api/analysis`](#get-apianalysis) but with numbers instead of strings and without `currency`, `sourceIds`, `analysisRevision`, or `guidanceVersion`. An empty analysis when consent is off or nothing is imported. |
| `periods` | Imported months, oldest first; `[]` when consent is off |
| `analysisRevision` | Current analysis revision |
| `goalRevision` | Current goal revision. The web app compares it with the one recorded on a chat answer to mark answers that cite `goal` as outdated. |

### `POST /api/consent`

Body: `{"consent": true}` or `{"consent": false}`. Returns the state. Every call increases the consent generation, even if the value does not change, so reviews started earlier report `INTERRUPTED`.

### `DELETE /api/data`

Deletes all imports, transactions, guided reviews, feedback, and saved category rules. It also turns consent off and resets the goal to its defaults (Emergency fund, target 1500.00, saved 900.00, not configured). Returns the state. There is no server-side confirmation; the web app asks first.

### `PUT /api/goal`

Body: `{"name": "Trip", "target": 1500, "saved": 300}`. The name must be 1 to 60 characters. The target must be more than 0, the saved amount 0 or more, both at most 1,000,000 with at most two decimal places. Otherwise the response is 400 `Enter a valid goal name and amounts.` Saving marks the goal as configured, which makes `goal` evidence available to reviews. It also increases the goal revision, so completed reviews become `STALE`. Returns the state.

### `POST /api/feedback`

Body: `{"useful": true}`. Stores the vote with a timestamp and returns `{"saved": true}`. The current web app does not call it.

## Statements

### `GET /api/sample`

Returns `python_backend/sample.csv` as `text/csv` (36 rows, September and October 2026).

### `POST /api/imports`

Body: `{"filename": "october.csv", "csv": "<the file's text>"}`. Only the base name of `filename` is stored, up to 100 characters; the default is `statement.csv`.

The CSV is validated **before** consent is checked, so an invalid file returns 400 even when consent is off. The first problem found is returned, for example `Row 3: amount is invalid`. [`test_data/README.md`](../test_data/README.md) lists every message. [`POST /api/imports/preview`](#post-apiimportspreview) and [`scripts/validate_csv.py`](../scripts/validate_csv.py) report all of a file's problems at once.

Saved [category rules](#saved-category-rules) are applied before the rows are stored. A row whose file gives no category, and whose description has the same [merchant key](#get-apitransactionsidsimilar) as a rule, gets the rule's category and `label_source` `SAVED_RULE`. A category in the file always wins, and a rule wins over the built-in description rules.

A successful import returns **201** with the state plus `importResult`:

```json
{"importId": 1, "acceptedCount": 36, "periods": ["2026-09", "2026-10"], "ignoredColumns": [], "replayed": false, "savedRuleMatches": 0}
```

`savedRuleMatches` counts the rows a saved rule categorized.

If the exact same text was imported before (same SHA-256 checksum), nothing is added. The response is still 201, with `replayed: true`, the original import's ID and row count, and `savedRuleMatches: 0`. The CSV text itself is not stored, but its checksum is. When the web app converts a bank's own format (see [`frontend/src/csv.js`](../frontend/src/csv.js)), it uploads the converted text, so the checksum is of that text: the same file converted with the same settings is recognized as a replay.

### `POST /api/imports/preview`

Body: the same as `POST /api/imports`. Runs every import check and reports what an import would add. Nothing is stored, and consent is not needed. The web app calls it while the import dialog is open and enables **Add statement** only when `valid` is true.

| Field | Value |
|---|---|
| `valid` | `true` when the file has no problems, so `POST /api/imports` would accept it |
| `problems`, `problemCount` | The problems in file order (at most 200 messages) and their total. Each row reports only its first problem. `problems[0]` is the message `POST /api/imports` would return. |
| `acceptedCount` | Rows that passed every check |
| `periods`, `observedStart`, `observedEnd` | The months and the first and last dates of those rows |
| `declaredStart`, `declaredEnd` | The statement range the file declares, or `null` |
| `ignoredColumns` | Columns Anix does not read |
| `sample` | The first five accepted rows as `{date, description, amount, category, labelSource}`, with `amount` a decimal string |
| `alreadyImported` | Whether this exact text was imported before, which would make the import a replay |
| `possibleDuplicates` | Rows that match a stored row: the same `transaction_id`, or the same date, amount, and description after case and spacing are normalized. This is the signature `coverage` uses for overlaps. |
| `savedRuleMatches` | Rows a saved rule would categorize |

`alreadyImported`, `possibleDuplicates`, and `savedRuleMatches` depend on stored records, so they are `null` while consent is off, and `sample` then shows categories without saved rules.

A problem with the file as a whole (empty, over 2 MB, duplicate column names, or a missing date, description, or amount column) is the only problem reported. Invalid quoting and the 1,000-row limit end the checks where they occur, after any row problems found before them.

### `GET /api/imports`

Returns `{"imports": [...]}`, newest first. Each import has `id`, `filename`, `importedAt`, `rowCount`, `declaredStart`, `declaredEnd`, `observedStart`, `observedEnd`, `ignoredColumns`, and `checksum`.

### `DELETE /api/imports/{id}`

Deletes one statement and every row it added. Consent is checked first (403), then the ID (404 `Statement not found.`). Rows from other statements stay, including rows that overlapped the deleted ones, and saved category rules stay.

Returns the state plus `deletedImport`: `{importId, filename, removedCount}`. `analysisRevision` increases, so evidence links and completed reviews from before the deletion become stale. A month whose rows all came from the deleted statement disappears from `periods`.

### `GET /api/periods`

Returns `{"periods": [{"period": "2026-09", "coverage": {...}}, ...], "defaultPeriod": "2026-10"}`. Periods are oldest first, and `defaultPeriod` is the latest month (or `null`). The coverage object is described under [`GET /api/analysis`](#get-apianalysis).

## Analysis

### `GET /api/analysis`

Query: `period` (required). Returns the month's analysis:

| Field | Value |
|---|---|
| `period`, `currency` | The month, and `"USD"` |
| `income`, `spending`, `refunds`, `transfers`, `unclassified`, `net` | Decimal strings; see below |
| `cash_flow_ratio_estimate` | `100 × net ÷ income`, rounded to one decimal place; `null` when income is 0 (but `0` for an empty month) |
| `previous_spending` | The preceding calendar month's spending, or `null` if that month has no rows |
| `categories` | `[{name, amount}]`, spending only, largest first |
| `transactions` | The month's rows, newest first, in the shape shown under [`GET /api/transactions`](#get-apitransactions) |
| `insights` | `[{title, body, type, evidenceIds, assumptions}]`, where `type` is `fact`, `trend`, or `idea`; the `idea` entry also has `guidanceVersion` |
| `count` | Rows in the month |
| `coverage`, `comparison` | Objects described below |
| `sourceIds` | `transaction:<id>` for every row in the month |
| `analysisRevision`, `guidanceVersion` | Current revision, and the guidance library version (`"1.0"`) |

**How rows are counted.** A row's type is its `transaction_type` when the CSV gave one. Otherwise a Savings-category row is a transfer, a positive row is income, and a negative row is an expense.

- `income` adds positive income rows.
- `spending` adds negative expense rows, as a positive number.
- `refunds` adds positive refund rows.
- `transfers` is the signed sum of transfer rows.
- `unclassified` adds `unknown` rows, negative income rows, and positive expense rows.
- `net` is income − spending + refunds; transfers are left out.

A negative refund row falls into none of these totals. [`test_data/mixed-types.csv`](../test_data/mixed-types.csv) exercises each rule.

**Coverage** is `{status, notes, importIds, recordCount, observedStart, observedEnd, overlapCandidates}`, where `status` is one of:

- `empty`: no rows; `observedStart` and `observedEnd` are left out.
- `unknown`: no statement range was declared.
- `partial`: a declared range does not cover the whole month.
- `declared`: declared ranges cover the month. That still does not prove the bank statement is complete.

Each item in `overlapCandidates` is `{sourceIds, reason}`, for rows from *different* imports that share a statement `transaction_id`, or the same date, amount, and description after case and spacing are normalized. Overlapping rows are flagged, never removed.

**Comparison** is `{status, period, spending, change, percent, coverageNotes}` when the immediately preceding calendar month has rows. `status` is `available` when both months have declared coverage and no overlaps, and `qualified` otherwise. `percent` is `null` when that month's spending is 0. When the preceding month has no rows, the result is `{"status": "unavailable", "reason": "Immediately preceding calendar month has no imported rows."}`; for an empty selected month, `reason` is left out. Anix never compares with an earlier, non-adjacent month.

A valid month with no rows returns 200 with count 0 and coverage `empty`; it is never replaced with another month.

### `GET /api/transactions`

Query: `period` (required), `category` (one of the 12 categories), `search` (up to 140 characters, a case-insensitive match within the description), `page` (from 1), and `page_size` (1 to 500, default 100). Invalid values return 400 `Invalid transaction filter or page.`

Returns `{period, transactions, total, page, pageSize, analysisRevision}`. Each row looks like this:

```json
{"id": 36, "sourceId": "transaction:36", "importId": 1, "posted": "2026-10-30", "description": "Coffee cafe",
 "merchant": "Coffee cafe", "amount": "-15.60", "category": "Dining", "original_category": "Dining",
 "transaction_type": "expense", "label_source": "RULE", "corrected_at": null, "suggested_category": null,
 "needs_review": false}
```

`transaction_type` is the type Anix applied, including the rules above for rows that had none. `label_source` says what chose the category:

- `EXPLICIT`: the CSV gave it.
- `SAVED_RULE`: a [saved category rule](#saved-category-rules) chose it at import.
- `RULE`: a built-in description rule chose it, or the default did (Income for a positive row, Other for a negative one).
- `USER`: it was corrected in the app.

`needs_review` is true for rows in Other whose category came from the CSV or a built-in rule, not from the user or a saved rule.

### `PATCH /api/transactions/{id}`

Body: `{"category": "Dining", "expectedAnalysisRevision": 4}`. The category is checked first (400 `Choose a listed category.`), then consent, then the revision (409 `Your data changed. Refresh transactions.`). An unknown ID returns 400 `Transaction not found.`

The change sets `label_source` to `USER`, clears any suggestion, records `corrected_at`, keeps `original_category`, and increases `analysisRevision`. Older evidence links and reviews therefore become stale. Returns the state.

### `PATCH /api/transactions`

Body: `{"ids": [12, 31, 40], "category": "Groceries", "expectedAnalysisRevision": 6}`. Changes several rows the way the single-row route does, with one revision increase. A repeated ID counts once.

The checks run in this order:

1. The category (400 `Choose a listed category.`).
2. The number of IDs (400 `Choose 1 to 1,000 transactions.`).
3. Consent (403).
4. The revision (409 `Your data changed. Refresh transactions.`).
5. Every ID must exist (400 `Transaction not found.`). If one is missing, no row changes.

Returns the state plus `updatedCount`.

### `GET /api/transactions/{id}/similar`

Lists the rows, in every month, whose description has the same merchant key as this row's. The web app calls it after a category change to offer the same change for those rows.

The **merchant key** is the description in lowercase, with digits removed, every other character that is not a letter replaced by a space, and repeated spaces collapsed. `TRADER JOE'S #552 SAN JOSE CA` and `Trader Joe's #127 San Jose CA` both become `trader joe s san jose ca`. [`GET /api/reminders`](#get-apireminders) and saved rules use the same key.

Consent is checked first (403), then the ID (404 `Transaction not found.`). Returns `{transactionId, merchantKey, savedRule, matches, analysisRevision}`:

- `merchantKey` is the key, or `null` when it is shorter than three characters. In that case `matches` is empty and `savedRule` is `null`.
- `savedRule` is the category saved for the key, or `null`.
- `matches` lists the other rows with the key, newest first, as `{id, posted, description, amount, category, label_source}`, with `amount` a decimal string. The row itself is left out.

### `GET /api/reminders`

Query: `period` (optional; defaults to the latest month). Returns `{period, reminders}`, with up to five reminders. Each one is `{"id": "recurring:1", "text": "...", "evidence": {...}}`.

A candidate is a spending row in the selected month that matches a row in the immediately preceding month. The amounts must be equal and the descriptions must have the same [merchant key](#get-apitransactionsidsimilar). Positive rows, transfers, refunds, `unknown` rows, and the Savings category are excluded. A candidate does not establish a future payment or due date.

## Saved category rules

A rule remembers a category for a merchant key, so later imports put that merchant's rows in it. [`POST /api/imports`](#post-apiimports) describes how rules are applied. A rule never changes rows that are already stored; to change those, use [`PATCH /api/transactions`](#patch-apitransactions). Turning consent off keeps the rules but hides them, and `DELETE /api/data` deletes them.

### `GET /api/category-rules`

Returns `{rules}`, sorted by merchant key. Each rule is `{id, merchantKey, category, savedAt}`.

### `PUT /api/category-rules`

Body: `{"description": "CORNER CAFE", "category": "Groceries"}`. Saves the category for the description's merchant key and replaces any rule that key already has.

The checks run in this order: the category (400 `Choose a listed category.`), then the description, which must be at most 140 characters with a merchant key of at least three characters (400 `A rule needs a description of up to 140 characters with at least three letters.`), then consent (403). Returns `{rule, rules}`.

### `DELETE /api/category-rules/{id}`

Consent is checked first (403), then the ID (404 `Rule not found.`). Returns `{rules}`. Rows the rule already categorized keep their category.

## Evidence

### `GET /api/evidence/{sourceId}`

Query: `period` and `analysisRevision`, both required. The checks run in this order: period format (400), consent (403), then `analysisRevision` must equal the current revision (409 `Evidence is stale. Refresh the analysis.`). Unknown IDs return 404 `Evidence not found.`

Evidence is rebuilt from current data on every request. These are the source IDs:

| ID | `type` | Content |
|---|---|---|
| `cash_flow` | `calculation` | The month's income, spending, refunds, and net, as text |
| `spending` | `calculation` | Up to eight category totals, as text |
| `comparison` | `calculation` | Spending in the preceding month and this month, or why the comparison is unavailable |
| `coverage` | `coverage` | The month's coverage notes |
| `goal` | `user_input` | Goal progress, available once the user has saved a goal |
| `category:<Name>` | `category` | A category's total, with up to 20 contributing transaction IDs |
| `guidance:<id>@<version>` | `guidance` | A guidance entry from `guidance.json`, including `review_status` (all entries are drafts) |
| `recurring:<n>` | `recurring_candidate` | A possible recurring charge and both transaction IDs. IDs are numbered by position, so the same ID can point to a different pair after the data changes. |
| `transaction:<id>` | `transaction` | One row. It must be in `period` or the preceding calendar month. |

A transaction returns `{id, type, period, posted, description, amount, category, originalCategory, importId, correctedAt}`, where `amount` is a display string such as `"$-15.60"`. Other IDs return the evidence item plus `analysisRevision` and `guidanceVersion`. Each item includes `sourceIds`, which can be opened in turn.

## Assistant

`ANIX_AI_MODE` controls these routes. `local` calls Ollama on a loopback address, and `mock` returns deterministic demo output marked with `mock: true`. `offline` makes every model call fail: chat answers that need the model and category suggestions return 503, and reviews end `UNAVAILABLE`. Education and out-of-scope chat answers still work, because they do not use the model.

### `GET /api/agent-reviews/setup`

Returns `{status, model, local, mock}`. `status` is `READY`, `MODEL_MISSING` (Ollama is running but `gemma4:12b` is not installed), or `OFFLINE`. In `local` mode this asks Ollama's `/api/tags`, waiting at most 3 seconds.

### `POST /api/chat`

Body: `{"question": "What did I spend most on?", "period": "2026-10", "expectedAnalysisRevision": 4}`. Only `question` is required (1 to 500 characters after trimming). `period` defaults to the latest month.

The checks run in this order: period format and question length (400), consent (403), rows in the month (409 `Import a statement first.`), then revision (409 `Your data changed. Try again.`). After that:

1. **Education questions** that contain budget, save, debt, or repayment, and no out-of-scope term (step 3), get a fixed draft-guidance answer. It cites a calculation, the matching guidance entry, and coverage, and no model is called.
2. **Transactions are retrieved** when the question mentions a transaction, merchant, payment, purchase, or similar. Up to five rows are added as evidence, ranked by keyword overlap and, in `local` mode, by similarity from local embeddings.
3. **Out-of-scope questions** get `supported: false` with a fixed reply, and no model is called. A question is out of scope when it contains account balance, available balance, bill due, due date, invest, stock, loan advice, tax, legal, insurance, forecast, predict, can i afford, should i buy, or next year. These are substring matches, so "How much did I spend on taxis?" and "Can you investigate my dining spending?" are refused too.
4. **The model** answers with `{supported, text, evidenceIds}`, limited by a JSON schema to IDs from the month's evidence. Failures return 503. Consent and revisions are checked again afterwards (409).
5. **Validation:** 1 to 5 known citations are required (503 otherwise). An answer that cites only guidance is reported as unsupported. If the answer is empty, is longer than 600 characters, or contains a dollar amount that does not appear in any cited evidence text, the reply is replaced with a fixed sentence and `proseFallback` is `true`. Transaction evidence text includes the description, so an amount written inside a description passes this check. See [`test_data/prompt-injection.csv`](../test_data/prompt-injection.csv).

A supported answer returns `{reply, evidence, supported: true, mock, proseFallback, period, guidanceVersion, coverage, claims}`, where `claims` is `[{text, evidenceIds, assumptions}]`. Education answers have the same fields except `proseFallback`. Unsupported answers have `evidence: []` and no `claims`.

### `POST /api/labels/suggest`

No body. Takes up to 12 rows, from any month, that are in Other, were not categorized by the user or a saved rule, and have no suggestion yet. It asks the model for one category each, and stores each suggestion other than Other in `suggested_category`. Suggestions are not applied; the user accepts one with `PATCH /api/transactions/{id}`. Returns `{suggested, state}`. If no rows qualify, it returns `suggested: 0` without calling the model. Invalid model output returns 503, and data that changed during the call returns 409.

### `POST /api/agent-reviews`

Header: `Idempotency-Key`, 1 to 100 characters. Body: `{"mode": "MONTHLY", "period": "2026-10", "expectedAnalysisRevision": 4}`, where `mode` is `MONTHLY`, `SPENDING`, or `SAVINGS_GOAL`.

The checks run in this order: period, mode, and key (400), consent (403), revision (409). Then, if the key was used before with the same mode and period, the response is **202** `{id, status}` for that review. A key reused with a different mode or period returns 409 `Key already used for another mode.` A month without rows returns 409 `Import a statement first.`

Otherwise the review is queued and runs in a background thread. The response is **202** `{id, status: "QUEUED", period, analysisRevision, guidanceVersion}`.

### `GET /api/agent-reviews/{id}`

An unknown or deleted ID returns 404. That is checked before consent, which returns 403 when off. The response is `{id, status, period, analysisRevision, guidanceVersion}`, plus the review's content when `status` is `COMPLETED`.

These are the stored statuses: `QUEUED`, `RUNNING`, `COMPLETED`, `INVALID_OUTPUT` (focused modes only), `UNAVAILABLE` (model error), `INTERRUPTED` (consent changed while running, or the API restarted), and `STALE` (data changed while running). Each read can also *report* a different status:

- `INTERRUPTED` if consent has changed since the review started.
- `STALE` if the analysis or goal revision has changed.
- `UNAVAILABLE` if the review is still queued or running after 90 seconds (`MONTHLY`) or 20 seconds (other modes).

[`docs/diagrams/review-lifecycle.puml`](diagrams/review-lifecycle.puml) draws these transitions.

A completed **`MONTHLY`** review returns `sections` (five sections: `cash_flow`, `spending`, `comparison`, `goal`, and `next_steps`, each `{key, title, text, evidenceIds}`), plus `evidence`, `period`, `source`, `strategy`, `coverage`, `guidanceVersion`, and `versions`.

- `strategy` is `MONTHLY_RAG` when the model's sections pass validation. Section text may contain no digits, `$`, or `%`; each section must cite its own key; `next_steps` must cite guidance and a fact.
- Otherwise `strategy` is `MONTHLY_DETERMINISTIC_FALLBACK`, with fixed, cited sections and `proseFallback: true`.

A completed **`SPENDING`** or **`SAVINGS_GOAL`** review returns `action`, `evidence` (the chosen item and a guidance entry), `actionEvidenceIds`, `coverage`, `period`, `source`, `strategy`, `guidanceVersion`, and `versions`.

- The model picks one evidence ID: `goal` or `spending` for `SAVINGS_GOAL` with a saved goal, and `spending` or `comparison` otherwise.
- The server then renders fixed text for that choice. `strategy` is `REVIEW_GOAL`, `REVIEW_CATEGORY`, or `REVIEW_CHANGE`.

## Differences from the specification

These differences are against section 4 of the specification:

- Errors have no machine-readable `code`.
- Field naming is mixed. Most new fields are camelCase, but analysis and transaction fields and `last_import` are snake_case, and money appears in three formats.
- Claims are per answer, not per material statement, and assumptions are fixed text.
- `recurring:<n>` IDs are positional rather than stable.
- An unknown transaction in `PATCH /api/transactions/{id}` returns 400, not 404, and so does one in `PATCH /api/transactions`.
- The specification does not describe the routes for previewing an import, deleting a statement, changing several rows at once, finding similar rows, or saved category rules.
- Guidance entries are drafts with no reviewer. [ADR-0003](adr/0003-guidance-review-and-ownership.md) proposes a review process.
