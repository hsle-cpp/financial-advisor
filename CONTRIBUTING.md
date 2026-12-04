# Contributing to Anix

The [README](README.md) explains what Anix is and how to run it on macOS and Linux. This page covers setting up on Windows, the checks to run before a pull request, and the rules that keep the app's figures and assistant answers trustworthy.

## Set up

### macOS and Linux

Follow the [README](README.md): `./scripts/start.sh` starts the app in mock mode, and `./scripts/stop.sh` stops it.

### Windows

The bash scripts do not run natively on Windows. A Windows virtual environment keeps Python in `.venv\Scripts\`, not `.venv/bin/`, and the `python3` command is usually a Microsoft Store shortcut. Use the PowerShell versions instead. They behave the same way, use the same ports, and write the same `.run\` logs:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\start.ps1           # mock mode (default)
powershell -ExecutionPolicy Bypass -File .\scripts\start.ps1 --offline
powershell -ExecutionPolicy Bypass -File .\scripts\start.ps1 --local   # real local model
powershell -ExecutionPolicy Bypass -File .\scripts\stop.ps1
powershell -ExecutionPolicy Bypass -File .\scripts\setup-ollama.ps1    # once, before --local
```

`-ExecutionPolicy Bypass` applies only to that command. To run `.\scripts\start.ps1` directly instead, allow local scripts once with `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`.

You need Python 3.11+ (from python.org, or the `py` launcher) and Node.js with npm. The first start creates `.venv` and installs dependencies, which can take a minute or two; later starts take a few seconds. In the commands below, use `.venv\Scripts\python.exe` wherever the README says `.venv/bin/python`.

### Data to try

- **The bundled sample:** choose **Explore sample data** on Home.
- **Six months of generated statements:** start the app, then run `python scripts/seed_demo.py --api http://127.0.0.1:8080 --grant-consent`. The data is reproducible; see `--help` for the number of months, the end month, and the seed.
- **Edge cases** (overlaps, gaps, mixed transaction types, invalid files): use the files in [`test_data/`](test_data/README.md).
- **Bank layouts** (separate debit and credit columns, month-first dates, positive spending, no header row, summary lines on top): use the files in [`test_data/bank-exports/`](test_data/README.md#bank-exports). The import dialog converts them in the browser.
- **Checking your own CSV before importing it:** the import dialog lists every problem before anything is saved. From the command line, run `python scripts/validate_csv.py statement.csv`, which reads only Anix's own columns.

Never commit a real bank statement. `data/`, `.env`, and SQLite files are ignored by Git; keep real records there or outside the repository.

## Before you open a pull request

Run the checks from the README:

```bash
python3 -m py_compile python_backend/app.py
.venv/bin/python ai_eval/release_eval.py
cd frontend && npm run build
```

On Windows:

```powershell
.venv\Scripts\python.exe -m py_compile python_backend\app.py
.venv\Scripts\python.exe ai_eval\release_eval.py
cd frontend; npm run build
```

`release_eval.py` calls the API's Python functions directly and never makes an HTTP request. After changing dependencies or anything about routing, also start the app and load a page. If you have Ollama, run `ai_eval/evaluate.py` too (see [AI evaluation](ai_eval/README.md)).

Keep the documentation in step with the code:

| If you change | Also update |
|---|---|
| A route, a request or response field, or an error message | [`docs/API.md`](docs/API.md) |
| CSV parsing, the bank-format conversion in [`frontend/src/csv.js`](frontend/src/csv.js), or the money calculations | The expected results in [`test_data/README.md`](test_data/README.md), and the copied rules in [`scripts/validate_csv.py`](scripts/validate_csv.py) |
| Components, tables, the chat flow, or review states | The diagrams in [`docs/diagrams/`](docs/diagrams/README.md) |
| How an open question in the spec is answered | A record in [`docs/adr/`](docs/adr/README.md) |

Work on a branch, keep each pull request to one change, and say in the description which checks you ran.

## Rules that keep the figures trustworthy

These are true of the current code. A change that breaks one needs a discussion first.

- **Money is integer cents** in the database and is calculated on the server. Amounts are parsed as `Decimal` and converted to cents; never store floats. Call the result "recorded net cash flow", never a balance or savings, in the UI, in model instructions, and in the docs.
- **Consent gates the data.** Every route that reads or analyzes imported records checks consent first, and a new route must as well.
- **Revisions prevent stale results.** Imports, deleting a statement, category changes (one row or several), and deleting all data increase `analysis_revision`. Goal edits increase `goal_revision`, and consent changes increase `consent_generation`. Work that calls the model records these before the call and checks them again before returning a result. Follow `chat()` and `review_worker()` as examples.
- **Model output is untrusted.**
  - Validate its shape.
  - Accept only evidence IDs that the server supplied.
  - Check every dollar amount in the prose against the cited evidence.
  - Fall back to fixed, cited text when a check fails.
  - Treat transaction descriptions as data, never as instructions.
- **Model calls stay on the computer.** `ollama_url()` rejects anything other than a loopback address.
- **Mock output is labeled.** Responses in mock mode carry `mock: true`. They are never evidence of model quality.
- **Guidance is a draft** until a reviewer approves it; see [ADR-0003](docs/adr/0003-guidance-review-and-ownership.md). Keep the draft notices until then.
- **The Java/Expo documents are history.** The feature documents under `features/` and the PDFs that the specification links to describe the earlier Java and Expo build.

## Known issues

These were found while writing the Windows scripts and test data, and have not been fixed:

- **Fresh Python installs break every HTTP request.** `requirements.txt` has no upper bounds. Today it resolves to FastAPI 0.165.1 with `opentelemetry-api` 1.46.0, and that combination returns HTTP 500 for every request. `start.ps1` installs with [`python_backend/constraints.txt`](python_backend/constraints.txt) to avoid this; `start.sh` does not. To repair a virtual environment, run `.venv/bin/python -m pip install -r python_backend/requirements.txt -c python_backend/constraints.txt` (on Windows, `.venv\Scripts\python.exe`).
- **`release_eval.py` exits with status 1 on Windows.** All 18 checks pass, but deleting the temporary database fails with `WinError 32`, because the SQLite file is still open. Passing `ignore_cleanup_errors=True` to its `TemporaryDirectory` would fix this.
- **The chat out-of-scope filter matches substrings.** So "How much did I spend on taxis?" ("tax") and "Can you investigate my dining spending?" ("invest") are refused.
- **The figure check trusts amounts inside merchant descriptions**, and the scope filter only checks the question, not the answer. See [`test_data/prompt-injection.csv`](test_data/README.md#prompt-injectioncsv).
- **Refunds with a negative amount** are left out of every total.
- **422 validation errors appear as "[object Object]"** in the UI, because `frontend/src/api.js` passes the error list to `new Error()`.
- **Saving the goal while an older month is selected** leaves Home on "Loading your monthly picture…" and Activity on "Loading activity…". The save clears the loaded month in `App.jsx`, but the effect that reloads it runs only when the month, `analysisRevision`, or consent changes. Choosing another month recovers.
