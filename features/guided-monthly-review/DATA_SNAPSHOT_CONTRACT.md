# Data quality and review snapshot contract

This is the classroom MVP handoff from the data path to local AI. It describes the implemented behavior, not bank-account completeness or a production ledger.

## Import contract

- UTF-8 CSV with a header containing `date`, `description`, and `amount`; optional `category`. Header order and case may vary. A UTF-8 BOM at the beginning is accepted.
- Dates use `YYYY-MM-DD`. Amounts are USD with at most two decimal places. Positive amounts count as income; negative amounts count as spending unless assigned `Savings`. Zero amounts are rejected.
- Standard quoted fields may contain commas, doubled quotes, and newlines. Malformed quoting, duplicate headers, unsupported explicit categories, invalid dates or amounts, mismatched columns, and empty descriptions fail with an error. The limit is 1,000 transactions and 2,000,000 UTF-8 bytes.
- Exact duplicate files are ignored by checksum. Similar or overlapping files are **not** automatically deduplicated: identical transaction signatures across imports produce a coverage warning. The user must inspect them.
- Import and category correction increment `analysis_revision`. Goal edits increment `goal_revision`. Consent changes increment `consent_generation`. Deletion removes imports, transactions, goals, and linked reviews.

## Review snapshot fields

`reviewSnapshot()` is captured under the review service's settings lock. It provides the latest imported `period`, sorted `periods`, `currency` (`USD`), `income`, `spending`, `categories` (name and amount), `prior_period`, `previous_spending`, `category_changes`, `goal_configured`, goal `target` and `saved`, and `coverage_notes`. The latest period is the lexically latest transaction month, not the latest upload. The prior period is the preceding *imported* month; comparison evidence is available only when that month is adjacent and has positive spending.

Only aggregate fields and coverage notes may be turned into model evidence. Transaction descriptions, filenames, and goal names remain outside the model request. The review service checks source revisions again before publishing and serving a review.

## Reference fixture

The independent synthetic fixture in `DataQualitySnapshotTest` imports September 2026 income of $1,000 and Housing spending of $400, then November income of $1,200 and spending of $525 ($500 Housing, $25 Dining). Expected November net cash flow is $675. September spending is $400, but the comparison is unavailable because October is missing. Correcting the $25 Dining row to Groceries changes the category breakdown and analysis revision without changing total spending. A separate fixture imports the same $500 transaction signature twice across files: total spending remains $1,025 and the snapshot warns of possible overlap.

## Interpretation limits

The input format does not establish account completeness, balance, actual savings, or whether a positive entry is a refund or transfer. `Savings` is a transaction category, while the saved goal amount is entered by the user. Category labels can be wrong until corrected. The overlap warning is a prompt to inspect records, not proof of a duplicate charge. Do not present these aggregates as verified bank balances or forecast future behavior.
