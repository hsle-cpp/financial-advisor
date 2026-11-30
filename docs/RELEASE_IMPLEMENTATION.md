# Next classroom release implementation

The active Python/React app now supports posting-month selection across Overview, Transactions, Insights, Ask Anix, reminders, and guided reviews. The selection persists in browser storage. API routes include `/api/periods`, `/api/imports`, `/api/analysis?period=`, `/api/transactions?period=`, and revision-gated `/api/evidence/{sourceId}`. The existing chat and review routes accept a period and optional expected analysis revision.

CSV imports accept optional row IDs, transaction type, account label, and declared statement range. SQLite startup adds these fields to existing installations. Imports retain provenance, and exact replays are idempotent. Cross-file matches are flagged as possible overlaps and remain counted. Coverage distinguishes empty, unknown, partial declared range, and fully declared range; even a fully declared range does not prove bank completeness. Calculations use integer cents, separate transfers/refunds/unclassified rows, and identify recorded net cash flow rather than verified savings. Only adjacent calendar months are compared. Category corrections retain the original label and invalidate old evidence.

The local guidance library is in [`python_backend/guidance.json`](../python_backend/guidance.json). It has stable IDs and a pinned version. **Its entries are drafts pending human content review.** The UI and guidance answers disclose that status. Do not mark them reviewed until a human reviewer, date, and approval process are recorded. The assistant cites current calculations/transactions and guidance where applicable. Malformed monthly model prose is rejected; the server can render a deterministic cited fallback. Model outages keep deterministic analysis available.

## Verification run

- `python3 -m py_compile python_backend/app.py ai_eval/release_eval.py` — passed.
- `cd frontend && npm run build` — passed.
- `.venv/bin/python ai_eval/release_eval.py` — 18 synthetic checks passed, including missing months, overlaps, corrections, stale evidence, unsupported questions, model outage, consent withdrawal, deletion, and malformed model output.
- `.venv/bin/python ai_eval/evaluate.py --report /tmp/anix-ai-release-final.json` — passed all configured gates on isolated SQLite and local Ollama `gemma4:12b` (13 questions, 7 supported citations, 6 abstentions). This is a small synthetic fixture; inspect generated prose before using real statements.
- Isolated live `MONTHLY` review for September 2026 — completed with five sections and calculation plus guidance citations. The model also produced invalid outputs in earlier live attempts; the deterministic fallback now covers that case. A separate HTTP smoke check passed for period, import, analysis, pagination, and evidence routes.

## Remaining release gate

Human review and approval of the guidance entries is required to meet the specification's reviewed-library requirement. The classroom app otherwise exposes the draft status. Pilot authentication, encryption at rest, tenant isolation, and production operations remain later work per the [product specification](PRODUCT_SPEC_v1.0.md).
