# Roadmap: Race Results App

This is the only roadmap. Requirements live in [product.md](product.md). Status words follow the [status vocabulary](docs/documentation-guide.md#status-vocabulary); only Verified work counts as complete.

## Delivery status

| Item | Status | Evidence |
|---|---|---|
| Documentation and working rules | Implemented (2026-11-30) | This repository |
| Product brief approved from the spec | Implemented (2026-11-30) | [product.md](product.md) |
| Stack decision | Accepted (2026-11-30) | [ADR 0001](docs/decisions/0001-stack.md) |
| Phase 0 club scope and synthetic fixtures | Verified | [Scope PR](https://github.com/kchan1028/race-results-app/pull/7) and [fixture PR](https://github.com/kchan1028/race-results-app/pull/8) |
| Phase 0 chief judge and workflow | Blocked | [OD-7](product.md#od-7-chief-judge-design-partner) and the [console gate](#phase-0-establish-the-case-to-build) |
| Timing MVP (Phase 1) | Planned | |
| Series and federation exports (Phase 1.5) | Planned | |
| Computer vision (Phase 2) | Planned | |

## Delivery approach

Small pull requests, each tested and independently verified ([test plan](docs/testing/test-plan.md)). Each phase ends at a gate. Phase 0 has separate gates for schema and engine work and for console work. The spec estimates about 18 weeks to a trusted manual product, then computer vision. The spec's roadmap diagram was not carried over, so the phases below are taken from its text.

## Phase 0: Establish the case to build

- **Goal:** settle the questions that shape the build and collect test data.
- **Work:** record the approved club scope ([OD-5](product.md#od-5-club-tool-or-product)), add synthetic road and criterium fixtures, and observe the chief judge’s race workflow. Track federation exports, staffing and the public name and domain under [open decisions](product.md#open-decisions).
- **Schema and engine gate:** verify the club scope and commit synthetic fixtures before schema work. Confirm the road group gap rule before engine work. Both can proceed while OD-7 is open.
- **Console gate:** name the chief judge design partner and agree a shadowing date. The club decision-maker must identify the job the app should take over and agree a volunteer effort budget. Run a staged finish to measure reconstruction work. Stop after the engine if the job or budget is missing or the staged finish exceeds the budget. [Approved sequencing and stop point](docs/designs/club-mvp-shadow-mode.md#e7-club-decision-check-before-the-full-build).

## Phase 1: Timing MVP

- **Goal:** privately time selected Berkeley Omnium waves alongside OnTheDay. [First-release scope](product.md#scope-of-the-first-release).
- **Work (P0):** scaffold the app and CI, build the race data model and results engine, then follow the console gate. Build offline timing, sign-in and privacy controls, rider import, manual rulings and the frozen-results comparison. Rehearse before the Omnium.
- **Exit gate:** verify the Omnium shadow run against the [approved comparison criteria](docs/designs/club-mvp-shadow-mode.md#success-criteria). OnTheDay remains official.

## Phase 1.5: Series and federation exports

- **Goal:** series standings and federation exports.
- **Work (P1):** deliver the [features deferred from Phase 1](product.md#scope-of-the-first-release), series standings and federation exports. Confirm the USA Cycling upload format under OD-6.
- **Exit gate:** standings and exports Verified against a past series.

## Phase 2: Computer vision

- **Goal:** cut manual timing work and catch misses, with an official reviewing every proposed result ([CV requirements](product.md#phase-2-computer-vision-requirements-p2)).
- **Work (P2):** slit-scan photo finish first, then bib recognition and the review queue, then rider tracking and lap counting.
- **Exit gate:** the CV success measures in product.md met before CV results are trusted.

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
| Wrong results published publicly | 2026-11-30 | project owner | Trust with promoters | Keep Phase 1 results private. Require the public pilot and sign-off controls before public use. |
| No connectivity at the venue | 2026-11-30 | project owner | Live timing | Offline-first console; live results catch up after sync |
| Device clock drift | 2026-11-30 | project owner | Correct times, especially time trials | Clock sync at race start; offset stored per crossing |
| Officials won't adopt it | 2026-11-30 | project owner | Use beyond the club | Design with a chief judge (OD-7) |
| Liability for results disputes | 2026-11-30 | project owner | Public launch | Terms of service: promoter and officials own the official result |
| CV privacy (filming riders) | 2026-11-30 | project owner | Phase 2 | Signage, 30-day video retention, waiver language, no face recognition |
| Scope creep into registration and payments | 2026-11-30 | project owner | MVP pace | Import from BikeReg; revisit once results are solid |
| Club workflow and volunteer budget | 2026-11-30 | project owner | Console work | Confirm with the club decision-maker and measure effort in a staged finish |

## Next actions

1. Name the chief judge and arrange the workflow observation. Confirm the club job and volunteer budget.
2. Scaffold the app and schema per [ADR 0001](docs/decisions/0001-stack.md). Update the verification settings and test map.
3. Confirm the Omnium group gap rule before building the road engine.
