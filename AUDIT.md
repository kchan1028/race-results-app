# Audit findings

Public-safe register of audit findings, their coverage, and closure evidence. Requirements stay in [product.md](product.md), priorities in [roadmap.md](roadmap.md), and individual defects in GitHub issues. Security weaknesses are never recorded here; they are reported privately ([SECURITY.md](SECURITY.md)).

## Current audit

None yet (2026-11-30).

## How findings are recorded

- **IDs are stable.** `AUD-` for an observed defect, `GAP-` for a documented readiness gap. Never reused or renumbered; a wrong finding is marked Invalidated, not deleted.
- **Severity:** Critical (wrong placings or times published, or participant personal data exposed), High (wrong result in published results (placings and times), personal data, or permissions), Medium (wrong result with a workaround), Low (cosmetic, documentation, or maintenance).
- **Launch impact:** Blocks launch, Before pilot, or None.
- **Owner:** a named role, or Unassigned.
- **Status:** Open, Fixed (pending verification), Closed, Accepted risk (a dated owner decision), or Invalidated.

### Closure rule

A finding is Closed only with verification evidence that someone other than the author ran or reviewed, linked in the Closure evidence column. Merging a fix moves it to Fixed (pending verification).

## Observed defects

| ID | Finding | Severity | Launch impact | Owner | Status | Closure evidence |
|---|---|---|---|---|---|---|

## Documented readiness gaps

| ID | Gap | Severity | Launch impact | Owner | Status | Closure evidence |
|---|---|---|---|---|---|---|

## Not assessed

The local app scaffold has not undergone a launch audit. See the roadmap for planned timing and role work.
