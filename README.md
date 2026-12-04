# Anix

Anix is a local financial wellness classroom app. It uses a FastAPI and SQLite API, a React and Vite web app, and an optional local Ollama assistant. The app has one local profile and uses imported CSV statements; it does not connect to a bank.

## Get started

You need **Python 3.11+**, **Node.js with npm**, and `curl`. Ollama is optional.

From the repository root:

```bash
./scripts/start.sh
```

Open <http://127.0.0.1:5173/>. The first start creates `.venv`, installs Python and frontend dependencies, and starts both servers. Logs and process IDs are in `.run/`.

```bash
./scripts/stop.sh
```

The start script uses a separate development database at `data/anix-dev.sqlite3`. On Home, choose **Explore sample data** to populate it. Existing data in `data/anix-python.sqlite3` is left alone. Set `ANIX_DB_PATH` before starting if you need another SQLite file.

### Choose an AI mode

| Command | Use it for | What happens on Insights |
| --- | --- | --- |
| `./scripts/start.sh` or `./scripts/start.sh --mock` | UI and interaction development without Ollama | Chat, category suggestions, and guided reviews return deterministic **demo** results. The page labels them as mock. |
| `./scripts/start.sh --offline` | Empty, loading, and AI unavailable states | Home, Activity, Goals, and record based insights work. AI actions are unavailable. |
| `./scripts/start.sh --local` | Real local model testing | Uses Ollama with `gemma4:12b`; transaction retrieval can also use `nomic-embed-text:latest`. |

Run `./scripts/stop.sh` before switching modes. Mock responses exercise the UI and API contract; they do **not** measure model quality or replace real AI evaluation. Mock and offline modes make no Ollama calls. The default mock mode is intended for development data only.

For real AI, install and start [Ollama](https://ollama.com/download), then run `./scripts/setup-ollama.sh` once to pull the models. Start Anix with `./scripts/start.sh --local`. The API only calls a loopback Ollama address; `ANIX_OLLAMA_URL` can select another local address.

### If startup fails

- Ports **8080** (API) and **5173** (web app) must be free. `./scripts/stop.sh` only stops processes started by `start.sh`.
- Check `.run/api.log` and `.run/web.log` for errors.
- If dependency installation fails, verify Python and Node versions, then rerun `./scripts/start.sh`.
- The API proxy is configured in `frontend/vite.config.js`. For a separately hosted API, set `VITE_API_URL` in `frontend/.env` (see `frontend/.env.example`).

## Try the app

1. Import the sample CSV from **Home** and accept local analysis consent. You can also drop a CSV file anywhere on the page.
2. Choose a month and inspect the money in, money out, and transaction categories.
3. Open **Insights**. Ask Anix a suggested question, inspect its sources, then try a guided review or category suggestions. Each month keeps its own conversation, and answers based on data that has since changed are marked.
4. Use **Activity** to correct a category, apply it to similar transactions in every month, and remember it for future imports. Use **Goals** to enter an amount already saved.
5. Use **Activity → Imported statements** to delete one statement, and **Privacy** in the top bar to turn off analysis or delete all local demo records. The button beside **Privacy** switches between automatic, light, and dark themes.

The API reads `date,description,amount` columns with `YYYY-MM-DD` dates and negative spending amounts. The import dialog converts other bank layouts in the browser, such as separate debit and credit columns, other date orders, positive spending, or summary lines above the column names, and lists every problem or previews the first rows before anything is saved. Optional columns include `category`, `transaction_id`, `transaction_type`, `account_label`, `statement_start`, and `statement_end`. Imports are limited to 1,000 rows and 2 MB. The original CSV bytes are not retained. Imported statements may be incomplete or overlap; recorded cash flow is not an account balance or verified savings.

## How Insights works

With `--local`, Ask Anix gathers selected-month calculations, transactions, and draft guidance, then asks the local model to answer using that evidence. Transaction matching uses local embeddings when available and keyword matching as a fallback. The API checks citation IDs and monetary figures before returning an answer. Users can expand the cited sources. These checks do not guarantee every statement is correct, and the educational guidance is a draft pending human review.

With `--mock`, deterministic fixtures follow the same response shapes and use real imported calculations and evidence IDs. They are clearly marked as demo content. With `--offline`, the record based pages still work and the UI shows the unavailable AI state.

## Verify changes

```bash
python3 -m py_compile python_backend/app.py
.venv/bin/python ai_eval/release_eval.py
cd frontend && npm run build
```

`release_eval.py` uses a temporary database and stubs model output; it does not require Ollama. For actual model evaluation, use `.venv/bin/python ai_eval/evaluate.py --report /tmp/anix-ai-report.json` after starting Ollama and installing the models. See [AI evaluation](ai_eval/README.md) for details.

## Project map

- `frontend/src/` — React UI, API client, and bank-format CSV conversion (`csv.js`)
- `python_backend/app.py` — FastAPI routes, analysis, evidence, AI integration, and mock mode
- `python_backend/sample.csv` — safe sample statement
- `scripts/start.sh`, `scripts/stop.sh` — local development lifecycle
- `scripts/setup-ollama.sh` — optional model setup
- `docs/PRODUCT_SPEC_v1.0.md` — product requirements
- `docs/RELEASE_IMPLEMENTATION.md` — implementation and release checks

The classroom MVP has no account sign-in, bank connection, encryption at rest, or production operations. Keep real financial data on a protected computer; sample data is best for development. The prior H2 database backup is in `data/legacy-h2/` and is not imported automatically.
