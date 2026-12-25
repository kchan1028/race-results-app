# Product brief: Race Results App

Status: Approved (2026-11-30, project owner). This is the only home for requirements, scope, business rules, and acceptance criteria. Priorities and delivery status live in [roadmap.md](roadmap.md). The source draft is the [product and technical spec](docs/product-spec.md).

## Product decision

Build a real-time bike race results platform: race and series listings, start lists, live results during the race, and permanent archives. Start with a private timing trial for Berkeley Bicycle Club at the 2027 Berkeley Omnium. Use the trial to measure how closely manual timing matches the official results.

- **First customer:** Berkeley Bicycle Club events, with the Berkeley Omnium as the proving ground.
- **What wins:** accuracy and speed of the posted result. CV is a cost and accuracy lever, not the core product. Officials have to trust the numbers before any automation matters.

## Problem

OnTheDay meets the Berkeley Omnium’s current timing and results needs. The club trial tests whether a volunteer can produce comparable results with manual timing and how much work that takes. Timing delays and hard-to-trace corrections at other clubs remain hypotheses to test with their promoters.

## Intended outcome

For the club trial, measure agreement with OnTheDay and the volunteer effort needed. The longer-term goal is to post accurate results within minutes of the finish, obtain official sign-off and log later changes. Measured by the [success measures](#success-measures).

## Users and jobs

Design for the person running the timing tent on race day. If that person can't trust the tool in the rain, nobody else matters.

| User | Job to be done | Must be true | Priority |
|---|---|---|---|
| Chief timer / official | Record finishes, settle protests, publish official results | No missed riders, an audit trail on every change, works with a weak signal | P0 |
| Promoter / race director | Set up the event, categories and schedule, import registrations | Event set up in under 30 minutes; start lists print cleanly | P0 |
| Rider | Find a result, check placing and time, see series points | Results on a phone within minutes of finishing, one permanent URL | P0 (read only) |
| Spectator / team | Follow a race live | A live board that updates without a refresh | P0 (read only) |
| Series admin | Run points across several events | Points worked out automatically, tie-breaks per the series rules | P1 (Phase 1.5) |
| Federation (USA Cycling) | Get results for upgrades and rankings | Export in the expected format | P1 (Phase 1.5) |

## Scope of the first release

Use a [synthetic Playwright rehearsal](docs/testing/test-plan.md#automated-timing-rehearsal) to validate the timing and judge workflows during development. Carlos can provide workflow feedback when available. Race officials retain authority over actual results.

Phase 1 is a private trial alongside OnTheDay, which supplies the official results for the Omnium. Signed-in club timing staff time one selected wave at a time. Promoters assigned to the club can create a private event for each race day, set up its fields, and import riders with their bibs. Timing staff record and correct crossings with offline sync, and compute results for the road race and criterium. In the race wrap-up, they record manual rulings, freeze a results snapshot before entering or importing official results, and compare the two. The app publishes no results during the trial. See the [approved comparison criteria](docs/designs/club-mvp-shadow-mode.md#success-criteria).

The requirements below describe the broader product. Promoters create an event in five steps in this browser, and that setup is Implemented. A released wave can download its results as a CSV. An official can sign off a wave’s released results, which locks them and logs later changes. Phase 1.5 still adds time trials, a second timer, live lap counts, public results, printable start lists, event and series indexes, a separate results view, a review queue and a drag finish-order editor.

### Events (P0)

1. An event has a name, date, venue, discipline, timezone and promoter.
2. An event has races (start waves), each with a scheduled start, laps or distance, and the categories riding in it. Several categories can share one wave.
3. Event states: Draft, Published, Live, Provisional, Official, Archived. The state drives public visibility and locking.
4. The homepage lists published public events. Visitors can search by event name, city or club and filter by year or discipline. A series index is also planned.
5. Phase 1.5 events default to Public when created. An event owner or authorized event admin can set an event to Private. This setting controls the event and all its results. Private events are absent from public search and their public links return the same response as unknown links. Staff can still open them through the authenticated tools.
6. Event and result status control what public visitors can see. Draft data stays in staff tools. Eligible Provisional and Official results display their status. Phase 1 shadow events and existing private events retain their private visibility.

For Phase 1, a field is a start wave and its categories. A promoter can enter fields by hand or load them from a field CSV before saving the event. The event, fields, and creator’s event organizer assignment save together. The creator can then import a BikeReg rider CSV into those categories.

### Riders and start lists (P0)

1. CSV import (BikeReg export format first) with column mapping, duplicate detection on licence number, and a preview before commit. Staff sign in before previewing a registration CSV. Manual add and edit.
2. Bib ranges per category, auto-assignment, and manual override. A bib is unique within an event.
3. Printable start list per race, sorted by bib or by name.
4. Day-of changes (late adds, bib swaps, category moves) are each logged.

### Timing console (P0)

1. The starter can record the actual gun time with one tap on a phone or report it by radio. An assigned official can save the reported time or correct it until an official approves the wave. The finish timer sees elapsed time from the saved start.
2. Record a crossing by entering a bib on the touch keypad or a physical keyboard, then choosing Record bib or pressing Enter. Each crossing stores the device timestamp in ms, the bib, the source (manual, CV, chip) and the operator.
3. An "unknown rider" button logs a crossing with no bib, to fix later, so a timer never stops to search.
4. Undo the last capture from this device within ten seconds. Undo keeps the original crossing in the history and must reach the server before freeze. Edit, delete or insert a crossing; reorder the finish when a sprint is called in a different order.
5. Lap counter view for criteriums: laps done per rider, laps to go, and who has been lapped.
6. Works offline: crossings queue on the device and sync on reconnect, with no duplicates.
7. Two-timer mode: a second device records the same finish independently as the backup timer. Only the primary device's crossings count toward results; backup crossings are stored for comparison, and the app flags any mismatch for the official, who fixes the primary record. Tested with both devices syncing the same finish: it counts once.
8. For the club trial, flag crossings with no bib, bibs outside the wave, and measured crossings with the same bib within two seconds. Count each flagged crossing once. A timer can mark a crossing with no bib as an unresolved sprint to clear its flag. The result can be frozen only when no flags remain.

### Results (P0)

1. Results are computed live from crossings and status flags, by the [results rules](#results-rules).
2. Columns: Place, Bib, Name, Team, Category, Laps, Time, Gap, Status, Points.
3. Filter by category, search by name or team, one shareable URL per category.
4. A provisional banner shows until an official signs off. A protest window timer is optional (P2).
5. Official sign-off locks the results; every later change is logged.
6. Exports: CSV and print (P0); USA Cycling upload format (P1, Phase 1.5).

### Series (P1, Phase 1.5)

1. A series groups events and has a points table (for example 1st = 20, 2nd = 17).
2. Standings per category update when an organizer releases a wave's results, and are labelled Provisional ([OD-13](#od-13-which-results-count-toward-series-standings)). Signing off a wave does not change its points. Whether standings should wait for sign-off is [OD-14](#od-14-should-standings-wait-for-official-sign-off).
3. Tie-break rules are set per series (for example most wins, then best last result).
4. An event in a series can carry a points multiplier (for example double points at the final).

How standings are worked out:

- A rider earns the points for their place in the category, times the event's multiplier. A pulled rider has a place, so they earn points. A rider with no place, or a place outside the points table, earns none.
- Categories match across events by name, ignoring upper and lower case. A rider who races two categories at one event scores in both.
- "Most wins" counts first places in the category. "Best last result" compares places at the category's latest event; a rider not placed there ranks behind one who was.
- Riders still tied after every rule share a place, and the next place is skipped.
- Riders with no points are not listed.
- Only released results from public, published events count.

### Roles (P0)

Owners, organizers, starters, timers and officials sign in. The Account page and app bar show tools for the signed-in account’s assignments. Starters can record the first gun time for waves in their assigned event. Everyone else reads public pages without signing in.

Rider records belong to the organization that imported them, so one club's import can't create or change another club's riders. Linking a rider's history across clubs would need an explicit step (project owner decision, 2026-12-05).

Staff sign in with an email one-time code: they enter their email and type the 6-digit code they receive. There are no passwords, and staff never leave the installed console to open a link. Decided by the project owner on 2026-12-04. On a shared device, a sign-out in any tab wins over a code check that was still running, and the person enters a new code (owner decision, 2026-12-04). Proposed: staff accounts are created before the event, and an unknown email cannot sign itself up.

## Results rules

Each discipline sorts finishers differently; non-finishers always rank last, in status order. These rules must be checked against the current USA Cycling rulebook before launch ([launch criteria](#launch-criteria)).

| Discipline | Rider's time | Sort order | Edge cases |
|---|---|---|---|
| Criterium | Last accepted crossing minus the wave gun time | Laps completed (descending), then finish crossing order | Lapped riders keep their order on the lead lap count; pulled riders are placed by pull order with lap credit; free laps for mechanicals |
| Road race | Finish crossing minus gun time | Finish crossing order | A gap of 1,000 ms or more starts a new group. Riders in a group share its first measured time. Use a time limit only when configured. Leave time-limit rulings pending if the winner or the rider’s group time cannot be established. |
| Time trial | Finish crossing minus the rider's own start time (gun + start offset) | Elapsed time (ascending) | Late starters keep their scheduled start time; ties broken to 1/100 s, then shared |

- **Rider status:** OK, DNS, DNF, DQ, OTL (over the time limit), PULLED (with lap credit).
- **Non-finisher order:** finishers, then PULLED (by lap, then pull order), OTL, DNF, DNS, then DQ (shown, not placed).
- **Gap:** shown against the category leader, as "+0:34" or "-2 laps".
- **Determinism:** the same crossings and flags always produce the same results.
- **Approving a wave (December 10, 2026):** an official approves a wave in one step, which freezes the results shown. A rider with no finish crossing and no ruling is recorded as DNF when the wave is approved; the official sees these riders as DNF in the results before approving and can give any of them another ruling first. If such a rider's finish arrives later, the next approval clears that DNF and places them; it never changes a ruling an official made. For a criterium, each approval records its own confirmation of the laps and lap rulings as shown, so there is no separate lap confirmation. Device reports and paper finish counts are advisory and never block approval. Releasing results to a public page stays a separate step.
- **Automatic approval (December 23, 2026; Implemented):** a clean wave needs no official review. A wave is clean when the gun time is recorded, no crossing needs fixing and every phone's finish report matches its synced crossings. When its timers end a clean wave, the server approves it with the same DNF and lap rules and records that the approval was automatic. Any other wave waits for an official, who approves it on Wave review; the server remembers a problem it found when it checked the ended wave, so fixing the wave or ending it on another phone does not approve it automatically. Until that check, only each phone's latest report counts, so a timer can reopen a wave and end it again. The same applies once an official, or an organizer's rider import, changes a wave that a phone has ended. A phone that ended first keeps checking only while another phone is still timing. A wave is approved automatically at most once; an official can approve it again later. An automatic approval is not official sign-off, and releasing results to a public page stays a separate step. The gun time and phone replacement stay open until an official approves the wave; timer Undo closes at either approval ([OD-12](#od-12-what-an-automatic-approval-locks)).

**Manual road timing for the club trial (December 4, 2026).** The app compares consecutive measured finishers across the wave. A gap below 1,000 ms keeps riders in the same group. A gap of 1,000 ms or more starts a new group. Preserve finish order within each group and place riders within their categories. Flag gaps within 300 ms of the cutoff for comparison. An unmeasured placement keeps its finish position. If it makes the next measured group boundary uncertain, flag that group’s times for review. The chief judge retains authority over the official results. [USA Cycling rule 3H4(b)](https://assets.usacycling.org/prod/documents/USACycling_RuleBook_8_2025.pdf#page=89).

## Keep the concepts separate

- **Crossing:** one record that a bib (or an unknown rider) passed the line at a timestamp. Raw input; never a place.
- **Result:** a rider's place, time and gap, always computed from crossings and status flags, never stored as the source of truth.
- **Result override:** a manual place or time adjustment by an official, always with a reason.
- **Race (wave):** one start with one gun time. **Category:** a group of riders scored together; several categories can share a wave.
- **Rider:** a person, reused across events. **Entry:** a rider's participation in one event, with a bib, category and status.
- **Provisional vs Official:** provisional results are public but unsigned; official results are locked by an official's sign-off.

## Data model requirements

Store raw crossings, never stored places ([ADR 0002](docs/decisions/0002-results-from-crossings.md)). Target entities: Event, Race (wave), Category, Rider, Entry, Crossing, ResultOverride, AuditLog, Series, SeriesEvent; their key fields are in the [spec](docs/product-spec.md#data-model).

- Crossings are append-only. An edit appends a new version under the same crossing ID, and scoring uses only the latest version of each crossing. A deletion appends a version marked deleted, which removes the crossing from scoring (laps and placings) while keeping its history.
- A crossing has a source (manual, cv, chip), a confidence, a device and operator, an optional media reference, and a state (proposed, accepted, rejected). Only accepted crossings count. Manual crossings from the primary timer are accepted when recorded. Proposed `cv` crossings are accepted only by an official through the review queue, or by the CV auto-accept rule (logged, and reviewed before sign-off); timers cannot accept them. The database enforces these role rules.
- Timestamps are stored as UTC epoch ms and shown in the event's timezone.
- Every change after results go Provisional is written to the audit log.

## Core flows and acceptance criteria

1. **Set up an event.** Given a promoter with a BikeReg CSV, when they create the event, map the columns and confirm the preview, then entries exist with unique bibs and a start list prints per race.
2. **Time a finish.** Given a live wave with a gun time, when the timer types a bib and presses Enter, then a crossing with timestamp, source and operator is stored and the public results page shows it within 3 s on a good connection.
3. **Time without signal.** Given the console loses connection, when the timer records crossings, then they queue on the device and, on reconnect, sync with none lost and none duplicated.
4. **Correct a finish.** Given recorded crossings, when the timer edits, deletes, inserts or reorders one, then results recalculate and the original crossing remains in history.
5. **Publish official results.** Given provisional results, when an official signs off, then results lock, the provisional banner is removed, and any later change requires a reason and is logged. At a [pilot](#launch-criteria) event, sign-off locks the results the same way, but they stay labelled Provisional because the paper backup is the official result.
6. **Find a result.** Given an official event, when a rider opens the category URL on a phone, then they see place, time, gap and status, and the URL stays the same permanently.

## Quality requirements

| Area | Requirement |
|---|---|
| Latency | A crossing appears on the public results page in under 3 s on a good connection |
| Offline | The timing console records with no signal for a full race (2+ hours) and syncs without loss or duplicates |
| Clock | Device clock offset measured against the server at race start and stored with each crossing; warn if drift exceeds 200 ms |
| Load | 2,000 concurrent spectators on one event page |
| Data integrity | Crossings are append-only; nothing is hard-deleted after an event goes Provisional |
| Security | Role-based access (owner, organizer, starter, timer, official, public); timers sign in, the public does not |
| Privacy | Public pages show only name, team and category; licence numbers and birth years stay private; a rider can ask to be hidden |
| Accessibility | WCAG 2.2 AA on every screen ([ACCESSIBILITY.md](ACCESSIBILITY.md)); the timing console uses high-contrast light mode by default, with large tap targets for outdoor use. Staff can switch to dark mode for night races |
| Retention | Results archived permanently with stable URLs |

The spec asked for WCAG 2.1 AA; this brief keeps the repository's 2.2 AA target, which includes 2.1 AA.

## Success measures

- Time to official results after the last finisher: under 10 minutes.
- Missed riders (finished, no crossing): none at the first five events, checked against the paper backup.
- Event setup time for a promoter: under 30 minutes.

## Out of scope initially

- Online registration and payments (BikeReg does this; import from it).
- Transponder or chip timing hardware integration.
- Omnium, points race and other track scoring beyond a simple points table.
- Native mobile apps (a responsive, installable web app first).
- Computer vision (Phase 2; the data model leaves room for it from the start).

## Phase 2: computer vision requirements (P2)

CV proposes; an official decides. The target is to cut the timer's workload by 80% and catch misses in a bunch sprint. Fully hands-off results are not the goal. Detail is in the [spec](docs/product-spec.md#computer-vision-phase).

1. **Virtual photo finish (slit-scan)** from a fixed finish-line camera at 120-240 fps; clicking a wheel gives its time.
2. **Bib recognition:** detect riders, read number panels, check against valid bibs; each read is a `cv` crossing with a confidence and a frame link.
3. **Rider tracking and lap counting** for criteriums.
4. **Review loop**, applied in this order: any read that conflicts with the manual timer goes to the review queue, whatever its confidence; otherwise a confidence of 0.95 or more that matches the expected rider is auto-accepted and logged as such; any other read with a confidence of 0.70 or more (including a 0.95+ read that does not match the expected rider) goes to the review queue; below 0.70 becomes an unknown-rider crossing. Auto-accepted crossings count toward live results, which stay Provisional: the official reviews every CV-accepted crossing before sign-off and can reject it. Every official correction is saved as labelled training data.
5. **Media:** video kept 30 days; no face recognition.

CV is trusted only when: bib reads accepted without correction for at least 95% of finishers, missed riders under 1%, official results under 10 minutes after the last finisher, and zero finish-order disagreements with the human timer after review.

## Launch criteria

**Before the first real rider import** (for example a BikeReg CSV): role access and the privacy rules are Verified, so licence numbers and birth years cannot be read by the public or by roles that do not need them.

**Before the first public pilot event:**

- The results rules are checked against the current USA Cycling rulebook.
- The results engine passes determinism tests on fixture races: synthetic races modeled on 2-3 past club events (field sizes, lap counts, statuses and edge cases), with invented riders, teams and times; no real result is copied.
- The privacy rules are Verified on public pages.
- The pilot is authorized by the promoter of each pilot event.

**Before the app is the official record:** the first five events are a pilot. At each, the paper backup is the official result and the app publishes its results labelled Provisional. The app becomes the official record only after its results match the paper at all five. Until the project owner ends the pilot for an event, its signed results keep the Provisional label.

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

- **Resolution:** 2026-11-30, project owner: as in [users and jobs](#users-and-jobs) and [scope](#scope-of-the-first-release), from the [spec](docs/product-spec.md).

### OD-2: Where results come from

- **Resolution:** 2026-11-30, project owner: riders import from BikeReg CSV; finishes come from the manual timing console. CV (Phase 2) adds proposed crossings; chip timing is out of scope.

### OD-3: Participant personal data

- **Resolution:** 2026-11-30, project owner: public pages show only name, team and category; licence numbers and birth years stay private; a rider can ask to be hidden.

### OD-4: License

- **Question:** Which license, if any, the code is published under.
- **Raised:** 2026-11-30, **Owner:** project owner
- **Why it matters:** the repository is public; without a license nobody else may reuse the code, and outside contributions cannot be accepted.
- **Provisional assumption:** none.
- **Can proceed / blocked:** can proceed.
- **Revisit when:** before accepting outside contributions.

### OD-5: Club tool or product

- **Decision (2026-11-30):** Berkeley Bicycle Club is the sole customer for the Omnium trial. The schema keeps an organization ID on events. Pricing and multi-promoter features wait. The project owner reaffirmed the club-first scope on December 1, 2026.
- **Revisit when:** If no named outside promoter has agreed by February 1, 2027 to use the app at a dated 2027 event, keep it a club tool. [Approved club design](docs/designs/club-mvp-shadow-mode.md#the-assignment).

### OD-6: Federation export formats

- **Question:** Which federation formats must the export match on day one (USA Cycling, NCNCA)?
- **Raised:** 2026-11-30, **Owner:** project owner
- **Why it matters:** decides the export work in Phase 1.5.
- **Current scope:** Phase 1 accepts an official-results CSV for private comparison. Federation exports begin in Phase 1.5. USA Cycling provides a results upload workflow. The required file layout and any separate NCNCA format still need confirmation. [USA Cycling event organizer guide](https://usacycling.org/host-an-event).
- **Can proceed / blocked:** can proceed.
- **Revisit when:** before Phase 1.5.

### OD-7: Chief judge design partner

- **Question:** When can the owner observe Carlos’s race workflow?
- **Raised:** 2026-11-30, **Owner:** project owner
- **Why it matters:** officials won't adopt a tool that doesn't match their paper workflow.
- **Decision (2026-12-01):** The project owner named Carlos as the chief judge design partner.
- **Can proceed / blocked:** The observation can inform the design when Carlos is available. The synthetic rehearsal provides the evidence to start console development.
- **Revisit when:** When Carlos has a race available to observe.
- **To confirm with Carlos (raised 2026-12-09):** On Wave review, missing or mismatched device reports show "Check" rather than "To do", because they do not block freezing. Confirm that officials read "Check" as "look at this" and not as a blocker. Provisional assumption: "Check" (project owner, 2026-12-09).

### Console development rehearsal

- **Decision (2026-12-01):** The project owner asked to remove human prerequisites and have Playwright run the timing and judge tasks in simulation. Use the synthetic rehearsal in place of the E7 staffing and effort check for console development. Collect feedback from Carlos and measure volunteer effort when a club rehearsal is available. Officials retain authority for real race results.

### OD-8: Who builds the timing console

- **Resolution (2026-12-01):** The project owner will lead development of the timing console.

### OD-9: Name and domain

- **Question:** Which domain will host the public release?
- **Raised:** 2026-11-30, **Owner:** project owner
- **Why it matters:** public URLs must stay stable permanently.
- **Decision (2026-12-01):** Use “Race Results App” as the working name. Choose the domain during public launch planning.
- **Can proceed / blocked:** blocks the first public deployment.
- **Revisit when:** before any public URL is shared.

### OD-10: Replacement phone approval

- **Decision (2026-12-06):** An official assigned to the event approves the replacement phone during the Omnium trial.
- Approval closes the original phone’s scoring window and opens the replacement’s at the same instant. The original phone retains access to sync its queued captures and finish report.

### OD-11: Device-bound proof of the timing phone

- **Question:** Should the server verify which physical phone writes a crossing (for example a per-phone key checked on every write), rather than trusting the signed-in timer account for its assigned device?
- **Raised:** 2026-12-09, **Owner:** Product owner
- **Why it matters:** the replacement-phone check uses a phone id the browser stores itself. It stops an accidental second phone, but a timer who copies the id onto another phone could record from it.
- **Provisional assumption:** for the club trial the timer account is trusted for its assigned device, and the phone id is an accident guard (decided by the owner on 2026-12-09).
- **Can proceed / blocked:** can proceed.
- **Revisit when:** before results from more than one club, or before the launch criteria are Verified.
- **Resolution:**

### OD-12: What an automatic approval locks

- **Question:** After an automatic approval, should an official still be able to correct the gun time and approve a replacement phone, until an official approves the wave?
- **Raised:** 2026-12-23, **Owner:** Product owner
- **Why it matters:** when this was raised, the first approval of any kind locked the gun time and closed phone replacement and timer Undo. That suits an official who has just checked the wave. An automatic approval happens before anyone has checked it, so a wrong gun time could not be corrected.
- **Can proceed / blocked:** can proceed.
- **Resolution:** 2026-12-23, project owner: both stay open after an automatic approval and lock when an official approves. A correction does not change the automatic snapshot; the official approves again to save the corrected results. Timer Undo and the unresolved-sprint mark still close at the first approval of either kind.

### OD-13: Which results count toward series standings

- **Question:** Official sign-off is not built, so no event can go Official yet. Should series standings wait for sign-off, or show released results labelled Provisional until then?
- **Raised:** 2026-12-25, **Owner:** project owner
- **Why it matters:** the first option means building official sign-off before anyone can see standings. The second shows standings sooner, but they can change after official review.
- **Can proceed / blocked:** can proceed.
- **Resolution:** 2026-12-25, project owner: count released results and label the standings Provisional.

### OD-14: Should standings wait for official sign-off?

- **Question:** Officials can now sign off results. Should series standings count only signed results, or keep counting every released result?
- **Raised:** 2026-12-25, **Owner:** project owner
- **Why it matters:** waiting makes standings steadier but slower to appear. During the pilot every result stays Provisional, so waiting would leave standings empty unless signed pilot results count.
- **Can proceed / blocked:** can proceed. Standings keep counting released results, labelled Provisional, as OD-13 decided.

## Research baseline

Dated sources that support claims in this document. Competitor capabilities, fees, and external rules are unverified unless a dated source is listed here.

- 2026-11-30: [Product and technical spec](docs/product-spec.md) (owner draft). Approved as the basis of this brief on 2026-11-30.
- Reference product: [OnTheDay.net](https://ontheday.net) (race listings, live results, archives). Capabilities not yet reviewed in detail.
