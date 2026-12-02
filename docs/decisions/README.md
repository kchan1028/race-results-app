# Architecture decision records

An architecture decision record (ADR) records one significant decision, the options considered, and its consequences. One file per decision.

## When to write an ADR

Before a choice that is expensive to reverse or affects several parts of the system: the stack, data store, hosting, authentication, a provider, or an integration pattern.

## Process

1. Copy the template below to `NNNN-short-title.md` with the next number.
2. Open it as **Proposed** in a pull request and discuss it.
3. Mark it **Accepted** or **Rejected** with the date and the deciding role.
4. Never edit an accepted decision. Write a new ADR that supersedes it, and mark the old one **Superseded by NNNN**.

## Template

```markdown
# NNNN. <Decision title>

Status: Proposed | Accepted | Rejected | Superseded by NNNN (<date>, <deciding role>)

## Context
<the problem, constraints, and requirements it serves, linked to product.md>

## Options considered
### Option A
<description, benefits, costs, risks>
### Option B
...

## Decision
<the choice and the main reasons>

## Consequences
<what becomes easier, harder, and what must now be done>
```

## Index

| ADR | Title | Status |
|---|---|---|
| [0001](0001-stack.md) | Technology stack | Accepted (2026-11-30) |
| [0002](0002-results-from-crossings.md) | Compute results from stored crossings | Accepted (2026-11-30) |
| [0003](0003-freeze-shadow-results-on-server.md) | Freeze shadow results on the server | Accepted (2026-11-30) |

## Decision backlog

Decisions that need an ADR before the work that depends on them:

- Tenancy model (single club or multi-tenant), after [OD-5](../../product.md#od-5-club-tool-or-product).
