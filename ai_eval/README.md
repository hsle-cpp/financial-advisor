# AI evaluation

There are two different checks:

- **Deterministic release checks:** `.venv/bin/python ai_eval/release_eval.py` uses a temporary SQLite database and stubbed model output. It covers periods, overlaps, corrections, evidence, abstention, fallback, consent, and deletion. Ollama is not required.
- **Real model evaluation:** `.venv/bin/python ai_eval/evaluate.py --report /tmp/anix-ai-report.json` starts an isolated API with a temporary database and sends synthetic questions to local Ollama. Install `gemma4:12b` with `./scripts/setup-ollama.sh` first. It measures retrieval evidence, citation relevance, abstention, and other configured gates.

Run both from the repository root after `./scripts/start.sh` has installed dependencies. The evaluators do not use `data/anix-dev.sqlite3` or `data/anix-python.sqlite3`.

`./scripts/start.sh --mock` is for UI development. Its deterministic demo answers are **not** model evaluation results. For repeated real model runs, pass `--runs 3`; pass `--include-prose` to include generated synthetic answers in the report. Historical reports in this directory were generated against the prior Java/H2 implementation and are not measurements of the current app.
