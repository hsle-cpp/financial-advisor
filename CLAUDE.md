# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Anix is a local, single-profile financial wellness classroom app. It has a FastAPI and SQLite backend in one file (`python_backend/app.py`), a React and Vite frontend whose UI is one component file (`frontend/src/App.jsx`), and optional local inference through Ollama (`gemma4:12b`, plus `nomic-embed-text` for retrieval). It works only with imported CSV statements; there is no bank connection and no sign-in.

## Commands

| Task | macOS and Linux | Windows (PowerShell 5.1) |
|---|---|---|
| Start (API on :8080, web on :5173) | `./scripts/start.sh [--mock\|--offline\|--local]` | `powershell -ExecutionPolicy Bypass -File .\scripts\start.ps1 [--mock\|--offline\|--local]` |
| Stop | `./scripts/stop.sh` | `powershell -ExecutionPolicy Bypass -File .\scripts\stop.ps1` |
| Pull the Ollama models | `./scripts/setup-ollama.sh` | `powershell -ExecutionPolicy Bypass -File .\scripts\setup-ollama.ps1` |
| Python in the virtual environment | `.venv/bin/python` | `.venv\Scripts\python.exe` |

Mock mode is the default. Logs go to `.run/api.log` and `.run/web.log`. The start scripts use `data/anix-dev.sqlite3` unless `ANIX_DB_PATH` is set. Vite proxies `/api` to port 8080.

There is no test framework, linter, or formatter. These are the checks:

- `python3 -m py_compile python_backend/app.py`
- `.venv/bin/python ai_eval/release_eval.py` runs 18 deterministic checks against a temporary database with a stubbed model. It is one linear script, and later checks depend on the state earlier ones create, so a single check cannot run on its own. To debug one, copy the setup into a scratch script.
- `cd frontend && npm run build`
- Real model evaluation (needs Ollama and the models): `.venv/bin/python ai_eval/evaluate.py --report <path> [--runs 3] [--include-prose]`. On Windows, add `--python .venv\Scripts\python.exe`.
- CSV tools: `scripts/validate_csv.py <file>` lists every import problem in a file. Run with the virtual environment's Python, it also runs the server's own parser. `scripts/seed_demo.py [--api http://127.0.0.1:8080 --grant-consent]` generates reproducible months of statements.

## Backend architecture (`python_backend/app.py`)

- **Importing the module does work.** It reads `ANIX_AI_MODE` (`local`, `mock`, or `offline`) and `ANIX_DB_PATH`, runs `initialize()` to create or migrate the SQLite file, and rejects a non-loopback `ANIX_OLLAMA_URL`. Set the environment variables *before* importing. Scripts and evals call the route functions as plain Python, for example `api.import_statement(api.ImportRequest(...))`; see `ai_eval/release_eval.py`.
- **Migrations add columns.** Tables are created with `CREATE TABLE IF NOT EXISTS`. New columns go in the `additions` dict in `initialize()`, which adds any that are missing. There is no migration tool.
- **Nothing is cached.** `analysis(conn, period)` recalculates totals, categories, insights, `coverage()`, and the adjacent-month comparison from all rows on every request. Money is integer cents. A row's kind is its `transaction_type`, or, if it has none, transfer for the Savings category, otherwise income or expense by sign.
- **Evidence IDs connect everything.** `evidence(conn, period)` builds the citable documents, keyed by ID: `cash_flow`, `spending`, `comparison`, `coverage`, `goal`, `category:<Name>`, `guidance:<id>@<version>`, `recurring:<n>`, and `transaction:<id>`. Chat answers and guided reviews cite these IDs, and `GET /api/evidence/{id}` rebuilds the set to resolve them. Changing an ID or its text affects chat validation, which compares dollar amounts in the answer with the evidence text. It also affects the mock fixtures and the evals.
- **Revisions keep results current.** A global `RLock` guards writes. `settings` holds three counters: `analysis_revision`, `goal_revision`, and `consent_generation`. Code that calls the model records them before the call and checks them again before returning. Guided reviews run in daemon threads. `GET /api/agent-reviews/{id}` decides `STALE`, `INTERRUPTED`, or `UNAVAILABLE` (timeout) when it is read, so the status stored in the database can differ from the one reported.
- **Imports are checked in one place.** `check_csv()` runs every check and collects all the problems for `POST /api/imports/preview`. `parse_csv()` raises the first one as the 400 from `POST /api/imports`. At import, `apply_saved_rules()` gives a row without a category from the file the category saved for its `merchant_key()` (label source `SAVED_RULE`, ahead of the built-in `RULES`). `merchant_key()` also drives `recurring()` and `GET /api/transactions/{id}/similar`, so changing it changes all three.
- **Every model call goes through `model_json()`.** In mock mode, `mock_model_json()` picks a fixture by looking at the JSON schema's property names and at the instruction text "Choose the single most useful evidence ID". Renaming those breaks mock mode. `release_eval.py` stubs models by replacing `api.model_json`.
- **The chat pipeline runs in a fixed order:** an education shortcut with no model call, transaction retrieval, the out-of-scope term list (`UNSUPPORTED`, matched as substrings), a model call whose schema restricts IDs to the supplied evidence, a revision recheck, then citation and dollar-amount checks with a fixed fallback reply. [`docs/API.md`](docs/API.md#post-apichat) describes each step.
- **Guidance is versioned.** `guidance.json` holds draft entries, and the version is part of each citation ID. `release_eval.py` checks for exactly `"1.0"`.

## Frontend architecture (`frontend/src/`)

- `App.jsx` holds the whole UI. Tabs are component state, with no router. `api.js` has `request()`, which throws `Error(detail)`.
- `csv.js` converts bank layouts to `date,description,amount` in the browser (`guessMapping()`, then `buildAnixCsv()`), and the import dialog uploads the converted text, so the server's checks stay the only import rules. Its record numbers skip blank lines so they match the server's "Row N"; `rowMap` translates the converted file's rows back to the original's.
- The selected month is saved in `localStorage` under `anix-period`. Effects reload data when the month, `data.analysisRevision`, or consent changes.
- Chat conversations live in memory, one per month (`conversations`). Each answer records `analysisRevision` and `goalRevision`, and an answer is shown as outdated, not discarded, once either changes (the goal only matters if it cites `goal`). Turning consent off clears every conversation, and `privacyGeneration` drops replies still in flight.
- The theme is `data-theme` on `<html>`. An inline script in `index.html` sets it before the first paint from `localStorage` `anix-theme` (`light` or `dark`; no key follows the system), and `App.jsx` keeps it current. Colors are CSS variables in `style.css`, with dark values under `:root[data-theme=dark]`, so use a variable rather than a literal color.
- Money comes in three formats: numbers from `/api/state`, decimal strings from `/api/analysis` and `/api/transactions`, and display strings such as `"$-15.60"` from evidence.

## Documentation map

- [`docs/API.md`](docs/API.md) describes the API as it is, verified over HTTP. Section 4 of [`docs/PRODUCT_SPEC_v1.0.md`](docs/PRODUCT_SPEC_v1.0.md) holds the *proposed* interfaces; the rest of the spec defines the FR and AT requirements that commits and docs refer to.
- [`docs/adr/`](docs/adr/README.md) has the decision records, [`docs/diagrams/`](docs/diagrams/README.md) the PlantUML diagrams of the current build, and [`test_data/README.md`](test_data/README.md) the expected results for every fixture.
- **Historical documents:** `features/guided-monthly-review/`, `ai_eval/VALIDATION.md`, and the JSON reports in `ai_eval/` describe the earlier Java, Spring Boot, Expo, and H2 build.

## Pitfalls

- **Fresh Python installs.** Installing `requirements.txt` today gives FastAPI 0.165.1 with `opentelemetry-api` 1.46, and every HTTP request then returns 500. Install with `-c python_backend/constraints.txt`. `release_eval.py` does not catch this, because it never makes an HTTP request.
- **Windows Python.** `python3` is usually a Microsoft Store shortcut, and the bash scripts expect `.venv/bin`, so use the `.ps1` scripts. `release_eval.py` passes every check but exits with status 1 there, because deleting its temporary database fails with `WinError 32`.
- **PowerShell compatibility.** Keep `.ps1` files ASCII-only, because Windows PowerShell 5.1 reads files without a BOM as ANSI. Keep them compatible with 5.1: no `&&`, `??`, or ternary operators.
- **Copied rules.** `scripts/validate_csv.py` copies the limits, `CATEGORIES`, and `RULES` from `check_csv()`. Keep the two in sync; the script reports when it and the server parser disagree. `App.jsx` also has its own `CATEGORIES` list, and `csv.js` its own list of transaction types.
