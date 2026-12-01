# Roadmap: Race Results App

This is the only roadmap. Requirements live in [product.md](product.md). Status words follow the [status vocabulary](docs/documentation-guide.md#status-vocabulary); only Verified work counts as complete.

## Delivery status

| Item | Status | Evidence |
|---|---|---|
| Documentation and working rules | Implemented (2026-11-30) | This repository |
| Stack choice and app scaffold (ADR 0001) | Planned | |
| First results flow (scope set by OD-1) | Planned | |

## Delivery approach

Small pull requests, each tested and independently verified ([test plan](docs/testing/test-plan.md)). Each phase has an exit gate; a phase is complete only when its gate is Verified.

## Phase 0: Establish the case to build

- **Goal:** decide who the app serves and what the first release does.
- **Work:** answer [OD-1 to OD-3](product.md#open-decisions); fill product.md scope and acceptance criteria; record the stack in ADR 0001.
- **Exit gate:** product.md first-release scope approved by the project owner and ADR 0001 Accepted.

## Phase 1: First usable slice

- **Goal:** one end-to-end results flow working with fake data.
- **Work:** scaffold the app and test tooling, build the first flow from product.md, add Playwright coverage.
- **Exit gate:** the flow's acceptance criteria Verified with fake data, including the accessibility checks.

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
| Users and first-release scope undecided (OD-1) | 2026-11-30 | project owner | All feature work | Before Phase 1 |
| Technology stack not chosen (ADR 0001) | 2026-11-30 | project owner | App scaffold, CI tests | With OD-1 |

## Next actions

1. Answer OD-1 in [product.md](product.md#open-decisions).
2. Choose the stack and record ADR 0001.
3. Scaffold the app with Playwright, then update the agent-pipeline settings and test map.
