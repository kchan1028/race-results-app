# Architecture

Status: Accepted in part (2026-11-30): the stack ([ADR 0001](decisions/0001-stack.md)) and results from crossings ([ADR 0002](decisions/0002-results-from-crossings.md)) are accepted; the rest is Proposed. Requirements are in [product.md](../product.md); decisions are in [decisions/](decisions/README.md).

## What exists today (implemented)

The Next.js scaffold serves the local home route. CI runs typechecking, fixture integrity checks, the disposable schema tests, the Playwright suite, the production timing rehearsal and documentation link checks. The [race roster schema](data-model.md) defines event days, waves and entries. The [ruling history](data-model.md#entry-rulings) stores rider exceptions and the evidence behind them. [Crossing history](data-model.md#crossing-history) preserves versions and deletion markers. The [timing console](../src/app/time/timing-console.tsx) is Implemented: signed-in timers record crossings offline, and queued crossings sync on reconnect.

For the private trial, [ADR 0003](decisions/0003-freeze-shadow-results-on-server.md) defines how the server freezes results before the official comparison.

The [race readiness function](../src/shared/engine/race-readiness.ts) uses wave review facts to determine whether the checklist allows freezing. It reports live device completeness separately. The [private wave query](data-model.md#wave-wrap-up-evidence) supplies gun time, lap confirmation and device evidence. The freeze route combines these facts with review and snapshot state before calling the readiness function. The [snapshot table](data-model.md#frozen-result-snapshots) stores roster and device evidence. The [freeze route](../src/app/api/waves/[raceId]/freeze/route.ts) requires a signed-in official assigned to the event.

The browser’s [timing outbox](codebase-map.md) stores crossings and device events in IndexedDB. It reports a save after the write transaction completes and keeps writes in capture order. When the browser queues an original manual capture, it saves the device sequence in the payload and keeps a record of the capture after acknowledgment. Those records supply the count and last sequence when the browser queues a device finish report.

The [Supabase sender](../src/client/outbox/supabase.ts) maps queued writes to database rows and asks Supabase to skip a write already stored with the same client ID, wave, device and writer. A client ID reused elsewhere fails, so the write stays queued. The sync routine removes a write only after acknowledgment. The database accepts these writes only from the bound timer ([timing-write policies](data-model.md#timing-device-bindings)). The [signed-in sync starter](../src/client/outbox/signed-in.ts) sends the queue when a timer signs in, when the device comes back online, and when the console asks. It holds writes while signed out or offline, and sends only the signed-in timer's writes. Another timer's writes on the same device wait until that timer signs in again. Staff sign in at `/sign-in` with an emailed one-time code. The timing console starts the sync when it opens and shows Retry sync if sending pauses.

The server freeze client runs its callback on one PostgreSQL connection at serializable isolation. It rolls back on failure. The freeze route uses this transaction for authorization, input reads, readiness checks and the snapshot insert. [Freeze decision](decisions/0003-freeze-shadow-results-on-server.md)

The private criterium freeze endpoint verifies the staff session and event assignment. An official previews the results and confirms the corresponding input revision. In one serializable transaction, the endpoint checks readiness, calculates placements and saves the snapshot. Reopening a snapshot uses its roster, device windows and input versions. [Freeze decision](decisions/0003-freeze-shadow-results-on-server.md)

## Constraints from the product brief

- Live results in under 3 s, 2,000 concurrent spectators per event page ([quality requirements](../product.md#quality-requirements)).
- Offline recording for 2+ hours without loss or duplicates ([quality requirements](../product.md#quality-requirements)).
- Append-only crossings and an audit log after Provisional ([data model requirements](../product.md#data-model-requirements)).

## Proposed logical components

```mermaid
flowchart LR
  T[Timing console PWA<br/>offline queue] -->|manual crossings| DB[(Supabase Postgres)]
  CV[CV service, Python<br/>Phase 2] -->|proposed crossings only| DB
  O[Official review queue] -->|accept or reject| DB
  DB --> E[Results engine<br/>shared TypeScript]
  E --> P[Public results pages<br/>Realtime updates]
  A[Admin: events, riders, start lists] --> DB
```

The timing console and the CV service both write crossings to one table. CV crossings arrive as proposed and count once accepted, by an official or by the logged high-confidence auto-accept rule; results stay Provisional until an official reviews them and signs off. The results engine computes places from accepted crossings and status flags, and Supabase Realtime pushes changes to the public pages.

- **Timing console (Implemented):** records and queues crossings offline. The sync routine sends queued writes in order, waits for acknowledgment, and retains the failed write and every later write when a send fails.
- **Admin:** events, waves, categories, rider import, bibs, start lists.
- **Results engine:** pure, deterministic functions shared by client and server.
- **Public pages:** live results by category, event and series indexes, permanent archive URLs.
- **CV service (Phase 2):** slit-scan, bib recognition and tracking; writes proposed crossings only.

## Data boundaries

- **Postgres (Supabase):** events, riders, entries, crossings, overrides, audit log, series. Licence numbers and birth years are private columns, never exposed to public pages ([privacy](../product.md#quality-requirements)).
- **Device (IndexedDB):** queued crossings until synced.
- **Object storage (Phase 2):** finish-line video and frames, kept 30 days.
- **Secrets:** environment variables only.

## Open technical questions

Recorded with date, owner, and revisit condition, as [product.md](../product.md#open-decisions) describes.

## How this document changes

Update it in the same change as any code that alters the structure. A significant choice gets an ADR first.
