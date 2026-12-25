# UX/UI Spec: Race Results App

Companion to [product-spec.md](product-spec.md). If the two conflict, raise it; don't guess. Status: Proposed (2026-11-30). Approved requirements move into [product.md](../product.md); the club MVP scope is set by the [shadow-mode design](designs/club-mvp-shadow-mode.md).

## Design target

Design for the worst moment first: a bunch sprint of 10+ riders in about 3 seconds, in sun or rain, on a phone with a weak signal. If the timing console works there, the rest of the app is a normal, well-made web app.

## Principles (apply to every screen)

- **Never block the timer.** No modal, confirmation dialog or loading spinner on the timing screen. Every entry is accepted immediately and can be fixed later.
- **Always show state.** Online/offline, crossings waiting to sync, race clock, Provisional vs Official: visible at a glance, never behind a menu.
- **Everything is undoable.** Undo on the console; full history plus a required reason once results are Provisional.
- **Phone first.** Timers and riders are on phones. Desktop is for setup and sign-off.
- **Race language.** Use officials' terms: gun time, pulled, lapped, OTL, DNF, DNS, DQ, protest. No software jargon.

## Screens and routes

| Screen | Route (suggested) | Primary user | Device | Phase |
|---|---|---|---|---|
| [Public event search and event page](designs/public-event-results.md) | `/events`, `/e/[eventSlug]` | Everyone | Any | 1.5 |
| Series index | `/series/[id]` | Everyone | Any | 1.5 |
| Released race results | `/e/[eventId]/[waveId]?cat=` | Riders, spectators | Phone | 1.5 (released provisional results) |
| Start lists (screen + print) | `/e/[eventSlug]/start-list` | Promoter, riders | Any + paper | 1.5 |
| Event setup wizard | `/admin/events/new`, `/admin/events/[id]` | Promoter | Laptop | 1 (basic event and field setup); 1.5 (full wizard) |
| Rider import | `/admin/import` | Signed-in staff | Laptop | MVP |
| Timing console | `/time/[raceId]` | Timer | Phone/tablet | MVP |
| Lap counter (crits) | `/time/[raceId]/laps` | Timer, official | Tablet | 1.5 (MVP: manual result entry after finish) |
| Finish order editor | `/official/[raceId]/order` | Official | Tablet/laptop | 1.5 (MVP: insert-before and time edits in the console list) |
| Review queue | `/official/[raceId]/review` | Official | Tablet/laptop | 1.5 (MVP: fix rows from the console list; "N to fix" chip) |
| Race wrap-up (incl. manual results and diff report) | `/official/[raceId]/wrapup` | Official | Phone/tablet | MVP |
| Results sign-off | `/official/[raceId]/signoff` | Official | Any | 1.5 |

| Rider history | `/riders/[id]` | Riders | Phone | 1.5 |
| Series setup | `/admin/events/series` | Organizer | Laptop | 1.5 (Implemented) |
| Series standings | `/series/[id]/standings?cat=` | Riders, series admin | Any | 1.5 (Implemented, provisional) |

Phases follow the club MVP scope decided on 2026-11-30 in the [shadow-mode design](designs/club-mvp-shadow-mode.md): at the Berkeley Omnium the app runs alongside the official timing service and nothing it produces is public. Screens marked 1.5 are designed now and built after.

The review queue is Phase 1.5: in the club MVP, Mark and invalid-bib rows are fixed from the console list and counted by the "N to fix" chip. When built, it covers manual "unknown rider" crossings and, in Phase 2, computer vision reads (state = proposed). Design it once for both. The race wrap-up page, its manual result entry and the diff report are specified in the [club MVP design](designs/club-mvp-shadow-mode.md) (design review Issues 1-7).

## Timing console (most important screen)

### Layout (portrait phone)

- **Status bar** (top, always visible): race name · wave clock (time since gun) · connection pill (Online / Offline · 12 waiting) · clock offset (e.g. +40 ms, amber above 200 ms).
  - Implemented (2026-12-09): a strip pinned to the top with wave name, event, wave time and clock offset (amber with an icon above 200 ms). Offline and a paused sync appear as alert lines in it. Implemented (2026-12-09): the "N waiting to sync" count sits in the bar. There is no separate "Online" word; the offline and paused lines say when the device is not syncing.
- **Wave tabs** under the status bar when more than one wave is on course (Phase 1.5; the club MVP times one wave at a time).
- **Recent crossings list** (middle): last 8, newest on top. Each row: bib, rider name, category, lap, time. Tap a row to edit, insert before or delete.
- **Bib display:** the digits being typed, 48px or larger.
- **Keypad** (bottom half): 0-9, backspace, large Enter. Full-width Mark button (record a time with no bib). Undo button.

### Behaviour

- Timestamp is taken on Enter (or Mark) press, not when typing starts. Store epoch ms.
- Every crossing gets a client-generated ID and is written to the local queue first (IndexedDB), then synced. The UI never waits for the server.
- Mark creates a crossing with bib = null; it appears in the list as Unknown (and in the review queue from Phase 1.5). The timer can tap it later to fill in the bib.
- Invalid bib (not in this race/event): record it anyway, flag the row amber. Never reject.
- A crossing goes to the wave the bib belongs to, whatever tab is open (Phase 1.5, with wave tabs).
- After ending a wave, the timer sees the phone’s original capture count. If they used Undo, they also see how many crossings the phone kept and how many they undid.
- Undo removes the last crossing for 10 s. After that, edit from the list. Undo and deletes are soft (logged).
- Feedback on every entry: short vibration (`navigator.vibrate`), a click sound, a brief row highlight. Respect a mute toggle.
- Keep the screen awake during a race (Wake Lock API). Back gesture/navigation away asks first.
- Physical keyboard support uses the focused bib field for digits, Enter, Backspace and M for Mark. Use Ctrl/Cmd+Z for Undo within the capture form when the bib field is empty.

### Visual

- Light mode is the default for outdoor use. The **Dark mode** toggle at the top of each screen lets staff choose the night theme, and the browser remembers the choice.
- Keypad tap targets 56px minimum; no thin or light-grey text anywhere on this screen.
- Tabular numerals for all times and bibs.

### Acceptance criteria

- [ ] One bib entry (type 3 digits + Enter) completes in under 1.5 s for a practiced user.
- [ ] 10 Mark presses in 3 s all record with distinct timestamps; none lost.
- [ ] Airplane mode for 30 min, 50 crossings recorded, reconnect: all 50 sync once, no duplicates.
- [ ] No modal, spinner or blocking network call is reachable from the keypad flow.
- [ ] Passes WCAG AA contrast in both themes.

## Lap counter (crits)

**Club MVP:** no live lap counting. The timer records finish crossings only; after a rider finishes, an official enters their result by hand (laps down, pulled lap, DNF, free lap with reason). A finisher with no manual entry counts as on the leader's lap. The live lap counter below is Phase 1.5.

- Grid or list of riders in the wave: bib, name, laps completed, last-lap time.
- Header: laps to go for the leader, and a bell-lap indicator.
- Lapped riders shown with −1 lap etc.; pulled riders greyed with the lap they were pulled on.
- Actions per rider: mark Pulled (records lap), DNF, free lap (with reason).

## Finish order editor

- Ordered list of finish crossings for a wave, drag to reorder (with keyboard alternative: move up/down buttons).
- Shows time, bib, name; reorder changes order only, not timestamps, unless the official edits a time.
- Every change after Provisional asks for a reason and writes to the audit log.

## Review queue

- Cards for crossings needing attention: unknown bib, invalid bib, duplicate within N seconds, mismatch between two timers, (Phase 2) CV reads below the auto-accept threshold.
- Each card: time, what's wrong, suggested fix (e.g. likely bibs), actions: Accept · Assign bib · Reject.
- Phase 2 adds: the video frame, the slit-scan strip around that time, top-3 candidate bibs with confidence.
- Empty state: "Nothing to review" with the count of accepted crossings.

## Results sign-off

The [sign-off screen](../src/app/official/[raceId]/signoff/sign-off.tsx) opens from Wave review and covers one wave.

- Summary per category: finishers, counts of DNF, DNS, DQ and other rulings, then the released placings.
- **Sign off results** appears only when the latest approval is released and nothing changed after it. Otherwise the screen says what to do next. The confirmation asks the official to check that no protest is open, because the app does not record protests.
- Afterwards it shows whether the reader or another staff member signed, and when. It leaves out names, because staff accounts have only an email address.
- After sign-off the results lock. Changing them needs **Reopen results** with a reason, which goes into the change log. Any staff form that tries to change signed results says they are locked and where an official can reopen them. The screen lists the newest 200 changes since the first release, each with what changed, who made it, when, and any reason. The public page then says Official results, except at a pilot event, where it keeps saying Provisional.

## Event setup wizard (promoter, target under 30 minutes)

The [event setup screen](../src/app/admin/events/new/page.tsx) walks five steps in this browser. This browser keeps the draft until you create the event. Coming back on another computer is still later, because the draft is not stored on the server.

1. Race day: name, date, venue, time zone, and discipline.
2. Start waves: use a standard crit day or a standard road day, then edit the waves, start times, laps or distance, and categories. A spreadsheet with the field headings can replace the waves. A start written as 9:00 is shown as 09:00.
3. Bib numbers: a first and last bib for each category, or number the categories. These ranges stay in this browser. The event does not store them.
4. Review, then Create event. Creating the event saves the race day and the waves. It does not publish the event and it does not add riders.
5. Riders: after the save, use the links to import riders or manage visibility. Adding riders by hand on this page, and an editor at `/admin/events/[id]`, are still later.

You can leave this page and come back in the same browser tab until you create the event. If a save does not confirm, this browser keeps that event id and asks you to retry. If your clubs do not load, the page still asks you to retry that same event. A browser that cannot keep the draft still asks you to retry that same event. When the clubs and the draft both fail, those warnings stay with the retry ask. A name that is only spaces stays on that step, and the page says that name is required. Filling that name shows the next blank name. The same category name stays on the wave step. A start the local clock skips stays on the wave step. A laps or distance that is not a whole number stays on the wave step. Entering 0 for laps or distance stays on the wave step. Leaving laps or distance blank stays on the wave step. An unfinished laps or distance stays on the wave step. Leaving the start time blank stays on the wave step. An unfinished start time stays on the wave step. A blank event date stays on the race day step. An unfinished event date stays on the race day step. Choosing no club stays on the race day step. A start before this page can store stays on the race day step.

## Staff page help

Staff screens for creating an event, importing riders, event visibility, starting a wave, the timing console, and wave review include a help section and short definitions for category, wave, bib number, DNF, and DNS. Guide me walks through the seven jobs in working order. It stays closed until asked. Turn the guide off hides that invitation, and Show the guide again opens it. Approving a wave and releasing a result each ask you to confirm. Go back sends nothing. Withdraw results takes a released result off the public page. The timing screen stays free of that confirm so recording a finisher is never blocked. Wave review starts with a plain summary of this wave: how many riders, who is in the finish order, and what still has to be done before approval. The results to approve load under that summary, with one **Approve results** button. They load again after every correction. Corrections and rider rulings fold under **Fix something**, which opens by itself when a crossing needs a fix. The wrap-up checks and paper counts fold under **More checks**.

## Rider import

- Upload CSV (BikeReg export first). Auto-map known columns; manual mapping for the rest.
- Preview table with problems highlighted: missing category, duplicate licence number, bib clash.
- An organizer chooses an assigned event and saves after previewing the file. Show counts for added, updated and unchanged riders.

## Public live results

- First screen on a phone: event name, race status chip (Live / Provisional / Official), category picker, results table. A rider finds their place within 2 s of load.
- Columns: Place, Bib, Name, Team, Time or Laps, Gap. Status (DNF, OTL…) replaces the time for non-finishers.
- Tap a row for detail: lap times and points. Public detail shows only name, team and category plus results data ([OD-3](../product.md#od-3-participant-personal-data)); official notes stay staff-only.
- Live updates via realtime subscription; new rows animate in gently; no full refresh. Respect `prefers-reduced-motion`.
- "Provisional: results may change" banner until sign-off.
- Search by name or team across all categories. Each category has its own shareable URL (`?cat=`).
- Print stylesheet for posting at the venue. (1.5: podium image card for social.)
- Empty/edge states: race not started ("Starts at 10:30"), live with no finishers yet, no results for this category.

## Start lists

- Per race, sorted by bib or name; columns: Bib, Name, Team, Category.
- Print stylesheet: fits A4/Letter, large bib numbers, event header.

## Event and series index

- Current and upcoming events first, then archive by year (like OnTheDay). Series listed with dates.
- Stable, permanent URLs for every event and race.

## Visual direction

- Results-first, sports-timing feel: clear hierarchy, dense but legible tables, tabular numerals. Not a marketing site.
- Brand is undecided (club tool vs product). Build with design tokens (colors, type scale, spacing, radius) in one place so a club or promoter theme can be swapped in. Leave room for an event/promoter logo on public pages.
- Statuses always pair color with a word or icon; color never carries meaning alone.

## Accessibility

- WCAG 2.1 AA on all public pages.
- Works with large system text (no clipped layouts at 200% text size).
- All controls keyboard-reachable on laptop; visible focus states.
- Semantic tables for results (proper `<th>`, `scope`) so screen readers read them correctly.

## States every screen must handle

Loading (skeletons, not spinners, on public pages) · empty · error with a retry · offline (console: keep working; public: show "Last updated hh:mm, reconnecting") · permission denied (read-only view).

## Validation before and during build

- [ ] Clickable prototype of the timing console tested with a chief timer before full build.
- [ ] Shadow-time one training race alongside the usual method; compare results.
- [ ] Five riders find their own result on the public page unaided; record time to find.
- [ ] Run gstack /plan-design-review on screen designs before Phase 1 build starts.
