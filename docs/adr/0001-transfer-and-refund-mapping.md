# 0001. Map bank CSV variants to transfers and refunds

- **Status:** Proposed
- **Date:** 2026-12-04
- **Requirements:** FR-01, FR-05; spec section 7, first open decision

## Context

FR-05 keeps transfers out of income and spending. It shows refunds as offsets only when their type is explicit, and keeps rows of unknown type visible as unclassified. Anix's CSV contract has an optional `transaction_type` column (`income`, `expense`, `transfer`, `refund`, or `unknown`). Real bank exports rarely use those words.

**What the code does today** (`analysis()` in `python_backend/app.py`): an explicit `transaction_type` always wins. A row without one is treated as a transfer if its category is Savings, as income if it is positive, and as an expense if it is negative. The category comes from the CSV or, when blank, from the description rules (`RULES`). So for untyped rows, keyword inference already affects the totals:

- *Emergency fund transfer* becomes a Savings transfer, because the rule matches "emergency fund".
- A positive *Transfer from savings* becomes income, which overstates income.
- A positive *Store refund* also becomes income, not a refund.
- A refund with a negative amount, such as a reversal, is in no total at all, although it still counts as a row.

[`test_data/mixed-types.csv`](../../test_data/mixed-types.csv) shows each of these cases.

**Bank exports differ in several ways:**

- Some use one signed amount column; others use separate debit and credit columns.
- Type codes vary (`DEBIT`, `CREDIT`, `ACH`, `XFER`, `CHECK`), when there is a type column at all.
- Negative amounts are sometimes written in parentheses (rejected today; see [`test_data/invalid/amount-parentheses.csv`](../../test_data/invalid/amount-parentheses.csv)).
- Transfer and refund descriptions vary: "ONLINE TRANSFER TO SAV", "RETURN", "REVERSAL", "PAYMENT THANK YOU".

## Options

1. **Infer types from description keywords on the server.** This needs no work from the user. But it is wrong in ways that are hard to notice: "Transfer Station Cafe" or "Return Books" would leave spending. It also contradicts FR-05, which allows refund offsets only when the type is explicit.
2. **Keep the server explicit-only, and convert bank formats before import.** A converter applies a per-bank *mapping profile*. The profile names the date, description, and amount columns (or the debit and credit columns), and maps the bank's type codes to Anix types. Anything unmapped becomes `unknown`. Totals change only through a mapping the user can read.
3. **Option 2, plus suggested types in the app.** Untyped rows that look like transfers or refunds get a suggestion, as categories do today with `POST /api/labels/suggest`. A suggestion changes totals only when the user accepts it.

## Decision

Adopt **option 2** now, and leave **option 3** for a later release.

1. The server keeps applying `transaction_type` only when it is explicit. Untyped rows keep today's sign and category fallback, and the UI says that classification is an assumption.
2. Add a converter, for example `scripts/convert_csv.py --profile <name> export.csv`, that writes Anix's CSV format. Profiles are small JSON files in the repository. A profile can map type codes to `transfer` or `refund`, but never description keywords to a type unless the user switches that on explicitly.
3. Count negative refund rows as unclassified, which matches how sign mismatches are already handled, so that no imported row is missing from every total.

## Consequences

- Totals change only through an explicit, reviewable mapping, so the "recorded net cash flow" figure stays explainable.
- The server stays simple; the variety of bank formats lives in profiles, not in `parse_csv()`.
- Users of an unsupported bank still need to edit their file or write a profile. Untyped files stay approximate: income can include transfers in and refunds. The UI must keep saying so.
- Change 3 needs a one-line change to the `unclassified` sum in `analysis()`, plus a test.
- The tests import a converted file and compare its totals with the expected values in [`test_data/README.md`](../../test_data/README.md). They should also cover a debit and credit column pair, parenthesized negatives, and an unmapped type code becoming `unknown`.

## Open questions

- Which banks' exports do testers use? Start with profiles for those.
- Should positive rows in the Savings category without a type become transfers, so they match the negative side?
- Should the converter be a script, or a step in the import dialog?
