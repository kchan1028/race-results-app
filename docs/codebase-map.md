# Codebase map

<!-- codebase-map: commit=70800d0b429d date=2026-12-01 -->

Where to start reading for a change, which tests cover each area, and constraints that are easy to miss. It is navigation: open the files it names and check the current code before changing anything. Design is in [architecture.md](architecture.md); rules are in the [coding guide](coding-guide.md).

When a change makes an entry untrue, fix it in the same pull request. If this map and the code disagree, the code wins.

## How the pieces fit

No application code yet. The repository contains planning documents, CI workflows, a documentation link checker and synthetic race fixtures.

## By task area

| Area | Start here | Shared rules | Tests |
|---|---|---|---|
| Synthetic races | [Fixture module](../tests/fixtures/synthetic-races.mjs) | [Results rules](../product.md#results-rules) | [Fixture integrity tests](../tests/fixtures/synthetic-races.test.mjs) |
| Documentation links | `scripts/check-doc-links.mjs` | | `.github/workflows/docs.yml` |

## Constraints that are easy to miss

- The agent instructions are local and untracked. The shipping script reads its settings from the main checkout.

## Tests and commands

See the [test plan](testing/test-plan.md#commands).
