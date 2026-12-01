# Product brief: Race Results App

Status: Proposed (2026-11-30). This is the only home for requirements, scope, business rules, and acceptance criteria. Priorities and delivery status live in [roadmap.md](roadmap.md).

## Product decision

An app for publishing and browsing race results. Who it is for and why it is worth building are not decided yet (OD-1).

## Problem

Not yet stated. No evidence has been collected (OD-1).

## Intended outcome

Not yet stated (OD-1).

## Users and jobs

| User | Job to be done | Must be true |
|---|---|---|
| Not yet decided (OD-1) | | |

## Scope of the first release

Not yet defined. Results publishing and results browsing are the working assumption from the project name, not approved scope (OD-1, OD-4).

## Keep the concepts separate

Not yet defined. Add them once the first-release scope is approved.

## Core flows and acceptance criteria

Not yet defined.

## Quality requirements

- **Accessibility:** WCAG 2.2 AA ([ACCESSIBILITY.md](ACCESSIBILITY.md)).
- **Privacy:** collect and publish only the participant data a requirement needs (OD-3).
- **Security, performance, reliability and support:** not yet defined.

## Success measures

Not yet defined (OD-1).

## Out of scope initially

Not yet defined.

## Launch criteria

Not yet defined. At minimum, published results must be checked against the source data, and the privacy rules (OD-3) must be Verified before real participant data is loaded.

## Open decisions

Unanswered questions that affect requirements. Each entry records:

- **Question:**
- **Raised:** <date>, **Owner:** <role or Unassigned>
- **Why it matters:**
- **Provisional assumption:** (provisional, not approved)
- **Can proceed / blocked:**
- **Revisit when:**
- **Resolution:** <decision and date, once answered>

### OD-1: Users, problem and first-release scope

- **Question:** Who publishes and who reads results (organizers, timers, athletes, spectators), which races are covered, and what problem does the first release solve?
- **Raised:** 2026-11-30, **Owner:** project owner
- **Why it matters:** every requirement, flow and success measure depends on it.
- **Provisional assumption:** organizers publish results; athletes and spectators browse them (provisional, not approved).
- **Can proceed / blocked:** documentation can proceed; feature work is blocked.
- **Revisit when:** before Phase 1 starts.

### OD-2: Where results come from

- **Question:** How results get into the app: manual entry, file import (for example CSV from a timing system), or an integration.
- **Raised:** 2026-11-30, **Owner:** project owner
- **Why it matters:** decides the data model, validation rules and the first flow to build.
- **Provisional assumption:** none.
- **Can proceed / blocked:** blocked until OD-1 is answered.
- **Revisit when:** once OD-1 is answered.

### OD-3: Participant personal data

- **Question:** Which participant details are published (name, age group, team, location), whether anyone can opt out or be removed, and how long data is kept.
- **Raised:** 2026-11-30, **Owner:** project owner
- **Why it matters:** results pages are public; publishing more personal data than needed is a privacy risk.
- **Provisional assumption:** publish the minimum needed to identify a result (provisional, not approved).
- **Can proceed / blocked:** blocks loading real data.
- **Revisit when:** before any real results are imported.

### OD-4: License

- **Question:** Which license, if any, the code is published under.
- **Raised:** 2026-11-30, **Owner:** project owner
- **Why it matters:** decides whether outside contributions can be accepted.
- **Provisional assumption:** none; the repository is private.
- **Can proceed / blocked:** can proceed.
- **Revisit when:** before the repository is made public or takes outside contributions.

## Research baseline

Dated sources that support claims in this document. Competitor capabilities, fees, and external rules are unverified unless a dated source is listed here.

- 2026-11-30: [Product and technical spec](docs/product-spec.md) (owner draft). Proposes answers to OD-1 to OD-3, the MVP scope, the data model and the stack; not yet approved.
