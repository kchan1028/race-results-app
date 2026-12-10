# Codebase map

<!-- codebase-map: commit=70800d0b429d date=2026-12-01 -->

Where to start reading for a change, which tests cover each area, and constraints that are easy to miss. It is navigation: open the files it names and check the current code before changing anything. Design is in [architecture.md](architecture.md); rules are in the [coding guide](coding-guide.md).

When a change makes an entry untrue, fix it in the same pull request. If this map and the code disagree, the code wins.

## How the pieces fit

Next.js serves the home route from `src/app/`. The Phase 0 fixtures and the browser smoke test run locally and in CI.

## By task area

| Area | Start here | Shared rules | Tests |
|---|---|---|---|
| Freeze transaction | [Server database client](../src/server/freeze-database.ts) | [Freeze decision](decisions/0003-freeze-shadow-results-on-server.md) | Disposable Postgres transaction check |
| Device finish controls | [End Wave control](../src/app/time/end-wave-control.tsx) | [Device finish evidence](data-model.md#device-finish-evidence) | [Browser test](../tests/e2e/timing-end-wave.spec.ts) |
| Offline timing reload | [Timing page cache](../public/timing-offline.js) | [Local rehearsal](runbooks/local-setup.md#offline-timing-reload-check) | [Production check](../tests/rehearsal/timing-offline-reload.spec.ts) |
| Timing outbox | [Browser storage](../src/client/outbox/index.ts) | [Offline and sync requirements](../product.md#quality-requirements) | [Storage browser tests](../tests/e2e/timing-outbox.spec.ts) |
| Local stack | [Supabase config](../supabase/config.toml), [loopback start](../scripts/local-stack-start.sh), [local staff script](../scripts/local-staff.sh) | [Local setup](runbooks/local-setup.md#run-the-whole-app-locally) | Manual: [local setup](runbooks/local-setup.md#run-the-whole-app-locally) |
| Production timing rehearsal | [Runner](../scripts/rehearse-timing.sh) | [Local setup](runbooks/local-setup.md#production-timing-rehearsal) | [Playwright scenario](../tests/rehearsal/production-timing.spec.ts) |
| Official wave index | [Review index](../src/app/review/page.tsx), [assigned wave query](../supabase/migrations/20261205124000_list_official_review_waves.sql) | [Roles](../product.md#roles-p0) | [Navigation test](../tests/e2e/staff-wave-navigation.spec.ts) |
| Official timing review screen | [Wave review](../src/app/time/[raceId]/review/wave-review.tsx), [gun-time form](../src/app/time/[raceId]/review/gun-time-control.tsx), [rider rulings](../src/app/time/[raceId]/review/entry-rulings-panel.tsx) | [Wrap-up requirements](../product.md#timing-console-p0) | [Review browser test](../tests/e2e/timing-official-review.spec.ts) |
| Freeze endpoint | [Route](../src/app/api/waves/[raceId]/freeze/route.ts) | [Freeze decision](decisions/0003-freeze-shadow-results-on-server.md) | [SQL access tests](../supabase/tests/freeze_server_access.sql) |
| Timing console capture | [Timing console](../src/app/time/timing-console.tsx), [bib keypad and capture form](../src/app/time/capture-form.tsx) | [Timing console requirements](../product.md#timing-console-p0) | [Offline capture browser test](../tests/e2e/timing-console-capture.spec.ts) |
| App scaffold | [Home route](../src/app/page.tsx), [root layout](../src/app/layout.tsx) | [Stack ADR](decisions/0001-stack.md) | [Home smoke test](../tests/e2e/home.spec.ts) |
| Frozen results comparison | [Verdict rules](../src/shared/diff/criterium-comparison.ts) | [Trial success criteria](designs/club-mvp-shadow-mode.md#success-criteria) | [Comparison tests](../tests/unit/criterium-comparison.test.mjs) |
| Criterium replay | [Scoring inputs and places](../src/shared/engine/criterium-results.ts) | [Results rules](../product.md#results-rules) | [Scoring tests](../tests/e2e/criterium-frozen-results.spec.ts) |
| Road scoring | [Finish groups and category places](../src/shared/engine/road-results.ts) | [Manual road timing rule](../product.md#results-rules) | [Road scoring tests](../tests/e2e/road-results.spec.ts) |
| Criterium finisher ranking | [Ranking](../src/shared/engine/criterium-finishers.ts) | [Results rules](../product.md#results-rules) | [Ranking tests](../tests/unit/criterium-finishers.test.mjs) |
| Race roster schema | [Roster migration](../supabase/migrations/20261201130000_race_roster.sql) | [Data model](data-model.md) | [Database test](../supabase/tests/race_roster.sql) |
| Event visibility | [Visibility settings](../src/app/admin/events/visibility/page.tsx) | [Publication access](../SECURITY.md) | [Visibility browser test](../tests/e2e/event-visibility.spec.ts) |
| Promoter event creation | [Create an event](../src/app/admin/events/new/page.tsx), [organization assignments and event creation](../supabase/migrations/20261209170000_create_organized_event.sql) | [Events](../product.md#events-p0) | [SQL tests](../supabase/tests/create_organized_event.sql) |
| Event staff assignments | [Assignment migration](../supabase/migrations/20261202153000_event_staff_assignments.sql) | [Data model](data-model.md#event-staff-assignments) | [Database tests](../supabase/tests/event_staff_assignments.sql) |
| Device finish evidence | [Browser outbox](../src/client/outbox/index.ts), [evidence migration](../supabase/migrations/20261201180000_device_wave_events.sql) | [Data model](data-model.md#device-finish-evidence) | [Outbox tests](../tests/e2e/timing-outbox.spec.ts), [evidence tests](../supabase/tests/device_wave_events.sql) |
| Device finish report comparison | [Comparison function](../supabase/migrations/20261202140000_compare_device_finish_reports.sql) | [Data model](data-model.md#device-finish-evidence) | [SQL tests](../supabase/tests/compare_device_finish_reports.sql) |
| Paper finish count | [Wave review form](../src/app/time/[raceId]/review/paper-count-form.tsx) | [Finish evidence](data-model.md#device-finish-evidence) | [SQL tests](../supabase/tests/record_paper_finish_count.sql) |
| Device finish evidence status | [Status function](../supabase/migrations/20261203100000_device_finish_evidence_status.sql) | [Data model](data-model.md#device-finish-evidence) | [SQL tests](../supabase/tests/compare_device_finish_reports.sql) |
| Replacement approval | [Approval function](../supabase/migrations/20261206153000_approve_timing_device_handoff.sql) | [Device windows](data-model.md#timing-device-windows) | [SQL tests](../supabase/tests/approve_timing_device_handoff.sql) |
| Open replacement waves | [Open-handoff list](../supabase/migrations/20261207100000_list_open_device_handoffs.sql) and [assignment role](../supabase/migrations/20261207110000_timing_assignment_device_role.sql) | [Device windows](data-model.md#timing-device-windows) | [SQL tests](../supabase/tests/list_open_device_handoffs.sql) |
| Timing device windows | [Device migration](../supabase/migrations/20261201170000_race_devices.sql) | [Data model](data-model.md#timing-device-windows) | [Device tests](../supabase/tests/race_devices.sql) |
| Timing device bindings | [Binding migration](../supabase/migrations/20261202160000_race_device_timers.sql) | [Data model](data-model.md#timing-device-bindings) | [Assignment and binding tests](../supabase/tests/event_staff_assignments.sql) |
| Timing console assignments | [Assignment query](../supabase/migrations/20261204130000_timing_console_assignments.sql) | [Device binding rules](data-model.md#timing-device-bindings) | [Policy tests](../supabase/tests/timing_write_policies.sql) |
| Timing operator identity | [Operator check](../supabase/migrations/20261202163000_timing_operator_identity.sql) | [Data model](data-model.md#timing-device-bindings) | [Database tests](../supabase/tests/event_staff_assignments.sql) |
| Appearance | [Root layout](../src/app/layout.tsx), [app bar](../src/app/app-bar.tsx), [theme toggle](../src/app/theme-toggle.tsx), [color tokens](../src/app/globals.css) | [Design system](../DESIGN.md#colors) | [Appearance browser tests](../tests/e2e/appearance.spec.ts) |
| Staff tools by role | [App bar](../src/app/app-bar.tsx), [staff tools provider](../src/app/staff-tools.tsx), [role lookup](../supabase/migrations/20261210160000_list_my_staff_tools.sql) | [Roles](../product.md#roles-p0) | [Navigation browser tests](../tests/e2e/staff-wave-navigation.spec.ts) and [SQL tests](../supabase/tests/staff_tools.sql) |
| Staff sign-in | [Sign-in page](../src/app/sign-in/page.tsx), [browser client](../src/client/supabase.ts), [shared-device session rules](../src/client/staff-session.ts) | [Roles](../product.md#roles-p0) | [Sign-in browser tests](../tests/e2e/staff-sign-in.spec.ts) |
| Replacement approval screen | [Approval screen](../src/app/review/handoff/page.tsx) | [OD-10](../product.md#od-10-replacement-phone-approval) | [Browser tests](../tests/e2e/replacement-approval-screen.spec.ts) |
| Approved-phone recording | [Timing console](../src/app/time/timing-console.tsx) | [OD-10](../product.md#od-10-replacement-phone-approval) | [Browser tests](../tests/e2e/approved-phone-recording.spec.ts) |
| Phone id for a replacement | [Pairing screen](../src/app/time/pair/page.tsx), [phone id store](../src/client/phone-device.ts) | [OD-10](../product.md#od-10-replacement-phone-approval) | [Browser tests](../tests/e2e/phone-pairing-screen.spec.ts) |
| Elapsed wave clock | [Wave clock](../src/app/time/wave-clock.tsx), [assignment query](../supabase/migrations/20261205115000_timing_assignment_gun_time.sql) | [Timing console requirements](../product.md#timing-console-p0) | [Browser test](../tests/e2e/timing-console-capture.spec.ts), [policy tests](../supabase/tests/timing_write_policies.sql) |
| Timer Undo boundary | [Undo migration](../supabase/migrations/20261205114000_timing_undo_boundary.sql) | [Crossing history](data-model.md#crossing-history) | [Policy tests](../supabase/tests/timing_write_policies.sql) |
| Timing-write policies | [Policies](../supabase/migrations/20261204100000_timing_write_policies.sql) | [Data model](data-model.md#timing-device-bindings) | [Policy tests](../supabase/tests/timing_write_policies.sql) |
| Crossing device sequence | [Browser outbox](../src/client/outbox/index.ts), [sequence migration](../supabase/migrations/20261201185000_crossing_device_sequence.sql) | [Data model](data-model.md#crossing-device-sequence) | [Outbox tests](../tests/e2e/timing-outbox.spec.ts), [sequence tests](../supabase/tests/crossing_device_sequence.sql) |
| Crossing history | [Crossing migration](../supabase/migrations/20261201140000_crossing_history.sql) | [Data model](data-model.md#crossing-history) | [Crossing database test](../supabase/tests/crossing_history.sql) |
| Official finish placements | [Placement migration](../supabase/migrations/20261204132000_official_video_placement.sql) | [Crossing history](data-model.md#crossing-history) | [Placement tests](../supabase/tests/official_video_placement.sql) |
| Unresolved sprint storage | [Sprint migration](../supabase/migrations/20261203113000_crossing_unresolved_sprint.sql), [timing sender](../src/client/outbox/supabase.ts) | [Crossing history](data-model.md#crossing-history) | [Database checks](../tests/e2e/crossing-device-sequence.spec.ts), [sender checks](../tests/e2e/timing-supabase-sender.spec.ts) |
| Entry rulings | [Ruling migration](../supabase/migrations/20261201150000_entry_rulings.sql), [official save and list functions](../supabase/migrations/20261205123000_record_entry_ruling.sql) | [Data model](data-model.md#entry-rulings) | [History tests](../supabase/tests/entry_rulings.sql), [official write tests](../supabase/tests/record_entry_ruling.sql) |
| Criterium lap confirmations | [Confirmation migration](../supabase/migrations/20261203103000_race_confirmations.sql), [confirmation function](../supabase/migrations/20261205123500_confirm_wave_lap_exceptions.sql), [review form](../src/app/time/[raceId]/review/lap-confirmation-form.tsx) | [Data model](data-model.md#criterium-lap-confirmations) | [History tests](../supabase/tests/race_confirmations.sql), [official confirmation tests](../supabase/tests/confirm_wave_lap_exceptions.sql) |
| Starter phone | [Start a wave](../src/app/start/page.tsx), [starter assignment and save](../supabase/migrations/20261205122000_starter_phone_capture.sql) | [Timing console requirements](../product.md#timing-console-p0) | [Browser tests](../tests/e2e/starter-phone-capture.spec.ts), [policy tests](../supabase/tests/starter_phone_capture.sql) |
| Race start history | [Race start migration](../supabase/migrations/20261201160000_race_start_history.sql), [official gun-time function](../supabase/migrations/20261205120000_record_race_start.sql) | [Data model](data-model.md#race-start-history) | [Race start history tests](../supabase/tests/race_start_history.sql), [official save tests](../supabase/tests/record_race_start.sql) |
| Registration import function | [Import migration](../supabase/migrations/20261205110000_import_event_entries.sql) | [Data model](data-model.md#registration-import) | [Database tests](../supabase/tests/import_event_entries.sql) |
| Import event selection | [Organizer event query](../supabase/migrations/20261205113000_list_my_import_events.sql) | [Registration import access](data-model.md#registration-import) | [Database tests](../supabase/tests/import_event_entries.sql) |
| Rider import screen | [Preview](../src/app/admin/import/import-preview.tsx), [organizer save](../src/app/admin/import/save-import.tsx), [shared status icon](../src/app/status-icon.tsx), also used by the timing console and Wave review | [Rider import UX](ux-spec.md#rider-import) | [Screen tests](../tests/e2e/rider-import-screen.spec.ts) |
| Registration import preview | [CSV reader](../src/shared/import/csv.ts) and [registration allowlist](../src/shared/import/registrations.ts) | [Events requirement](../product.md#events-p0), [club design D8](designs/club-mvp-shadow-mode.md) | [Import tests](../tests/unit/registration-import.test.mjs) |
| Crossing order | [Placement order](../src/shared/engine/crossing-order.ts) | [Results rules](../product.md#results-rules) | [Order tests](../tests/unit/crossing-order.test.mjs) |
| Shared result inputs | [Version selection](../src/shared/engine/result-inputs.ts) | [Results rules](../product.md#results-rules) | [Selection tests](../tests/unit/result-inputs.test.mjs) |
| Measured bib correction | [Correction form](../src/app/time/[raceId]/review/bib-correction-form.tsx), [correction function](../supabase/migrations/20261205125000_correct_measured_bib.sql) | [Timing console requirements](../product.md#timing-console-p0) | [Browser test](../tests/e2e/measured-bib-correction.spec.ts), [database test](../supabase/tests/correct_measured_bib.sql) |
| Crossing removal | [Wave review form](../src/app/time/[raceId]/review/remove-crossing-form.tsx) | [Crossing history](data-model.md#crossing-history) | [SQL tests](../supabase/tests/remove_official_crossing.sql) |
| Crossing review | [Crossing selection](../src/shared/engine/result-inputs.ts) | [Club trial timing rules](../product.md#timing-console-p0) | [Selection tests](../tests/unit/result-inputs.test.mjs), [readiness checks](../tests/e2e/race-readiness.spec.ts) |
| Wave wrap-up readiness | [Readiness function](../src/shared/engine/race-readiness.ts) | [Freeze decision](decisions/0003-freeze-shadow-results-on-server.md) | [Readiness tests](../tests/unit/race-readiness.test.mjs) |
| Official wave review | [Official review query](../supabase/migrations/20261205121000_official_review_gun_time.sql) | [Wave wrap-up evidence](data-model.md#wave-wrap-up-evidence) | [SQL tests](../supabase/tests/race_confirmations.sql) |
| Frozen result snapshots | [Snapshot migration](../supabase/migrations/20261204134000_result_snapshots.sql) | [Freeze decision](decisions/0003-freeze-shadow-results-on-server.md) | [SQL tests](../supabase/tests/result_snapshots.sql) |
| Freeze scoring inputs | [Private input query](../supabase/migrations/20261204135000_read_freeze_inputs.sql) | [Freeze decision](decisions/0003-freeze-shadow-results-on-server.md) | [SQL tests](../supabase/tests/race_confirmations.sql) |
| Criterium freeze panel | [Freeze screen](../src/app/time/[raceId]/review/freeze-panel.tsx) | [Freeze decision](decisions/0003-freeze-shadow-results-on-server.md) | [Browser test](../tests/e2e/official-freeze-panel.spec.ts) |
| Wave wrap-up evidence | [Private query](../supabase/migrations/20261203110000_wave_wrap_up_evidence.sql) | [Data model](data-model.md#wave-wrap-up-evidence) | [SQL tests](../supabase/tests/race_confirmations.sql) |
| Official comparison preview | [Wave review panel](../src/app/time/[raceId]/review/official-results-panel.tsx) | [Private trial](../product.md#scope-of-the-first-release) | [Browser tests](../tests/e2e/official-comparison-panel.spec.ts) |
| Official comparison loads | [Load migration](../supabase/migrations/20261204135500_official_result_loads.sql) | [Official comparison data](data-model.md#official-comparison-rows) | [SQL tests](../supabase/tests/official_result_loads.sql) |
| Official comparison route | [Official results endpoint](../src/app/api/waves/[raceId]/official-results/route.ts) | [Official comparison data](data-model.md#official-comparison-rows) | [Endpoint test](../tests/e2e/freeze-endpoint.spec.ts) |
| Synthetic races | [Fixture module](../tests/fixtures/synthetic-races.mjs) | [Results rules](../product.md#results-rules) | [Fixture integrity tests](../tests/fixtures/synthetic-races.test.mjs) |
| Synthetic event setup | [Event seed](../supabase/seed.sql) | [Local setup](runbooks/local-setup.md#synthetic-race-days) | [Seed test](../supabase/tests/synthetic_seed.sql) |
| Demo race weekend | [Demo seed](../supabase/demo/demo-seed.sql), [import file](../supabase/demo/twilight-import.csv), `scripts/local-demo-data.sh` | [Local setup](runbooks/local-setup.md#demo-race-weekend) | [Demo seed test](../supabase/tests/demo/demo_seed.sql), [import preview test](../tests/unit/registration-import.test.mjs) |
| Documentation links | `scripts/check-doc-links.mjs` | | [Link check tests](../tests/unit/check-doc-links.test.mjs), `.github/workflows/docs.yml` |

The [timing sync routine](../src/client/outbox/sync.ts) and [Supabase sender](../src/client/outbox/supabase.ts) have [unit coverage](../tests/unit/timing-sync.test.mjs) for ordering, acknowledgments, database field mapping and refused writes. The [signed-in sync starter](../src/client/outbox/signed-in.ts) sends the queue only while a timer is signed in and the device is online ([tests](../tests/unit/signed-in-sync.test.mjs)).

## Constraints that are easy to miss

- The agent instructions are local and untracked. The shipping script reads its settings from the main checkout.

## Tests and commands

See the [test plan](testing/test-plan.md#commands).
