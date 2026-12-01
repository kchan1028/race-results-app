# 0002. Compute results from stored crossings

Status: Accepted (2026-11-30, project owner)

## Context

Timers correct finishes during and after a race, officials need an audit trail, and computer vision will later add crossings that an official must accept ([product.md](../../product.md#data-model-requirements)).

## Options considered

### Option A: Store places and times directly

- **Benefits:** simple reads.
- **Costs and risks:** every correction rewrites places by hand; the history of how a result was reached is lost; CV would need a separate path.

### Option B: Store raw crossings and compute results

- **Benefits:** any correction recalculates everything; the audit trail stays intact; manual, CV and chip crossings share one table, and the engine only cares whether a crossing is accepted.
- **Costs and risks:** results must be computed on read or cached, and the engine must be deterministic.

## Decision

Option B. Crossings are append-only (an edit creates a new version) and carry a source and a state (proposed, accepted, rejected). Only accepted crossings count, and only the latest version of each; a deletion is a version marked deleted. Manual crossings from the primary timer are accepted when recorded. Proposed `cv` crossings are accepted only by an official through the review queue, or, in Phase 2, by the CV auto-accept rule for high-confidence reads ([product.md](../../product.md#phase-2-computer-vision-requirements-p2)); timers cannot accept them. Auto-accepted crossings are logged as such, results stay Provisional, and the official reviews them before sign-off. Manual place or time changes are result overrides with a reason.

## Consequences

- The results engine must be deterministic and is unit-tested with fixture races.
- Nothing is hard-deleted after an event goes Provisional.
- Phase 2 plugs in by writing proposed `cv` crossings, without a rewrite.
