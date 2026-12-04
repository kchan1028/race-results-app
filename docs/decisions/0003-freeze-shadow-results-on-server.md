# 0003. Freeze shadow results on the server

Status: Accepted (2026-11-30, project owner). Snapshot storage is implemented. The freeze route is Planned.

Each freeze copies the scoring roster into its snapshot. That copy preserves the entry ID, rider ID, category ID and bib used at freeze.

## Context

The private trial compares the club’s manual result with OnTheDay. Officials freeze the shadow result before entering or importing the official results. A correction after that point must leave the original comparison reproducible. The [architecture review](../designs/club-mvp-shadow-mode.md#architecture-review-independent-architecture-reviewer-2026-11-30) approved a server route for this operation.

## Options considered

### Freeze in the browser

The browser could compute results and submit a snapshot. The server would have to independently verify what the browser included, especially when a phone still has crossings queued or is running an older engine.

### Freeze in one server transaction

The server can authorize the caller, read the inputs and evaluate readiness against the same database state. This adds a server route and a transaction, and gives the comparison a record it can reproduce.

## Decision

An official assigned to the event requests a freeze through a server route. In one transaction, the server reads the inputs, checks readiness, computes results with the current engine, and records the snapshot and its input versions. Clients have no direct snapshot insert permission.

Only a snapshot frozen before official results were loaded can establish agreement or disagreement. If evidence from a recording phone is missing, the server may freeze the result with a comparison marked Unverified. Later evidence can explain or verify completeness without rewriting the frozen inputs.

## Consequences

- Routine crossing sync continues through the database with row-level access. The server freeze route is specific to snapshots.
- The snapshot must identify the gun time, crossing and ruling versions, confirmation, engine, and any other inputs used to calculate the result. Places follow [ADR 0002](0002-results-from-crossings.md).
- Verify authorization, readiness, and repeatable results when a ruling or crossing changes after freeze.

## Roster preservation

The project owner chose a roster copy over separate version history for live entries. Each snapshot can replay against the entry values used at freeze even after an organizer fixes a bib or changes a category. Inserting a snapshot copies the roster. The freeze route must read its scoring inputs and insert the snapshot in the same transaction and database view. [Snapshot migration](../../supabase/migrations/20261204134000_result_snapshots.sql)
