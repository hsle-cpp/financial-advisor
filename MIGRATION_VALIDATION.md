# Python and React migration validation

Validated locally on 2026-11-29 with the bundled synthetic statements and local Ollama `gemma4:12b`:

- Python syntax compilation and Vite production build passed.
- Browser dev server served the React HTML and proxied `/api/state` to FastAPI.
- API smoke flow passed: consent, sample import, duplicate import, invalid CSV rejection, category edit, goal update, reminders, and data deletion.
- Spending-focused guided review completed with an approved deterministic action.
- Full monthly guided review completed with five evidence-cited sections.
- Ask Anix answered a spending question with cited evidence and declined an unsupported balance question.
- `ai_eval/evaluate.py` passed all configured synthetic gates in an isolated temporary SQLite database: label accuracy, model suggestion accuracy, unique labels, citation relevance, retrieval evidence, original prose, abstention, recurring precision, exact evidence, model-call success, and API error freedom each scored 1.0 in that run.

Automated browser interaction was unavailable in this session, so the rendered UI was not visually verified. The older H2 database was backed up to `data/legacy-h2/anix.mv.db` and verified by SHA-256 before the legacy backend was removed. Its records were not migrated into SQLite. Historical reports in `ai_eval/` describe the previous Java implementation; the scores above are from the new Python implementation.
