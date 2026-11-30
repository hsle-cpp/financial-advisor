# Local RAG validation — 2026-11-25

This check covers the expanded Ask Anix path: Java/H2 retrieves aggregate facts and up to five transaction facts; local `nomic-embed-text` and lexical matching rank merchant evidence; local `gemma4:12b` generates cited answers. Java rejects citations outside the retrieved set and unsupported numeric claims. No personal statement was imported.

## Results

| Check | Observed result |
| --- | --- |
| Backend package and unit tests | Passed, including semantic and lexical retrieval, exact cited amounts, and false amount rejection |
| Synthetic labels | 10/10 final labels, including 9/9 Gemma suggestions, across 8 distinct merchants in each run |
| Merchant evidence | 2/2 transaction retrieval cases in each run |
| Supported questions | 7/7 relevant citations in each run |
| Unsupported questions | 6/6 abstentions in each run |
| Exact aggregate evidence | 6/6 expected amount strings in each run |
| Generated prose | 7/7, 6/7, and 7/7 answers passed through without fallback across three runs at temperature 0.2 |
| Repeated end-to-end gate | 2/3 isolated runs passed every gate; [machine report](validation_report.json) |
| Response latency | A preceding passing run had a 2.3 s median and 5.7 s maximum over 13 questions; the three-run report did not aggregate latency |

The middle run failed only the `prose_original_rate >= 0.95` gate. With seven supported questions, this gate requires all seven original answers. Across all runs, original prose appeared in 20/21 supported answers. The server returned its safe fallback for one answer. This is a usefulness failure, not evidence that an unsupported amount reached the user. The live eval does not verify every narrative assertion, so human review remains required.

An older 8192-context, 300-token, 20-second configuration produced original prose for 6/7 supported questions in one isolated run; see [baseline report](baseline_report.json). A 16384-context, 600-token, 35-second configuration produced 7/7 in one isolated run at temperature zero. One run per configuration is too small to attribute the difference to inference budget.

## Limits before real-statement use

- The fixture was used during implementation and is too small to estimate performance on unfamiliar merchants or households. Build a held-out set split by household and merchant before a user trial.
- This work adds local hybrid retrieval and a longer answer budget. It does not fine-tune Gemma. PyTorch and PEFT are not installed in this environment, and the available nine model-label examples are not suitable training data.
- A cited document can still be misinterpreted. Review generated prose, test prompt injection in merchant descriptions, and add claim-level human scoring before relying on the assistant for consequential decisions.
- The app has no account authentication or H2 encryption at rest. Local inference avoids sending statements to an external model, but it does not protect records on an unprotected device.
