# Architecture decision records

Each record captures one design decision: the problem, the options considered, the choice, and its consequences. Records are numbered and never renumbered. When a decision changes, write a new record that supersedes the old one instead of rewriting history.

| Record | Decision | Status |
|---|---|---|
| [0001](0001-transfer-and-refund-mapping.md) | Map bank CSV variants to transfers and refunds | Proposed |
| [0002](0002-row-fingerprint.md) | Stable row fingerprint for overlap detection | Proposed |
| [0003](0003-guidance-review-and-ownership.md) | Guidance library review and ownership | Proposed |

These three cover the open implementation decisions in section 7 of the [product specification](../PRODUCT_SPEC_v1.0.md#7-open-implementation-decisions). Each one recommends an option, but none is a decision until the team accepts it.

**Status values:** *Proposed* (under discussion), *Accepted* (agreed; implementation can start), *Rejected*, and *Superseded by NNNN*.

## Template

Copy this into `NNNN-short-title.md`, using the next number:

```markdown
# NNNN. Title

- **Status:** Proposed
- **Date:** YYYY-MM-DD
- **Requirements:** FR-xx

## Context
What problem needs a decision, what the code does today, and the constraints.

## Options
The realistic choices, each with its main advantage and cost.

## Decision
The chosen option, stated so someone can implement it.

## Consequences
What becomes easier or harder, the code and data changes needed, and the tests that show it works.

## Open questions
Anything that still needs an answer before or during implementation.
```
