# Test plan

Status: Implemented (adopted 2026-11-30). How changes to Race Results App are tested, who verifies them, and what evidence is kept. Requirements and acceptance criteria are in [product.md](../../product.md); priorities, phase gates, and what is Verified are in [roadmap.md](../../roadmap.md).

## Commands

| Purpose | Command |
|---|---|
| Install | `npm ci` |
| Typecheck | `npm run typecheck` |
| Generate TypeScript from migrations | `scripts/test-race-schema.sh --types` (Docker and Supabase CLI) |
| Isolated race schema tests | `scripts/test-race-schema.sh` (Docker) |
| Fixture integrity | `node --test tests/fixtures/synthetic-races.test.mjs` |
| Timing sync unit tests | `node --test tests/unit/timing-sync.test.mjs` |
| Full test suite | `npm test` |
| Full check (predeployment) | `npm run check` |
| Whole app on a local Supabase stack (manual) | `scripts/local-stack-start.sh`, `scripts/local-staff.sh <email>`, then `npm run build && npm start -- -H 127.0.0.1` ([steps](../runbooks/local-setup.md#run-the-whole-app-locally)) |
| Browser tests for one file | `npx playwright test tests/e2e/<file>.spec.ts` |
| Full browser suite (predeployment) | `npx playwright test` |
| Production timing rehearsal | `scripts/rehearse-timing.sh` (Docker) |
| Relative links and heading anchors in tracked Markdown | `node scripts/check-doc-links.mjs` |
| Link check unit tests (code fences, repeated headings, query strings) | `node --test tests/unit/check-doc-links.test.mjs` |

## 1. Pull request testing

A pull request tests what it changes, not the whole application.

- **Changed behavior.** Run the typecheck and the test files for the changed code, and the browser tests for any changed screen. New or changed behavior gets a new or updated test, including the failure case for published results (placings and times), personal data, or permissions.
- **Affected integrations.** When the change touches shared code (`src/shared/`), sign-in or roles, data storage, dependencies, or a flow in the [risk table](#2-risk-based-coverage), also run the tests for every flow that uses what changed.
- **Relevant regressions.** Add tests for behavior the change could plausibly break.
- **Explain the scope.** The pull request says which tests ran, why that set covers the change, and what was left out.
- **Not for a pull request:** the full check runs locally only at the [predeployment gate](#4-predeployment-testing). CI runs the full suite on every code pull request. CI runs typechecking, fixture integrity checks, the disposable schema tests, Playwright and the [production timing rehearsal](../runbooks/local-setup.md#production-timing-rehearsal) in the app workflow. The documentation link check runs separately.
- **Documentation-only changes** run no application tests; run `node scripts/check-doc-links.mjs`. CI's Documentation links job runs it on every change and is a required check.

### Phase completion and requested full runs

Reserve full local suite runs for phase completion, predeployment, or an explicit owner request. Before marking a phase complete, run `npm run check` and `npx playwright test` on its completion commit and record the commit, commands, results and gaps in the pull request or a linked test report. Passing automation does not replace the phase's manual or provider acceptance gates. Ordinary changes still run targeted checks, independent verification and required CI.

## 2. Risk-based coverage

| Flow or area | What could break | Tests to run |
|---|---|---|
| Documentation | Broken links or anchors | `node scripts/check-doc-links.mjs` |
| Result inputs | Old crossing versions, cleared rulings or another wave affect scoring | Unit tests for latest-version selection and input order independence |
| Criterium finisher ranking | An earlier crossing outranks a rider who completed more laps, or categories share places | Unit checks for lap priority, finish order, category places and unmeasured time |
| Results engine (Planned) | Wrong placings, times or gaps; non-deterministic output | Unit tests with fixture races per discipline |
| Timing outbox storage | Crossings lost on reload, corrections sent before originals, or a retry assigned a new device sequence | [Chromium storage tests](../../tests/e2e/timing-outbox.spec.ts) for persistence, write order, retries, local write failure and the IndexedDB upgrade |
| Device finish evidence | A count can be rewritten, duplicated or attached to the wrong wave | [Chromium outbox tests](../../tests/e2e/timing-outbox.spec.ts) for report order, count scope and queued retries. Disposable Postgres tests for app and paper reports, resume, and append-only writes |
| Device finish report comparison | A missing capture or an unrelated crossing produces a match | [Disposable Postgres tests](../../supabase/tests/compare_device_finish_reports.sql) for sequence limits, late sync, zero counts and API-role permissions |
| Device finish evidence status | An old finish or a conflicting paper count incorrectly clears the current device | [Disposable Postgres tests](../../supabase/tests/compare_device_finish_reports.sql) for receipt order, resume, missing evidence and paper fallback |
| Crossing device sequence | A report counts corrections, captures from another device or wave, or captures beyond its sequence limit | [Disposable Postgres tests](../../supabase/tests/crossing_device_sequence.sql) for the count and duplicate sequences |
| Timing device windows | Two devices both supplying crossings for the same part of a wave | Disposable Postgres tests for overlaps and handoff boundaries |
| Timing console offline sync (Planned) | Lost or duplicated crossings, or a refused write removed from the queue | [Unit tests](../../tests/unit/timing-sync.test.mjs) for database field mapping, acknowledgments and retries with a simulated Supabase client. [Signed-in sync tests](../../tests/unit/signed-in-sync.test.mjs) check that the queue waits for sign-in and a connection, retries when the connection returns, and stops cleanly. End-to-end sync with a real signed-in session remains Planned. |
| Crossing history | Rewritten history, duplicate retries or invalid placement references | Disposable Postgres test of version chains, retry IDs, append-only writes and unmeasured anchors |
| Unresolved sprint storage | A sprint decision changes the original capture or persists after a bib is assigned | [Disposable Postgres checks](../../tests/e2e/crossing-device-sequence.spec.ts) for existing rows and valid corrections. [Sender checks](../../tests/e2e/timing-supabase-sender.spec.ts) verify the queued field maps to the database column. |
| Entry rulings | Same-lap pulls misordered, missing ruling details, or rewritten history | Disposable Postgres tests for pull order, version chains and append-only writes |
| Criterium lap confirmations | A reviewer confirms stale rulings or changes an earlier sign-off | [Disposable Postgres tests](../../supabase/tests/race_confirmations.sql) for ruling versions, race discipline, permissions and append-only history |
| Wave wrap-up readiness | Missing evidence incorrectly blocks a freeze, or an incomplete review allows it | [Readiness tests](../../tests/unit/race-readiness.test.mjs) for freeze prerequisites, device completeness and official result loading order |
| Rider import screen | Contact details appear or get sent, a problem row looks valid, the page scrolls sideways on a phone, or an import saves without an eligible event | [Browser tests](../../tests/e2e/rider-import-screen.spec.ts) check fictional previews, 320 px width, organizer selection, the save payload and counts, and recovery after a rejected import |
| Registration import preview | Contact details (email, phone, address, emergency contact) survive import, a duplicate bib or licence is missed, or quoted CSV fields split wrongly | [Unit tests](../../tests/unit/registration-import.test.mjs) with a fictional BikeReg-style export: CSV quoting, the six-field allowlist, row-numbered problems and blank-licence handling |
| Crossing order | A video placement lands in the wrong slot, equal times sort differently between runs, or a placement with a missing anchor is silently dropped | [Order tests](../../tests/unit/crossing-order.test.mjs) place the criterium fixture's video ruling in shuffled input and reject missing anchors |
| Crossing review | An old correction keeps a flag open, a duplicate is missed, or a crossing counts twice | [Selection tests](../../tests/unit/result-inputs.test.mjs) for current versions, bib checks and the two-second boundary. [Readiness checks](../../tests/e2e/race-readiness.spec.ts) verify a corrected Mark clears the freeze blocker. |
| Wave wrap-up evidence | A wave uses the scheduled start, stale confirmation or a different wave’s device evidence | [Disposable Postgres tests](../../supabase/tests/race_confirmations.sql) for corrected gun time, confirmation freshness, wave isolation and API-role grants |
| Automatic wave approval | A wave with a problem is approved without an official, an official’s corrections let another phone approve the wave, a wave is approved twice automatically, an unassigned account or a starter triggers it, a wrong gun time can’t be corrected before an official approves, or the official path changes | [Database tests](../../supabase/tests/automatic_wave_approval.sql) for access, the single automatic approval, what each approval locks and the official path; the [freeze endpoint test](../../tests/e2e/freeze-endpoint.spec.ts) ends a clean wave and an unreported one through `/finalize` |
| Wave approval defaults | Approving gives a ruled or finished rider a DNF, skips the lap confirmation, or an outsider approves | [Database tests](../../supabase/tests/approve_wave_defaults.sql) for scope, ruled and cleared riders and the confirmation; the [freeze endpoint test](../../tests/e2e/freeze-endpoint.spec.ts) approves a wave with a missing finisher and a stale lap confirmation. The [freeze panel test](../../tests/e2e/official-freeze-panel.spec.ts) confirms before the freeze and checks that Go back sends nothing. |
| Official entry rulings | A wrong account or a stale form changes a rider’s ruling | [Database tests](../../supabase/tests/record_entry_ruling.sql) check event and wave scope, retries, corrections, stale lap confirmation, snapshot history and roster reassignment. |
| Race start history | Scheduled start treated as actual, gun time overwritten, or the wrong user saves it | [History tests](../../supabase/tests/race_start_history.sql) check source and version history. [Official save tests](../../supabase/tests/record_race_start.sql) check event assignment, retries, stale edits and the first freeze. |
| Race roster schema | Duplicate bibs on one day or entries linked to another event or wave | Disposable Postgres test with synthetic data |
| Series points schedule | An event joins two series, a place is listed twice, a tie-break rule is unknown, or another club's event joins | [Series SQL tests](../../supabase/tests/series_points.sql) |
| Series standings calculation | A multiplier is missed, categories mix or split across events, a tie breaks the wrong way, or a rider scores twice at one event | [Standings tests](../../tests/unit/series-standings.test.mjs) |
| Series setup | A timer or another club’s organizer saves a series, a refused save changes the setup, an edit leaves old points or events behind, or a late retry undoes a newer edit | [Setup SQL tests](../../supabase/tests/series_setup.sql); [screen tests](../../tests/e2e/series-setup-screen.spec.ts) for a retried save, an outdated save, points entry and an event already in a series |
| Public series read | A private, draft or unreleased result earns public points, a hidden rider is named, or private rider data leaves the database | [Series read SQL tests](../../supabase/tests/public_series_read.sql); the [freeze endpoint test](../../tests/e2e/freeze-endpoint.spec.ts) checks points from a released wave; the [production rehearsal](../runbooks/local-setup.md#production-timing-rehearsal) releases two waves and reads the standings page |
| Registration import function | A non-organizer imports, a re-run duplicates riders, a failed row leaves a partial import, a repeated bib overwrites an earlier row, or a bib with crossings moves to another rider | [Disposable Postgres tests](../../supabase/tests/import_event_entries.sql) as organizer, timer and another event's organizer: re-runs, blank and matched licences, file duplicates, unknown and ambiguous categories, bibs with crossings and rollback |
| Import event list | A timer or someone without an organizer assignment can see an import target | [Disposable Postgres tests](../../supabase/tests/import_event_entries.sql) check two organizers, a timer, a session without an account, and API role grants |
| Private rider fields | Duplicate riders from licences that differ only by case or spaces, blank licences colliding, implausible birth years, or API access to licence numbers and birth years | [Disposable Postgres tests](../../supabase/tests/rider_private_fields.sql) for the licence index, blank-licence rule, birth-year range, the organizer role and API-role column privileges |
| Public event directory | Search leaves the homepage, shared directory URLs fail, or malformed event IDs open a page | [Homepage browser tests](../../tests/e2e/home.spec.ts) and [database publication checks](../../supabase/tests/event_publication.sql) |
| Public wave results | A live roster edit changes released places, a hidden rider appears, or a direct link exposes a private event | [Frozen endpoint tests](../../tests/e2e/freeze-endpoint.spec.ts) and [publication SQL tests](../../supabase/tests/event_publication.sql). The [results CSV test](../../tests/unit/results-csv.test.mjs) checks column order, a quoted comma, an empty Points column, a blank time for an unmeasured rider, and laps completed on a criterium. A private event stays hidden through the same public read the wave page uses. |
| Event publication | Draft, private, or unreleased results appear publicly, a timer publishes a result, or a hidden rider appears | [Database tests](../../supabase/tests/event_publication.sql) use fictional events and accounts. |
| Result change log | A change to released results leaves no record, the record names the wrong account or values, private rider data is copied into it, or an entry can be edited | [Change log SQL tests](../../supabase/tests/result_change_log.sql) make one change of each kind to a released fictional wave. [Description tests](../../tests/unit/change-text.test.mjs) check the sentence an official reads for each kind. |
| Official sign-off rules | Someone other than the event’s official signs, outdated or unreleased results are signed, a signed result changes, a late crossing is lost, or results reopen without a reason | [Sign-off SQL tests](../../supabase/tests/result_sign_off.sql) sign, change and reopen a fictional wave. |
| Sign-off screen | An official signs without confirming, signs outdated results, reopens without a reason, or a refused save looks successful | [Screen tests](../../tests/e2e/results-sign-off.spec.ts) use invented riders and a 320 px phone width. |
| Changes to signed results | A refused change looks like a connection problem, so staff keep retrying | [Refusal tests](../../tests/e2e/signed-results-refusals.spec.ts) check withdrawing, approving and removing a crossing. |
| Public Official label | A pilot, unsigned or reopened result is labelled Official, or a signed one still says it may change | [Sign-off SQL tests](../../supabase/tests/result_sign_off.sql) read the public event as a pilot, after the pilot, and after reopening. The [production rehearsal](../runbooks/local-setup.md#production-timing-rehearsal) checks the pages a visitor sees. |
| Event visibility settings | An organizer cannot publish a draft, open the public page, change its visibility, or release or withdraw a frozen snapshot | [Visibility browser test](../../tests/e2e/event-visibility.spec.ts) confirms before a release and checks that Go back sends nothing. [Publication SQL tests](../../supabase/tests/event_publication.sql) cover the stored settings. |
| Event staff assignments | Invalid staff links, stale assignments after account removal, or API access to private assignments | [Disposable Postgres tests](../../supabase/tests/event_staff_assignments.sql) with synthetic accounts |
| Timing device bindings | An unregistered device or a timer from another event is bound, or a revoked assignment leaves a binding | [Disposable Postgres tests](../../supabase/tests/event_staff_assignments.sql) for eligibility, revocation and preserved crossing history |
| Timing operator identity | A session claims another operator or uses an unbound wave or device | [Disposable Postgres tests](../../supabase/tests/event_staff_assignments.sql) for matching, absent and mismatched account IDs and API-role permissions |
| Official finish placement | A timer can record an official placement, an invalid anchor is accepted, a retry adds a second placement, or the placement gains a measured time | [Disposable Postgres tests](../../supabase/tests/official_video_placement.sql) |
| Official wrap-up review | An unassigned user or timer can read official review inputs, or an assigned official receives the wrong wave data | [Disposable Postgres tests](../../supabase/tests/race_confirmations.sql) |
| Frozen result snapshots | A live roster edit changes an earlier snapshot, a snapshot copies entries from another wave, or an API role can read or edit snapshots | [Disposable Postgres tests](../../supabase/tests/result_snapshots.sql) |
| Timer Undo boundary | Undo changes the original crossing, exceeds the ten-second window, or arrives after freeze | [Disposable Postgres tests](../../supabase/tests/timing_write_policies.sql) check freshness, changed scoring fields, original sequence, freeze and retries |
| Timing-write policies | A timer writes as another operator, from another timer's device, sets the receipt time, records a judge placement, revises another device's crossing, supersedes a judge's version, has a reused client ID acknowledged, or reads other timers' rows or assignments; a timer can load a closed device assignment; a retry fails instead of being skipped | [Disposable Postgres tests](../../supabase/tests/timing_write_policies.sql) run as the signed-in and anonymous API roles |
| Staff wave navigation | A review link opens the wrong wave or requests assignments before sign-in | [Navigation tests](../../tests/e2e/staff-wave-navigation.spec.ts) check the staff links, retry and assigned route. [Database tests](../../supabase/tests/record_entry_ruling.sql) check role and event scope. |
| Appearance | Dark mode turns on without being selected, the selection is lost on reload, or the control needs a pointer or browser storage | [Appearance browser tests](../../tests/e2e/appearance.spec.ts) check the default, keyboard control, persistence, 320 px layout and blocked storage. Review both themes on the promoter and timing screens. |
| Staff tools | A signed-out visitor sees a staff tab or a registration file chooser, a volunteer sees another role’s links, loses the phone ID before device assignment, cannot retry the role lookup, or loses the last verified tools when the tab reloads without reaching the server | [Signed-out browser test](../../tests/e2e/app-bar.spec.ts), [role navigation tests](../../tests/e2e/staff-wave-navigation.spec.ts) and [SQL tests](../../supabase/tests/staff_tools.sql) |
| Staff page help | A staff page hides what it does, a word opens with no short definition, Learn more stays closed, the page scrolls sideways at 320 px, or the guide opens on its own | [Staff help browser test](../../tests/e2e/staff-help.spec.ts) checks 320 px in both themes. A wide window shows the help column beside the page. The guide stays closed until Guide me, and it can be turned off and shown again. This is not a physical phone. |
| Staff sign-in | A code is sent to an unknown email, a bad code signs someone in, the session is lost on reload, or the screen fails on a phone | [Browser tests](../../tests/e2e/staff-sign-in.spec.ts) against a fake Supabase Auth server: the visible Sign in label on a 320 px homepage (and the account address once signed in), the full code flow, refused and expired codes, sign-out, and 320 px width with 44 px targets |
| Roles and row-level security (Planned) | Public or timer sees or changes what it should not | Policy tests per role |
| Public results pages (Planned) | Private fields shown; stale live results | Playwright specs in `tests/e2e/` |

The race-confirmation SQL tests also verify that the private freeze query selects the latest input versions for the assigned official and withholds them from timer-only accounts.

The [replacement approval tests](../../tests/e2e/replacement-approval-screen.spec.ts) check that approval needs sign-in, that an official approves the id shown on the replacement phone at phone width, that an id in the wrong format is refused before any request, that a failed or stalled approval is retried with the same phones, that a stalled wave list can be retried, and that an approval stays on screen when the list refresh fails.

The [approved-phone recording tests](../../tests/e2e/approved-phone-recording.spec.ts) check that the approved replacement records under its own id, that a different phone does not record on the replacement but still syncs its queue, that removing the saved id (or clearing site data) hides capture and end-wave, that an id removed in this tab refuses a crossing before the screen updates, that a saved assignment with no role records nothing, that the same phone can time a later wave, that a blocked id store still opens a primary assignment, and that the console points a phone with no assignment to its id.

The [phone pairing tests](../../tests/e2e/phone-pairing-screen.spec.ts) check that the phone id needs sign-in, appears only after this browser reads it back, is shared by two tabs, that a browser without Web Locks gets no id and is told why, that Copy reads the saved id again and copies nothing once it is removed, that removing or clearing site data clears the screen, that a blocked store explains the failure, and that signing out while the claim waits for the lock saves no id.

The [API exposure test](../../supabase/tests/api_role_exposure.sql) pins what the browser's roles can reach: every public table has row-level security, signed-out visitors can execute no function and hold no grants, signed-in staff get only the listed column grants on crossings and device reports and only the reviewed functions, and no API role can read licence numbers or birth years. A new grant or function fails it until it is reviewed and added.

The [handoff SQL tests](../../supabase/tests/approve_timing_device_handoff.sql) check official-only approval, the scoring window switch, retries, late reports from the old device, the freeze boundary, and that the switched timer's assignment reports the replacement role. The [open-handoff list tests](../../supabase/tests/list_open_device_handoffs.sql) check that only the assigned official sees the active phone, that a device with no timer binding is omitted, that a bound device on another event stays hidden, that the list follows a handoff, and that a freeze removes the wave.

The [event creation tests](../../supabase/tests/create_organized_event.sql) check organization access, rollback on an invalid field, timezone conversion, retry, and availability in rider import. Browser coverage in the [event setup browser test](../../tests/e2e/promoter-event-setup.spec.ts) walks the race day, the waves, bib numbers, and the review, and checks that a failed save retries the same request, that a reload retries that same event id, that a failed club list after a reload still asks you to retry that same event, that a failed draft save after a reload still asks you to retry that same event, that a failed club list and a failed draft save after a reload still ask you to retry that same event, that a category of only spaces stays on the wave step, that filling one blank name shows the next blank name, that a spreadsheet start of 9:00 shows as 09:00, that the same category name stays on the wave step, that a start the local clock skips stays on the wave step, that a laps or distance that is not a whole number stays on the wave step, that a laps or distance of 0 stays on the wave step, that a blank laps or distance stays on the wave step, that an unfinished laps or distance stays on the wave step, that a blank start time stays on the wave step, that an unfinished start time stays on the wave step, that a blank event date stays on the race day step, that an unfinished event date stays on the race day step, that a blank club stays on the race day step, that a start before this page can store stays on the race day step, that the discipline chooses laps or distance, and that this browser keeps the draft across a reload.

The [paper-count tests](../../supabase/tests/record_paper_finish_count.sql) verify official-only access, retries, and matching against frozen captures. The [Wave review browser test](../../tests/e2e/timing-official-review.spec.ts) checks that saving refreshes the device evidence.

The [crossing removal tests](../../supabase/tests/remove_official_crossing.sql) check official access, repeated saves, placement dependencies, and preservation of frozen captures.

The [official results SQL tests](../../supabase/tests/official_result_loads.sql) require a pre-import snapshot and check bib matching, duplicate rejection, and removal of fields outside the comparison.

The schema tests start a disposable Postgres 17 container without network access or a host database connection. A [local fixture](../../supabase/tests/fixtures/schema-bootstrap.sql) supplies the API roles, Auth account primary key and synthetic signed-in account lookup before the migrations run. The tests check bib rules, database references, append-only history, retry IDs and API-role grants.

The database suite also loads the synthetic event seed twice and checks that the two event days and their categories appear once. After the other database tests it loads the demo race weekend twice and checks its waves, entries, invented riders, gun times and finishes; a unit test checks that the demo import file previews with no problems and keeps no contact details.

### Synthetic race fixtures

The [fixture module](../../tests/fixtures/synthetic-races.mjs) models the two Berkeley Omnium race days as separate events. The road race has 36 entries over three laps, with two categories sharing a start wave, a bunch finish and a withdrawal. The criterium has 40 entries over 24 laps, with a lapped rider, two riders pulled on the same lap, and a missed finish crossing reconstructed from video without a measured time. Both include a rider who did not start. The [road race schedule](https://usac-laravel-api-uploads-production.s3.amazonaws.com/3f28af4b-dc13-42ce-8904-cd536056a295.pdf#page=3) and [criterium course description](https://berkeleyomnium.com/berkeley-streets-criterium) informed the race shapes. All fixture riders, bib assignments, times and outcomes are invented.

Run `node --test tests/fixtures/synthetic-races.test.mjs` to check fixture integrity. When the results engine exists, load both fixtures in its unit tests and compare computed outcomes with the expected outcomes, including when the input crossing order is shuffled. The [road scoring tests](../../tests/e2e/road-results.spec.ts) cover 999 ms and 1,000 ms gaps, mixed categories, an unmeasured placement, a configured cutoff and deterministic replay.

The [criterium replay tests](../../tests/e2e/criterium-frozen-results.spec.ts) check corrected device handoff times, unmeasured placement, lap deficits and pull order.

The [outbox tests](../../tests/e2e/timing-outbox.spec.ts) check that device finish state survives acknowledgment and that resumed timing queues one Resume event ahead of the next crossing. An older local database retains its pending finish and capture sequence. An unknown crossing can be marked once after acknowledgment. Its correction preserves the measured time and leaves the device finish count unchanged.

### Starter phone

The [starter browser tests](../../tests/e2e/starter-phone-capture.spec.ts) check sign-in, wave selection, clock calibration and retrying the original timestamp. The [policy tests](../../supabase/tests/starter_phone_capture.sql) cover event isolation and the first-save limit. The [production rehearsal](../../tests/rehearsal/production-timing.spec.ts) starts the wave on a separate phone before the timer records crossings.

### Official timing review

The [measured bib correction test](../../tests/e2e/measured-bib-correction.spec.ts) checks that assigning a bib to a wheel preserves its elapsed time and retries the same write. The [database test](../../supabase/tests/correct_measured_bib.sql) covers staff access, the wave roster, stale versions, and the original capture.

The [review browser test](../../tests/e2e/timing-official-review.spec.ts) checks live device evidence, distinguishes two measured crossings for the same bib, adds an unmeasured video placement, and compares the preview with the fixture order. The spec also checks saving and clearing a rider ruling, retrying after a lost reply, reloading a stale edit, and showing road-specific choices. The [freeze panel test](../../tests/e2e/official-freeze-panel.spec.ts) checks that a criterium lists the lap rulings a freeze confirms, can’t be frozen without them, retries after a lost reply, and shows changed rulings before they are frozen. It checks that gun-time entry uses the event time zone, handles clock changes, retries a lost reply, refreshes a stale edit and locks when the wave freezes. The [production-build rehearsal](../../tests/rehearsal/production-timing.spec.ts) saves the start source through the form and freezes the wave in disposable Postgres. The [wave review token test](../../tests/e2e/wave-review-tokens.spec.ts) checks that the plain summary matches the loaded wave and stays on the screen at 320 px.

### Timing console capture

The [console capture spec](../../tests/e2e/timing-console-capture.spec.ts) opens an assigned wave at 320 px, records a bib and an unknown rider offline, and verifies that reconnect and reload retry a lost reply with the same client ID. It checks the conflict settings sent to the simulated server. A production-build [offline reload spec](../../tests/rehearsal/timing-offline-reload.spec.ts) opens an assigned wave while connected, then reloads and records another capture offline with the elapsed wave clock visible. It checks that capture stays available when assignment requests fail after reconnect and after a reload. A different timer cannot reopen the cached assignment. The capture spec also checks digit and backspace taps at 320 px, a keypad save and keyboard Mark while offline, and that a refused sprint correction stays visible while later corrections sync. The timing-policy SQL fixture checks the freeze time boundary and retry behavior. The console and outbox specs check offline Undo, the ten-second boundary, simultaneous requests from two tabs, the kept and undone counts at finish, preserved device counts, and a freeze refusal followed by continued sync.

The console capture spec checks the elapsed clock with a calibrated offset, while offline, and after a gun-time correction on reconnect. It also checks that an open wave recovers from a stalled request, then picks up a saved start and a correction while the typed bib stays in place. The production rehearsal opens the finish timer’s wave from Staff sign-in before the starter saves the gun time. It checks that this route prepares the page for offline reload. The assignment policy fixture checks that the timer sees a missing start or the latest saved start for their assigned wave.

On a 375 × 667 phone with a four-digit clock warning and a paused sync, the console capture spec checks that the pinned status stays at most 180 px tall and that Retry sync is still 44 px tall.

The console capture spec also checks that each unknown crossing shows its wave time to the hundredth, adjusted for the clock offset and signed before the gun, and names that time on its sprint button. Before a gun time is saved, the row says so instead.

The [End Wave browser test](../../tests/e2e/timing-end-wave.spec.ts) checks that a short press cancels, holding with a pointer or keyboard saves a report, the display confirms when the report syncs, and a new capture or explicit reopen queues Resume. It also checks that the phone asks for automatic approval once its report syncs, keeps checking while another phone still has to report, and stops asking once a wave needs an official.

### Automated timing rehearsal

Use the criterium fixture above to rehearse a synthetic finish in Chromium. Playwright acts as the timer and simulated judge.

1. Go offline and record bibs 101 and 103. Both crossings must queue locally, with none reaching the server.
2. Reconnect. The queue must drain and each crossing must appear exactly once.
3. Record a simulated video ruling that inserts bib 102 between 101 and 103. Bib 102 must have no measured time.
4. Compare the finish with the fixture. The first three bibs must be 101, 102 and 103 in that order.

The [synthetic rehearsal spec](../../tests/e2e/synthetic-timing-rehearsal.spec.ts) runs these steps against the browser outbox, sync, Supabase sender and results engine modules, with a simulated server. It also checks that the queue survives a reload while offline and that a lost server reply is retried without a duplicate row. Use the [production timing rehearsal](../runbooks/local-setup.md#production-timing-rehearsal) to exercise the timer and official screens against disposable PostgreSQL, including an accidental Mark undone while offline. The browser trace covers offline reload, retry after a lost response, and comparison from a frozen snapshot. The rehearsal also runs a clean wave from the starter’s phone to its [automatic approval](../../product.md#results-p0), and checks that the wave with an unknown rider waits for an official. Race-day effort and agreement with official results are measured separately.

## 3. Independent verification

The author of a change never verifies it alone.

- **Who verifies:** a reviewer who did not write the change. The verifier does not edit, commit, push, or merge.
- **The author still tests** under [section 1](#1-pull-request-testing) before handing off.
- **The verifier thinks independently:** checks the change against the requirement, edge cases, and regressions, and writes its own scenarios where they matter.
- **Findings** are fixed in the same pull request and retested, for at most three rounds. A finding deferred past the merge becomes a GitHub issue ([labels](../coding-guide.md#labels-and-milestones-on-issues)).
- **Unavailable verifier:** record verification as **Pending**, never passed.

Where findings from any testing are recorded:

- **On an open pull request:** a pull request comment, fixed in that pull request.
- **On `main` or outside the change's scope:** a GitHub issue plus a line under "Open questions". A defect touching published results (placings and times), personal data, or permissions is a `release-blocker`. Update [AUDIT.md](../../AUDIT.md) when it changes the launch picture.
- **A security weakness or exposed private data:** reported privately ([SECURITY.md](../../SECURITY.md)), never in public.
- **An observation, not a bug:** an issue labeled `usability`; the owner decides before anyone codes.

Each pull request records, naming roles rather than tools:

```text
Author: <author>
Verifier: <independent verifier> | Pending (reason)
Tested commit: <full SHA>
Author checks: <commands run> -> <results>
Verifier checks: <commands and scenarios> -> <results>
Remaining gaps: <untested areas, blocked checks, assumptions>
```

## 4. Predeployment testing

Before any deployment, record evidence on the commit being deployed:

1. **Full automated suite** passes locally and in CI.
2. **Critical user journeys** from [product.md](../../product.md#core-flows-and-acceptance-criteria) checked against the running build with fake data.
3. **Integration checks** against each provider's test or sandbox instance, not a stub.
4. **Operational readiness:** health check, backups and a demonstrated restore, monitoring, a support owner, and a way back to the previous version.

## 5. Manual checks

| Check | Required when | How |
|---|---|---|
| Accessibility | Before calling a flow Verified | [ACCESSIBILITY.md](../../ACCESSIBILITY.md#how-accessibility-will-be-checked) |
| Mobile and browser | When layout, navigation, or forms change | 375 px and desktop; a real phone before Verified |
| Results against source data | Before publishing real results | Compare a sample of published placings and times with the source file |

## 6. Release blockers

A release does not go out while any of these is true:

- A required CI check fails, or [predeployment](#4-predeployment-testing) evidence is incomplete.
- An open issue labeled `release-blocker`.
- Independent verification is Pending or Fail for a change in the release.
- An unresolved launch dependency in [roadmap.md](../../roadmap.md).

## 7. Evidence template

| Requirement | Scenario | Expected result | Actual result | Environment | Commit | Verifier | Evidence | Status |
|---|---|---|---|---|---|---|---|---|

Status values: **Pass**, **Fail**, **Blocked** (say what blocks it), **Not Run**. Only Pass is evidence that a requirement works.

## 8. Keeping this plan current

Every change reviews this plan and updates it in the same pull request when it introduces or modifies:

- User workflows or acceptance criteria.
- Integration behavior, failure handling, or operational risks.
- Test commands, environments, fixtures, or CI checks.
- Required coverage, verification responsibilities, or release gates.

Individual results stay in the pull request or a linked report. Every pull request's `Test plan` line says **Test plan updated:** what and why, or **No test plan update needed:** why.

## Freeze transaction

The disposable Postgres check covers a consistent read during a concurrent edit, rollback, and connection reuse. It also checks that losing a checked-out connection between queries leaves the next freeze able to commit.

The freeze access SQL test verifies that API accounts cannot execute private freeze functions and that the server role lacks direct table access. The endpoint rehearsal checks authentication, stale review, snapshot replay after a live roster edit, and a missing device report.

The [criterium comparison tests](../../tests/unit/criterium-comparison.test.mjs) exercise the 90% coverage floor, strict 10% uncertainty ceiling, device evidence, one-second time tolerance, and the reasons that exclude a result from comparison.

The endpoint test checks that only the assigned official can load rows, a retry stores one load, and missing device evidence returns UNVERIFIED. A disposable comparison rehearsal freezes 12 synthetic finishers, loads the official rows, and checks PASS, a greater-than-one-second solo-time FAIL, an idempotent retry, and a later snapshot’s post-load marker.

The [freeze endpoint test](../../tests/e2e/freeze-endpoint.spec.ts) replays a road snapshot after a live bib edit and checks both sides of the group cutoff. It also compares a frozen road wave with official rows without requiring lap confirmation. The comparator tests cover explained group gaps and uncertain times.

The [freeze panel test](../../tests/e2e/official-freeze-panel.spec.ts) confirms the reviewed revision, shows the saved result from the response, and reopens the snapshot after reload. It checks the incomplete-device-evidence message. It also checks that the results load on arrival and again after a correction, that losing access clears the results and the review, and that approval stays unavailable while the results and the gun time or crossings on screen come from different versions. The [approval layout test](../../tests/e2e/wave-approval-layout.spec.ts) checks that a clean wave shows Approve results first with the corrections and checks folded, and that a crossing to fix opens Fix something.

The [comparison panel test](../../tests/e2e/official-comparison-panel.spec.ts) checks CSV column mapping, invalidation after a mapping change, and submission of scoring fields only. It also checks pasted rows, duplicate bibs, and reuse of the load ID after a lost reply.
