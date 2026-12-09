# Feature overview

A one-page summary of what exists and what is planned. It summarizes [product.md](product.md) (requirements) and [roadmap.md](roadmap.md) (status) and is not a competing roadmap. When they disagree, they win; fix this file.

| Feature | What it does | Status | Requirement |
|---|---|---|---|
| Events and start lists | Club promoters can create an event, enter fields by hand or load a field CSV, and continue to rider import. Assigned organizers can also import riders into seeded events. Printable start lists are planned for Phase 1.5. | In progress | [product.md](product.md#events-p0) |
| Staff sign-in | Staff sign in with an emailed 6-digit code and can open the starter, timing, phone id, review, or replacement approval tools. The review index lists waves for the official’s assigned events. | Implemented | [product.md](product.md#roles-p0) |
| Starter phone | Assigned starters open Start a wave after signing in, select a wave, and tap Record gun time. | Implemented | [product.md](product.md#timing-console-p0) |
| Timing console | Signed-in timers can select a wave and queue bib or unknown-rider captures offline. The console shows elapsed wave time from the latest saved gun time. An open wave refreshes the start time while visible and connected. Reconnect retries queued captures and checks the phone clock again. Timers can reload a wave offline in the tab where they opened it while connected. Timers can end a wave, see whether their crossing count synced, and reopen timing. Timers can mark unknown crossings as unresolved sprints; each unknown crossing shows its wave time once a gun time is saved. Timers can enter a bib with the touch keypad or a physical keyboard. Timers can undo the last capture on their device within ten seconds. A signed-in phone shows a stable id on **Show this phone’s id** (`/time/pair`) to give the official approving a replacement phone; the id appears only after this browser reads it back, two tabs share one id, and a browser without Web Locks is told it can’t keep one. An assigned official approves that id as the replacement for an open wave before the first freeze on **Approve a replacement phone** (`/review/handoff`), and can retry an approval or a wave list that does not finish. A replacement assignment records new crossings and end-wave reports only in the browser whose saved phone id is the approved one; another phone signed in as the same timer sees why and can still sync crossings it already queued. A saved assignment with no role records nothing until a fresh list confirms the phone. Other crossing corrections are planned. | In progress | [product.md](product.md#timing-console-p0) |
| Manual rider rulings | Assigned officials use **Rider rulings** on Wave review to record or clear a rider’s status or lap ruling with its source. For a criterium they can review the current exceptions and confirm them with the observer’s name. | Implemented | [product.md](product.md#scope-of-the-first-release) |
| Official timing review | Shows live wave evidence and lets an assigned official correct a measured bib or place an unmeasured rider from video or a judge’s ruling. Officials can review, freeze, and reopen saved criterium and road results. Assigned officials can save or correct the reported gun time on Wave review before the first freeze. | In progress | [product.md](product.md#timing-console-p0) |
| Private results comparison | Assigned officials can map and preview a CSV or paste result rows, then compare them with a frozen road or criterium snapshot. | Implemented | [product.md](product.md#scope-of-the-first-release) |
| Live results | Public results, official sign-off and CSV export in Phase 1.5 | Planned | [product.md](product.md#results-p0) |
| Series standings | Points tables, tie-breaks, multipliers | Planned | [product.md](product.md#series-p1-phase-15) |
| Computer vision | Slit-scan photo finish, bib recognition, review queue | Planned | [product.md](product.md#phase-2-computer-vision-requirements-p2) |

## Planned features

- Events, timing console and private results comparison: [Phase 1](roadmap.md#phase-1-timing-mvp).
- Public results, series standings and federation exports: [Phase 1.5](roadmap.md#phase-15-series-and-federation-exports).
- Computer vision: [Phase 2](roadmap.md#phase-2-computer-vision).
