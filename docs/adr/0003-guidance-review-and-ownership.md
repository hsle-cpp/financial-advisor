# 0003. Guidance library review and ownership

- **Status:** Proposed
- **Date:** 2026-12-04
- **Requirements:** FR-08, FR-09; spec section 7, third open decision

## Context

FR-08 requires a local library of financial-education entries that a person has reviewed. Each entry has a reviewer and review date, a release pins one library version, and updates need review and regression checks. The specification says to approve the first entries and name an update owner before generated educational suggestions are enabled.

**What exists today:**

- [`python_backend/guidance.json`](../../python_backend/guidance.json) is version `1.0` and has three entries: `budgeting-basics`, `saving-basics`, and `debt-basics`. Each has `review_status: "draft"`, `reviewer: null`, and `reviewed_at: null`.
- [The release notes](../RELEASE_IMPLEMENTATION.md) say not to mark entries reviewed until a reviewer, a date, and an approval process are recorded. The UI and the guidance answers say the content is a draft.
- Citations include the version, as in `guidance:budgeting-basics@1.0`, and each guided review stores the version it used.
- The evidence lookup only knows the current version. After a version change, an old citation returns 404 instead of the old text, and an old review is not marked stale.
- `ai_eval/release_eval.py` checks that the guidance version is exactly `"1.0"`.

## Options

1. **Keep the entries as drafts.** This is honest, but the reviewed-library requirement stays unmet and the release gate stays open.
2. **Team self-review.** Any teammate other than the author approves an entry. It is fast, but nobody on the team is necessarily qualified to judge financial-education content.
3. **A named owner plus an independent reviewer.** One team member owns the library. A reviewer with relevant background approves each entry against a written checklist. That could be the course instructor, a TA, or a campus financial-literacy office.

## Decision

Adopt **option 3**.

1. **Ownership.** One named team member owns `guidance.json`. They maintain the entries and the version, and make sure every change is reviewed. Record the owner's name in this document once the team agrees.
2. **Review checklist.** For each entry, the reviewer confirms that:
   - The entry is factually accurate.
   - It is educational only: no personalized amounts, and no investment, tax, legal, or insurance recommendations.
   - `limitations` says what the entry cannot establish.
   - It never presents recorded transactions as a balance or as verified savings.
   - It is written in plain language.
3. **Record the approval.** Set `reviewer`, `reviewed_at` (an ISO date), and `review_status: "approved"` on the entry, and add a line to a changelog at the end of this document. Until every entry is approved, keep the draft notices in the UI.
4. **Versioning.** Any text change increases the library version (`1.0` to `1.1`). Removing or renaming an entry ID, which breaks old citations, increases the major version (`2.0`). Guided reviews that cite an older version should be reported as `STALE`, the same as for a revision change.
5. **Regression checks before merging.** Run `release_eval.py`, updating its version check as part of the same change. Run `ai_eval/evaluate.py` against the local model, and ask the three education questions (budgeting, saving, debt) in the app.

## Consequences

- The FR-08 release gate can close once the first three entries are approved.
- Content changes take longer, because each one needs a reviewer. That is intended.
- The code needs two small changes: `get_review()` should compare the stored guidance version with the current one, and `release_eval.py` should read the expected version from `guidance.json` instead of hard-coding it.
- Old citations still return 404 after a version change. Keeping old versions available is out of scope until someone needs it.

## Open questions

- Who is the owner, and who is qualified to review?
- Should entries cite outside sources, such as consumer-finance education materials, so reviewers can check them?

## Changelog

| Version | Date | Change | Reviewer |
|---|---|---|---|
| 1.0 | — | Three draft entries | Not reviewed |
