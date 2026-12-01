# Race Results App: Product and Technical Spec

> Source spec, imported 2026-11-30. It is input to the project docs, not a second home for requirements: approved requirements move into [product.md](../product.md) and delivery status into [roadmap.md](../roadmap.md).

Nov 30, 2026 · @KC

## Summary

Build a real-time bike race results platform in the mold of [OnTheDay.net](https://ontheday.net): race and series listings, start lists, live results during the race, and permanent archives. Start with a timing-and-results MVP that a club can run at its own events, then add computer vision to cut manual timing work and catch errors.

- **First customer (assumed):** Berkeley Bicycle Club events, with the Berkeley Omnium as the proving ground. Your own events are the cheapest place to find out what breaks.
- **The bet:** most club and regional promoters still time with a clipboard, a stopwatch app and a spreadsheet, then post a PDF hours later. Live, correct results posted within minutes are the product.
- **Phase 1 (MVP):** events, riders, start lists, manual timing with a bib keypad, live results by category, CSV export, series standings.
- **Phase 2 (computer vision):** read bib numbers from finish-line video, propose finish order and times, and keep a human official reviewing every proposed result.
- **What wins:** accuracy and speed of the posted result. The CV feature is a cost and accuracy lever, not the core product. Officials have to trust the numbers before any automation matters.

## Users and core jobs

The person running the timing tent on race day is the one to design for. If that person can't trust the tool in the rain, nobody else matters.

| User | Core job | What "good" looks like | MVP? |
| --- | --- | --- | --- |
| Chief timer / official | Record finishes, settle protests, publish official results | No missed riders, an audit trail on every change, works with a weak signal | Yes |
| Promoter / race director | Set up the event, categories and schedule, import registrations | Event set up in under 30 minutes, start lists print cleanly | Yes |
| Rider | Find a result, check placing and time, see series points | Results on a phone within minutes of finishing, one permanent URL | Yes (read only) |
| Spectator / team | Follow a race live | A live board that updates without a refresh | Yes (read only) |
| Series admin | Run points across several events | Points worked out automatically, tie-breaks per the series rules | Phase 1.5 |
| Federation (USA Cycling) | Get results for upgrades and rankings | Export in the expected format | Phase 1.5 |

## MVP scope

The MVP times one event end to end: manual entry, live results, official sign-off. Anything that doesn't serve that job waits.

**In**

- Events with multiple races and categories (e.g. Cat 1/2 Men, Cat 3 Women, Masters 45+)
- Rider import from CSV (BikeReg export format first), plus manual add and edit
- Bib assignment and printable start lists
- Timing console: bib keypad, timestamped crossings, lap counting, undo, edit, delete
- Disciplines: criterium (laps, with optional time cut), road race (finish order), time trial (start interval to finish)
- Rider status: DNS, DNF, DQ, OTL (over the time limit), pulled, with lap credit for pulled riders
- Live public results page by category, with provisional vs. official labels
- Official sign-off locks the results; every later change is logged
- CSV export of results
- Organizer and timer roles; everyone else reads only

**Out (for now)**

- Online registration and payments (BikeReg already does this; integrate, don't compete)
- Transponder or chip timing hardware integration
- Omnium, points race and other track scoring formats beyond a simple points table
- Native mobile apps (a responsive web app first)
- Computer vision (Phase 2, but the data model leaves room for it from day one)

## Functional requirements

Five modules. Timing and results carry the product; the rest feeds them.

### Events

1. Create an event: name, date, venue, discipline, timezone, promoter.
2. Add races (start waves) with a scheduled start, laps or distance, and the categories riding in each. Several categories can share one start wave.
3. Event states: Draft → Published → Live → Provisional → Official → Archived.
4. Public event index by year, plus a series index, like the OnTheDay archives.

### Riders and start lists

1. CSV import with column mapping, duplicate detection on licence number, and a preview before commit.
2. Bib ranges per category, auto-assignment, and manual override. A bib is unique within an event.
3. Printable start list per race (PDF/print CSS) sorted by bib or by name.
4. Day-of changes: late adds, bib swaps, category moves, each logged.

### Timing console

1. Start the race clock per wave with one tap, or enter a corrected gun time afterwards.
2. Record a crossing: type a bib and press Enter. Store the device timestamp in ms, the bib, the source (manual, CV, chip) and the operator.
3. "Unknown rider" button logs a crossing with no bib to fix later, so a timer never stops to search.
4. Edit, delete or insert a crossing; reorder the finish when a sprint is called in a different order.
5. Lap counter view for crits: laps done per rider, laps to go, and who's been lapped.
6. Works offline: crossings queue on the device and sync on reconnect, with no duplicates.
7. Two-timer mode: a second device records the same finish independently, and the app flags mismatches.

### Results

1. Results computed live from crossings and status flags (rules below).
2. Columns: Place, Bib, Name, Team, Category, Laps, Time, Gap, Status, Points.
3. Filter by category, search by name or team, one shareable URL per category.
4. Provisional banner until an official signs off; a protest window timer is optional.
5. Exports: CSV, print, and a USA Cycling results upload format.

### Series

1. A series groups events and has a points table (e.g. 1st = 20, 2nd = 17 …).
2. Standings per category update when an event goes official.
3. Tie-break rules are set per series (most wins, then best last result).

## Data model

The key decision: store raw **crossings**, never stored places. Results are worked out from crossings plus status flags, so any correction recalculates everything and the audit trail stays intact. This is also the slot computer vision plugs into later.

| Entity | Key fields | Notes |
| --- | --- | --- |
| Event | id, name, date, venue, timezone, discipline, status, promoter\_id | Status drives public visibility and locking |
| Race (wave) | id, event\_id, name, scheduled\_start, gun\_time\_ms, laps, distance\_km, time\_limit | One gun time per wave |
| Category | id, race\_id, name, gender, bib\_from, bib\_to, points\_table\_id | Several categories per wave |
| Rider | id, first, last, licence\_no, team, birth\_year, gender | Reused across events |
| Entry | id, event\_id, rider\_id, category\_id, bib, status (OK/DNS/DNF/DQ/OTL/PULLED), pulled\_lap | Bib unique per event |
| Crossing | id, race\_id, bib (nullable), ts\_ms, source (manual/cv/chip), confidence, device\_id, operator\_id, media\_ref, state (proposed/accepted/rejected), deleted | Append-only; edits create a new version |
| ResultOverride | id, entry\_id, field, value, reason, official\_id, ts | Manual place or time adjustments, always with a reason |
| AuditLog | id, actor, action, entity, before, after, ts | Every change after results go Provisional |
| Series | id, name, year, points\_table, tie\_break\_rules |  |
| SeriesEvent | series\_id, event\_id, multiplier | e.g. double points at the final |

- A crossing with source = `cv` and state = `proposed` shows in the official's review queue and does **not** count until accepted. That one field keeps Phase 2 from becoming a rewrite.
- Store timestamps as UTC epoch ms. Show them in the event's timezone.

## Results calculation rules

Each discipline sorts finishers differently; non-finishers always rank last, in status order. These rules need checking against the current USA Cycling rulebook before launch.

| Discipline | Rider's time | Sort order | Edge cases |
| --- | --- | --- | --- |
| Criterium | Last accepted crossing − wave gun time | Laps completed (desc), then finish crossing order | Lapped riders keep their order on the lead lap count; pulled riders placed by pull order with lap credit; free laps for mechanicals |
| Road race | Finish crossing − gun time | Finish crossing order | Riders in the same group share a time (group gap rule, e.g. less than 1s gap = same time); time limit = winner's time + X% |
| Time trial | Finish crossing − the rider's own start time (gun + start offset) | Elapsed time (asc) | Late starters keep their scheduled start time; ties broken to 1/100s, then shared |

**Non-finisher order:** finishers → PULLED (by lap, then pull order) → OTL → DNF → DNS → DQ (shown, not placed).

**Gap:** shown against the category leader, as "+0:34" or "−2 laps".

**Determinism:** the same crossings and flags must always produce the same results. Unit-test this with fixture races from past events.

## Architecture and stack

One TypeScript web app on a managed Postgres with realtime built in. That's the fastest path to live results, and it fits your agent pipeline. Computer vision runs as a separate Python service that only ever writes *proposed* crossings.

```mermaid
flowchart LR
  T[Timing console PWA<br/>offline queue] -->|manual crossings| DB[(Supabase Postgres<br/>crossings, entries, audit log)]
  CV[CV service, Python<br/>Phase 2] -->|proposed crossings only| DB
  O[Official review queue] -->|accept or reject| DB
  DB --> E[Results engine<br/>shared TypeScript]
  E --> P[Public results pages<br/>Realtime updates]
  A[Admin: events, riders, start lists] --> DB
```

The timing console and the CV service both write crossings to the same table. CV crossings arrive as proposed and count only after an official accepts them. The results engine computes places from accepted crossings and status flags, and Supabase Realtime pushes changes to the public pages.

Manual and CV crossings land in the same table; the results engine never cares where a crossing came from, only whether it has been accepted.

| Layer | Recommendation | Why |
| --- | --- | --- |
| Frontend | Next.js + TypeScript, installable web app (PWA) | One codebase for console, admin and public pages; installs on a timer's phone |
| Offline | IndexedDB queue + client-generated crossing IDs | Safe retries, no duplicates when the signal comes back |
| Backend / DB | Supabase (Postgres, Auth, Realtime, row-level security) | Live results without running your own websocket server; roles enforced in the database |
| Results engine | Pure TypeScript functions, shared by client and server | Same answer on the console and the public page; easy to unit-test |
| Hosting | Vercel + Supabase | Low ops for a small team; move later if costs demand it |
| CV service (Phase 2) | Python (FastAPI), OpenCV, a YOLO-class detector, PaddleOCR; GPU worker on demand | Mature open-source tooling; post-race batch first, near-real-time later |
| Media | Object storage (S3 or Supabase Storage), 30-day retention | Video is large and sensitive |

## Computer vision phase

Computer vision proposes; an official decides. The target is to cut the timer's workload by 80% and catch the misses a human makes in a bunch sprint. Fully hands-off results are not the goal.

### Three capabilities, in build order

1. **Virtual photo finish (slit-scan).** A fixed camera on the finish line records 120–240 fps video. Take the one-pixel column on the line from each frame and stack the columns into a single image where the x-axis is time. This is how commercial photo-finish systems work. Clicking a wheel gives its exact time. It's the highest-value, lowest-risk piece: no AI, just video processing, and it settles close finishes on its own.
2. **Bib recognition.** A second camera angled at riders' sides or hips. Detect riders (YOLO-class detector), crop the number panel, read digits with OCR (e.g. PaddleOCR) and check them against the event's valid bibs. Each read becomes a crossing with source = `cv`, a confidence score and a link to the frame.
3. **Rider tracking and lap counting (crits).** Track riders across frames so multiple reads of one rider become one crossing per lap, and flag riders seen without a readable bib.

### The review loop

- Confidence ≥ 0.95 and matches the expected rider: auto-accept, still shown in the audit log.
- 0.70–0.95, or a conflict with the manual timer: goes to the review queue with the frame, the slit-scan strip and the top 3 candidate bibs.
- Below 0.70: logged as an "unknown rider" crossing for manual fixing.
- Every correction an official makes is saved as labelled training data. That dataset is the long-term moat.

### Hardware and capture

- Start with phones: a recent iPhone on a tripod shoots 240 fps slow motion, which is enough for slit-scan at club speeds. Process after the race first, then near-real-time.
- Upgrade path: a dedicated global-shutter camera plus a small edge box at the line, so the venue's weak signal doesn't matter.

### Success metrics

| Metric | Target before CV is trusted |
| --- | --- |
| Bib read accuracy (accepted without correction) | ≥ 95% of finishers |
| Missed riders (in video, no crossing) | < 1% |
| Time to official results after the last finisher | < 10 minutes |
| Finish-order disagreements with the human timer, after review | 0 |

## Non-functional requirements

| Area | Requirement |
| --- | --- |
| Latency | A crossing appears on the public results page in under 3 s on a good connection |
| Offline | The timing console records with no signal for a full race (2+ hours) and syncs without loss or duplicates |
| Clock | Device clock offset measured against the server at race start and stored with each crossing; warn if drift exceeds 200 ms |
| Load | 2,000 concurrent spectators on one event page (a large omnium finish) |
| Data integrity | Crossings are append-only; nothing is hard-deleted after an event goes Provisional |
| Security | Role-based access (owner, organizer, timer, official, public); timers log in, the public doesn't |
| Privacy | Show only name, team and category publicly; licence numbers and birth years stay private; a rider can ask to be hidden |
| Accessibility | WCAG 2.1 AA on public pages; the timing console readable in direct sun (high contrast, large tap targets) |
| Retention | Results archived permanently with stable URLs |

## Risks, open questions, decisions needed

The biggest risk is trust, not technology. One wrong podium posted publicly can cost you the promoters who saw it. Ship to your own events first and run a manual backup until the numbers match.

| Risk | Impact | Mitigation |
| --- | --- | --- |
| Wrong results published | Lost credibility with promoters and riders | Provisional label, official sign-off, two-timer mode, a paper backup for the first 5 events |
| No connectivity at the venue | Timing stops, live results go dark | Offline-first console; live results catch up once synced |
| Device clock drift | Wrong times, especially in time trials | Server clock sync at the start, offset stored per crossing |
| Officials won't adopt it | No usage beyond your club | Build with an actual chief judge; match their paper workflow screen for screen |
| Liability for results disputes | Legal or federation friction | Terms of service: the promoter and officials own the official result; the app is the tool |
| CV privacy (filming riders) | Complaints, consent issues | Signage at the line, video kept 30 days, entry waiver language, no face recognition |
| Scope creep into registration and payments | Slow MVP, competing with BikeReg | Import from BikeReg; revisit only once results are solid |

**Questions to settle before building**

- [ ] Is this a tool for BBC events only, or a product sold to other promoters? That decides multi-tenant vs. single-tenant, and the pricing model (per event, per rider, or subscription).
- [ ] Which federation formats must the export match on day one (USA Cycling, NCNCA)?
- [ ] Who is the chief judge you can design with, and can you shadow a race with them?
- [ ] Build it yourself with the agent pipeline, or bring in a co-founder or contractor for the timing console?
- [ ] Name and domain.

## Roadmap and milestones

About 18 weeks to a trusted manual product, then computer vision. Each phase ends at a gate, and you don't move on until it passes.

The roadmap diagram (5 phases, 3 gates) was not carried over from the original document. Phase detail and status live in [roadmap.md](../roadmap.md).

If the Berkeley Omnium falls before week 18, run it on the Timing MVP with a paper backup and push series and exports later.

**This week**

- [ ] Answer the five questions under Risks (product vs. club tool decides the rest)
- [ ] Pull results from 2–3 past BBC races as fixture data for the results engine tests
- [ ] Book a conversation with a chief judge and shadow their workflow
- [ ] Create the repo and run the agent pipeline setup on it
