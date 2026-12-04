# 0002. Stable row fingerprint for overlap detection

- **Status:** Proposed
- **Date:** 2026-12-04
- **Requirements:** FR-02, FR-03; spec section 7, second open decision

## Context

FR-02 asks Anix to flag rows from different imports that may be the same transaction, without removing them. The specification asks for a fingerprint that "tolerates benign formatting without treating genuinely repeated charges as duplicates".

**What the code does today** (`coverage()` in `python_backend/app.py`): on every analysis request, it groups the selected month's rows in two ways. One key is the posting date, amount, and description (lowercased, with runs of whitespace collapsed). The other is the statement `transaction_id`. A group is flagged when its rows come from more than one import. Nothing is stored. As a result:

- Groups are not paired. If two files each contain the same two coffees, all four rows become one candidate. A third identical purchase in only one file is pulled into the same group.
- Statement IDs are compared without the account. Two different accounts that both number rows `1`, `2`, `3` would produce false matches.
- "Same description" means something different in `recurring()`, which also removes digits and punctuation. The app has two definitions of the same idea.
- Small formatting differences between exports are not tolerated. These include punctuation, trailing reference numbers ("POS 4411"), and descriptions truncated at different lengths.

[`test_data/overlap-statement-a.csv`](../../test_data/overlap-statement-a.csv) and [`-b.csv`](../../test_data/overlap-statement-b.csv) show today's behavior: one pair matches on `transaction_id`, one on normalized description, and a repeated purchase within one file is left alone.

## Options

1. **Keep today's grouping.** There is nothing to build, but the problems above remain, and the result is recalculated on every request.
2. **Store a versioned fingerprint and an occurrence number for each row at import.** The fingerprint is a hash of the normalized account label, posting date, amount in cents, and normalized description. The occurrence number counts identical fingerprints within the same import (1, 2, 3, …). Rows from different imports are candidates when both the fingerprint and the occurrence number match. Matching is therefore one to one, and an extra repeat in a single file stays unflagged. When both rows have a `transaction_id`, they match on account label and `transaction_id` instead.
3. **Fuzzy matching:** a posting date within ±2 days, plus description similarity. This finds more real overlaps, such as pending and posted dates that differ. It also produces more false alarms and is harder to explain.

## Decision

Adopt **option 2**. Keep option 3 as a possible later hint ("similar rows on nearby dates"), separate from overlap flags.

**Fingerprint version 1** normalizes the description by lowercasing it, removing punctuation, removing runs of four or more digits (reference numbers), and collapsing whitespace. It normalizes the account label by lowercasing it and trimming spaces. Store `fingerprint`, `fingerprint_ordinal`, and `fingerprint_version` on `transactions`, with an index on the first two. `recurring()` should use the same description normalizer, so the app has one definition.

## Consequences

- Overlap candidates become pairs that can be explained ("row 3 of file A matches row 7 of file B"). The UI can then let the user dismiss a pair, as FR-02 requires.
- The schema gains three columns. `initialize()` must calculate them for existing rows, as it already does for other added columns. `coverage()` becomes a query instead of an in-memory grouping.
- Removing long digit runs can make "STORE 1234" and "STORE 5678" match when the date and amount are also the same. That is acceptable, because matches are flags, not deletions.
- Changing the rules later means a new `fingerprint_version` and recalculating the fingerprints, not editing stored values in place.
- Tests:
  - The existing overlap fixtures should still produce exactly two candidates.
  - Add a fixture with the same two purchases in both files, and expect two pairs rather than one group of four.
  - Add a fixture where two accounts reuse the same `transaction_id`, and expect no match.

## Open questions

- Should a dismissed overlap be stored per pair, and what happens to the dismissal if either import is deleted?
- Should the occurrence number follow file order or `(date, amount)` order? File order is simpler, but it breaks if a bank reorders rows between exports.
