# Roadmap: Race Results App

This is the only roadmap. Requirements live in [product.md](product.md). Status words follow the [status vocabulary](docs/documentation-guide.md#status-vocabulary); only Verified work counts as complete.

## Delivery status

| Item | Status | Evidence |
|---|---|---|
| Documentation and working rules | Implemented (2026-11-30) | This repository |
| Product brief approved from the spec | Implemented (2026-11-30) | [product.md](product.md) |
| Stack decision | Accepted (2026-11-30) | [ADR 0001](docs/decisions/0001-stack.md) |
| Phase 0 decisions and fixtures | Planned | |
| Timing MVP (Phase 1) | Planned | |
| Series and federation exports (Phase 1.5) | Planned | |
| Computer vision (Phase 2) | Planned | |

## Delivery approach

Small pull requests, each tested and independently verified ([test plan](docs/testing/test-plan.md)). Each phase ends at a gate; the next phase starts only when the gate is Verified. The spec estimates about 18 weeks to a trusted manual product, then computer vision. The spec's roadmap diagram was not carried over, so the phases below are taken from its text.

## Phase 0: Establish the case to build

- **Goal:** settle the questions that shape the build and collect test data.
- **Work:** answer [OD-5 to OD-9](product.md#open-decisions); build fixture data for results engine tests: synthetic races modeled on 2-3 past club events (field sizes, lap counts, statuses and edge cases), with invented riders, teams and times; no real result is copied; shadow a chief judge's workflow.
- **Exit gate:** OD-5 and OD-7 answered and synthetic fixture data committed. Real rider data and real results are never committed.

## Phase 1: Timing MVP

- **Goal:** time one event end to end with manual entry, live results and official sign-off ([first-release scope](product.md#scope-of-the-first-release)).
- **Work (P0):** app scaffold with unit and Playwright tests in CI; events, races and categories; BikeReg CSV import and start lists; results engine with determinism tests; timing console with offline queue and two-timer mode; live public results; official sign-off and audit log; CSV export.
- **Exit gate:** the core flows' acceptance criteria Verified, and the first pilot event timed with the paper backup as the official result and the app's Provisional results matching it ([launch criteria](product.md#launch-criteria)).

## Phase 1.5: Series and federation exports

- **Goal:** series standings and federation exports.
- **Work (P1):** series, points tables, tie-breaks and multipliers; USA Cycling results upload format (format per OD-6).
- **Exit gate:** standings and exports Verified against a past series.

## Phase 2: Computer vision

- **Goal:** cut manual timing work and catch misses, with an official reviewing every proposed result ([CV requirements](product.md#phase-2-computer-vision-requirements-p2)).
- **Work (P2):** slit-scan photo finish first, then bib recognition and the review queue, then rider tracking and lap counting.
- **Exit gate:** the CV success measures in product.md met before CV results are trusted.

If the Berkeley Omnium falls before Phase 1.5, run it on the Timing MVP with a paper backup and move series and exports later.

## Priority definitions

- **P0:** required for the phase's exit gate.
- **P1:** expected in the phase; may slip with an owner decision.
- **P2:** later, only from observed demand.

## Responsibilities

| Role | Owns |
|---|---|
| project owner | Scope, priorities, approvals |
| Author (person or agent) | Building a change and its tests |
| Independent verifier | Reviewing and verifying a change it did not write |

## Critical risks and decision points

Open blockers and decisions about priority or delivery, recorded with date, owner, why it matters, what can proceed, and when to revisit (format as in [product.md open decisions](product.md#open-decisions)).

| Risk or decision | Raised | Owner | Blocks | Revisit |
|---|---|---|---|---|
| Wrong results published publicly | 2026-11-30 | project owner | Trust with promoters | Mitigate with provisional labels, official sign-off, two-timer mode and a paper backup for the first 5 events |
| No connectivity at the venue | 2026-11-30 | project owner | Live timing | Offline-first console; live results catch up after sync |
| Device clock drift | 2026-11-30 | project owner | Correct times, especially time trials | Clock sync at race start; offset stored per crossing |
| Officials won't adopt it | 2026-11-30 | project owner | Use beyond the club | Design with a chief judge (OD-7) |
| Liability for results disputes | 2026-11-30 | project owner | Public launch | Terms of service: promoter and officials own the official result |
| CV privacy (filming riders) | 2026-11-30 | project owner | Phase 2 | Signage, 30-day video retention, waiver language, no face recognition |
| Scope creep into registration and payments | 2026-11-30 | project owner | MVP pace | Import from BikeReg; revisit once results are solid |
| Club tool or product undecided (OD-5) | 2026-11-30 | project owner | Tenancy and pricing | Before the data model is implemented |

## Next actions

1. Answer OD-5 to OD-9 in [product.md](product.md#open-decisions).
2. Build synthetic fixture races modeled on 2-3 past club races.
3. Book time with a chief judge and shadow their workflow.
4. Scaffold the app per [ADR 0001](docs/decisions/0001-stack.md), then update the agent-pipeline settings and test map.
