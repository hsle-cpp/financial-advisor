# Implementation and execution notes

The classroom implementation uses Spring Boot, file-backed H2, Expo, and local Ollama `gemma4:12b`. Live requests use `OllamaReviewModel`; tests inject `ReviewModel` stubs. Retrieval is structured RAG over a transactionally captured aggregate snapshot, not semantic search over raw transactions. The model adaptively selects approved retrieval commands. No embeddings or vector store are required.

`ReviewService` owns idempotency, the asynchronous worker, command validation, evidence eligibility, approved rendering, lifecycle gates, and persisted artifacts. `AnixStore` increments source revisions and deletes linked reviews. All source gates and publication lock the settings row; inference executes outside transactions. Existing databases receive additive schema migrations on startup. This remains single-profile demo scope; pilot authentication and tenant isolation are not implemented.

Artifacts retain cited metric IDs, covered periods, coverage notes, source revisions on the run, and calculation, prompt, strategy, and model versions. Raw model prose is never rendered or logged. The adapter uses the [Ollama chat API](https://docs.ollama.com/api/chat) with a JSON schema, 8K context, bounded output, no thinking, and the remaining run deadline. The official [model listing](https://ollama.com/library/gemma4:12b) identifies the available model and Apache 2.0 license.

## Automated verification

Executed on the workspace M4 Pro / 24 GB Mac, Java 25, Ollama 0.40.16:

- `mvn -f backend/pom.xml package`: passes ten tests against isolated H2 databases and an HTTP adapter fixture.
- Sample comparison: September $2,346.93; October $2,734.78; increase $387.85.
- Configured goal: target $1,500, saved $900, remaining $600.
- Missing comparison and unconfigured goal fallback with coverage notes.
- Unknown/disallowed/repeated lookups and unobserved evidence rejected.
- Idempotency replay/conflict, missing consent/analysis, expiration and restart interruption.
- Withdrawal, source edits and deletion during paused inference suppress obsolete publication.
- Captured prompts omit synthetic merchant text and goal names.
- `npx expo export --platform web`: passes.
- CORS preflight accepts `Content-Type` and `Idempotency-Key` from the frontend origin.

Browser interaction/visual QA could not run: the browser access host was unavailable. FE-TC-08–10 need manual verification in Insights. Existing scripted chat is preserved. Pilot isolation BE-TC-13 is not applicable to this unauthenticated classroom scope.

## Local setup

Run `./scripts/setup-ollama.sh`, start the backend/frontend per the root README, import sample data, then open Insights. The frontend calls Spring Boot; Spring Boot calls local Ollama. Rewarm after model eviction if cold reviews exceed 20 seconds. Use only synthetic data for classroom verification.

## Live Ollama results

Installed `gemma4:12b`, local manifest ID `c7597fc90b86`, 7.7 GB. `ollama ps` reports 100% GPU, MLX runner, 8192 context on this Mac. Warmed via `/api/chat` with an empty message list.

Direct Spring Boot → Ollama runs against an isolated in-memory H2 database completed:

| Scenario | Result | Wall time |
|---|---|---|
| Sample Spending | REVIEW_CHANGE, $387.85 increase | 1.58 s |
| Configured Savings Goal | REVIEW_GOAL, $600 remaining | 1.30 s |
| October-only Spending | REVIEW_CATEGORY, $20 Dining; missing comparison note | 1.82 s |
| Unconfigured Savings Goal | REVIEW_CATEGORY, $20 Dining; missing goal note | 1.81 s |

Two initial live attempts returned INVALID_OUTPUT; the server published no action. Subsequent runs completed, including both fallback paths. These are observed warm-run timings, not a guarantee of model reliability or cold-start latency. Model output remains validated on every request. Test servers were stopped afterward; the installed model remains available through Ollama. No existing demo database was used for these checks.

## Repeated-lookup fix (prompt version 2)

The initial schema permitted previously used lookups. A live synthetic goal fallback reproduced GOAL_PROGRESS → CATEGORY_TOTALS → CATEGORY_TOTALS, which the backend correctly rejected. The adapter now receives a per-turn allowlist from the orchestrator. Gemma selects a schema-constrained choice key; the server resolves it to an exact approved command. Used tools are excluded, finish choices include only eligible observed evidence, and supported actions end further retrieval. Independent validation remains in place for adapters that violate the allowlist.

INVALID_OUTPUT artifacts now preserve redacted reason codes (REPEATED_LOOKUP, COMMAND_NOT_ALLOWED, UNSUPPORTED_ACTION_OR_EVIDENCE, INVALID_COMMAND_FORMAT, TURN_LIMIT). No raw prompts or model replies are persisted. Existing rejected runs remain rejected; start a new review.

Verification: 15 deterministic tests pass. Eight additional live Ollama checks pass: three Spending runs, three unconfigured-goal fallback runs, a configured goal, and an October-only spending fallback. Run the opt-in live check with `ANIX_LIVE_OLLAMA_TEST=true mvn -f backend/pom.xml -Dtest=LiveReviewTest#liveModesAndFallbacks test`. It uses isolated synthetic H2 data and requires the installed model.

## Comprehensive monthly RAG

`MONTHLY` extends the review API with a five-section generated review. `MonthlyReview` retrieves bounded evidence documents from the same revisioned snapshot: cash flow, categories, adjacent comparison and category deltas, configured goal, and coverage. `OllamaReviewModel.monthly` generates structured qualitative prose and evidence IDs; the server requires all sections, known citations, the matching section citation, bounded text, and no numeric/symbol monetary prose. The UI shows deterministic evidence amounts next to each cited section. Semantic correctness of prose is not guaranteed by these structural checks.

No separate vector index is maintained: queries retrieve fresh aggregates from local H2 for each run. No personal data training occurs. Raw merchant descriptions, filenames and goal names remain out of model prompts. Generated artifacts follow the existing consent, deletion and revision gates. MONTHLY uses a 90-second queue-inclusive deadline. The local setup status route checks Ollama availability and whether the exact model tag is installed. The backend rejects remote model endpoints and listens on loopback by default.

Comprehensive-review verification: backend package/tests and Expo web export pass. Two opt-in live tests completed full reviews with Gemma: the bundled sample and a fresh November-only import with a user-saved goal. The fresh installation scenario confirmed November evidence, $1,350 net cash flow, and no sample or merchant-text leakage. Validation tests cover invented citations, numeric prose rejection, missing months, consent gating, and remote endpoint rejection. Browser visual QA remains unverified because browser access was unavailable in this session. The app was restarted with the new implementation; local setup reports READY.
