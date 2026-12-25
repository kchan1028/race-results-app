# Roadmap: Race Results App

This is the only roadmap. Requirements live in [product.md](product.md). Status words follow the [status vocabulary](docs/documentation-guide.md#status-vocabulary); only Verified work counts as complete.

## Delivery status

| Item | Status | Evidence |
|---|---|---|
| Documentation and working rules | Implemented (2026-11-30) | This repository |
| Product brief approved from the spec | Implemented (2026-11-30) | [product.md](product.md) |
| Stack decision | Accepted (2026-11-30) | [ADR 0001](docs/decisions/0001-stack.md) |
| Phase 0 club scope and synthetic fixtures | Verified | [Scope PR](https://github.com/kchan1028/race-results-app/pull/7) and [fixture PR](https://github.com/kchan1028/race-results-app/pull/8) |
| Synthetic timing rehearsal (modules) | Implemented | [Rehearsal spec](tests/e2e/synthetic-timing-rehearsal.spec.ts) |
| Automated console rehearsal | Implemented | [Production timing rehearsal](docs/runbooks/local-setup.md#production-timing-rehearsal) |
| Local app scaffold | Implemented | [Setup runbook](docs/runbooks/local-setup.md) and [home smoke test](tests/e2e/home.spec.ts) |
| Race roster schema | Implemented | [Roster migration and test](docs/data-model.md) |
| Event staff assignment storage | Implemented | [Assignment migration and tests](docs/data-model.md#event-staff-assignments) |
| Append-only crossing history | Implemented | [Crossing migration and test](docs/data-model.md#crossing-history) |
| Dark mode | Implemented | [Appearance browser tests](tests/e2e/appearance.spec.ts) |
| Event publication database rules | Implemented | [Publication SQL tests](supabase/tests/event_publication.sql) |
| Log of changes to released results | Implemented | [Change log SQL tests](supabase/tests/result_change_log.sql) and [screen tests](tests/e2e/results-sign-off.spec.ts) |
| Official sign-off | Implemented. Every event is a pilot until the project owner changes it, so public pages still say Provisional. | [Sign-off SQL tests](supabase/tests/result_sign_off.sql) and [screen tests](tests/e2e/results-sign-off.spec.ts) |
| Public event directory, provisional results, and organizer visibility | Implemented | [Public event design](docs/designs/public-event-results.md). Verified locally with fictional data. |
| Five-step event setup | Implemented | [Setup browser test](tests/e2e/promoter-event-setup.spec.ts) |
| Timing MVP (Phase 1) | Planned | |
| Device finish evidence | Implemented | [Evidence migration and tests](docs/data-model.md#device-finish-evidence) |
| Device finish report queuing | Implemented | [Browser outbox tests](tests/e2e/timing-outbox.spec.ts) |
| Timing console End Wave and reopen | Implemented | [End Wave browser test](tests/e2e/timing-end-wave.spec.ts) |
| Stored device finish report comparison | Implemented | [Database comparison and tests](docs/data-model.md#device-finish-evidence) |
| Official entry of paper finish counts | Implemented | [Paper-count database tests](supabase/tests/record_paper_finish_count.sql) |
| Live device finish evidence status | Implemented | [Evidence rules and tests](docs/data-model.md#device-finish-evidence) |
| Supabase timing write adapter | Implemented | [Mapping and retry tests](tests/unit/timing-sync.test.mjs) |
| Staff links and assigned wave review index | Implemented | [Navigation browser tests](tests/e2e/staff-wave-navigation.spec.ts) |
| Staff email-code sign-in and tools by role | Implemented | [Sign-in browser tests](tests/e2e/staff-sign-in.spec.ts) and [staff navigation tests](tests/e2e/staff-wave-navigation.spec.ts) |
| Signed-in timing sync trigger | Implemented | [Sync trigger tests](tests/unit/signed-in-sync.test.mjs) |
| Crossing device sequence storage | Implemented | [Device sequence schema and browser outbox](docs/data-model.md#crossing-device-sequence) |
| Assigned official approval for a replacement timing device | Implemented: approval, open-wave list, phone id and approval screens, and recording only on the approved phone. A replaced phone that cannot reach the server may keep recording until its next assignment list; the owner decided on 2026-12-09 not to block offline recording for this, since frozen results ignore those crossings. | [Handoff SQL tests](supabase/tests/approve_timing_device_handoff.sql), [approval screen tests](tests/e2e/replacement-approval-screen.spec.ts), [approved-phone tests](tests/e2e/approved-phone-recording.spec.ts) |
| Timing device windows | Implemented | [Timing device migration and tests](docs/data-model.md#timing-device-windows) |
| Timing device binding storage | Implemented | [Binding migration and tests](docs/data-model.md#timing-device-bindings) |
| Offline timing console capture and sync | Implemented | [Capture and retry browser test](tests/e2e/timing-console-capture.spec.ts) |
| Timing console touch keypad and keyboard Mark | Implemented | [Timing console browser test](tests/e2e/timing-console-capture.spec.ts) |
| Reopen a prepared timing wave offline | Implemented | [Production browser check](docs/runbooks/local-setup.md#offline-timing-reload-check) |
| Timing-write access policies | Implemented | [Policy migration and tests](docs/data-model.md#timing-device-bindings) |
| Timing operator identity check | Implemented | [Private check and tests](docs/data-model.md#timing-device-bindings) |
| Race start history | Implemented | [Race start migration and tests](docs/data-model.md#race-start-history) |
| List a criterium’s lap rulings with the results, and confirm them by freezing | Implemented | [Freeze panel browser test](tests/e2e/official-freeze-panel.spec.ts) and [freeze endpoint test](tests/e2e/freeze-endpoint.spec.ts) |
| Criterium lap confirmation storage | Implemented | [Confirmation migration and tests](docs/data-model.md#criterium-lap-confirmations) |
| Wave wrap-up readiness rules | Implemented | [Readiness tests](tests/unit/race-readiness.test.mjs) |
| Registration import function (organizer only, all or nothing) | Implemented | [Import database tests](supabase/tests/import_event_entries.sql) |
| Organizer event list for registration import | Implemented | [Import database tests](supabase/tests/import_event_entries.sql) |
| Role access and privacy check before a real rider import ([launch criteria](product.md#launch-criteria)) | Verified (2026-12-10) | [API exposure test](supabase/tests/api_role_exposure.sql), [rider field tests](supabase/tests/rider_private_fields.sql), checked on the [local Supabase stack](docs/runbooks/local-setup.md#run-the-whole-app-locally) |
| Private rider licence and birth year, organizer role | Implemented | [Rider fields tests](supabase/tests/rider_private_fields.sql) |
| Registration CSV preview (rider import, no storage yet) | Implemented | [Import tests](tests/unit/registration-import.test.mjs) |
| Rider import preview and organizer save screen (`/admin/import`) | Implemented | [Screen tests](tests/e2e/rider-import-screen.spec.ts) |
| Crossing placement order | Implemented | [Order tests](tests/unit/crossing-order.test.mjs) |
| Crossing review selection | Implemented | [Result input tests](tests/unit/result-inputs.test.mjs) |
| Timer Undo server boundary | Implemented | [Policy tests](supabase/tests/timing_write_policies.sql) |
| One-tap start on the starter’s phone | Implemented | [Starter browser tests](tests/e2e/starter-phone-capture.spec.ts) and [database policy tests](supabase/tests/starter_phone_capture.sql) |
| Save and correct a wave’s gun time on Wave review | Implemented | [Browser tests](tests/e2e/timing-official-review.spec.ts) and [database policy tests](supabase/tests/record_race_start.sql) |
| Elapsed wave clock with automatic start updates on the timer console | Implemented | [Timing console browser test](tests/e2e/timing-console-capture.spec.ts) |
| Timing console Undo | Implemented | [Undo browser tests](tests/e2e/timing-console-capture.spec.ts) |
| Unresolved sprint corrections | Implemented | [Crossing history](docs/data-model.md#crossing-history) and [console test](tests/e2e/timing-console-capture.spec.ts) |
| Road finish groups and category scoring | Implemented | [Road scoring tests](tests/e2e/road-results.spec.ts) |
| Frozen result snapshot storage | Implemented | [Snapshot schema and tests](docs/data-model.md#frozen-result-snapshots) |
| Live wave wrap-up evidence query | Implemented | [Database tests](supabase/tests/race_confirmations.sql) |
| Manual rider rulings on Wave review | Implemented | [Review browser tests](tests/e2e/timing-official-review.spec.ts) and [database policy tests](supabase/tests/record_entry_ruling.sql). |
| Entry ruling history | Implemented | [Ruling migration and tests](docs/data-model.md#entry-rulings) |
| Remove a mistaken crossing on Wave review | Implemented | [Removal tests](supabase/tests/remove_official_crossing.sql) |
| Correct a measured crossing’s bib on Wave review | Implemented | [Browser test](tests/e2e/measured-bib-correction.spec.ts) and [database policy test](supabase/tests/correct_measured_bib.sql) |
| Official timing review and unmeasured placements | Implemented | [Review browser test](tests/e2e/timing-official-review.spec.ts) |
| Freeze and reopen criterium and road results | Implemented | [Freeze panel browser test](tests/e2e/official-freeze-panel.spec.ts) |
| One-step approval screen on Wave review | Implemented | [Layout](tests/e2e/wave-approval-layout.spec.ts) and [freeze panel](tests/e2e/official-freeze-panel.spec.ts) browser tests |
| Automatic approval of clean waves | Implemented | [Database tests](supabase/tests/automatic_wave_approval.sql), [endpoint test](tests/e2e/freeze-endpoint.spec.ts) and [End Wave browser test](tests/e2e/timing-end-wave.spec.ts) |
| Compare frozen road and criterium results with mapped CSV or pasted official rows | Implemented | [Comparison panel browser test](tests/e2e/official-comparison-panel.spec.ts) |
| Series setup and public standings | Implemented | [Setup tests](tests/e2e/series-setup-screen.spec.ts), [standings tests](tests/unit/series-standings.test.mjs) and [production rehearsal](docs/runbooks/local-setup.md#production-timing-rehearsal) |
| Series and federation exports (Phase 1.5) | Planned | |
| Computer vision (Phase 2) | Planned | |
| Offline timing storage | Implemented | [Browser storage tests](tests/e2e/timing-outbox.spec.ts) |

## Delivery approach

Small pull requests, each tested and independently verified ([test plan](docs/testing/test-plan.md)). Each phase ends at a gate. Phase 0 has separate gates for schema and engine work and for console work. The spec estimates about 18 weeks to a trusted manual product, then computer vision. The spec's roadmap diagram was not carried over, so the phases below are taken from its text.

## Phase 0: Establish the case to build

- **Goal:** settle the questions that shape the build and collect test data.
- **Work:** record the approved club scope ([OD-5](product.md#od-5-club-tool-or-product)), add synthetic road and criterium fixtures, and run a synthetic timing rehearsal. Collect feedback from Carlos when available. Track federation exports and the public domain under [open decisions](product.md#open-decisions).
- **Schema and engine gate:** verify the club scope and commit synthetic fixtures before schema work. The club trial’s [manual road group rule](product.md#results-rules) is set. OD-7 remains open.
- **Console gate:** Use the [synthetic finish rehearsal](docs/testing/test-plan.md#automated-timing-rehearsal) to develop the console. Pass the scenario on the production console before the Omnium rehearsal. Workflow observation and volunteer effort estimates can inform later changes. [Owner decision](product.md#console-development-rehearsal).

## Phase 1: Timing MVP

- **Goal:** privately time selected Berkeley Omnium waves alongside OnTheDay. [First-release scope](product.md#scope-of-the-first-release).
- **Work (P0):** scaffold the app and CI, build the race data model and results engine, then follow the console gate. Build basic promoter event setup, offline timing, sign-in and privacy controls, rider import, manual rulings and the frozen-results comparison. Rehearse before the Omnium.
- **Exit gate:** verify the Omnium shadow run against the [approved comparison criteria](docs/designs/club-mvp-shadow-mode.md#success-criteria). OnTheDay remains official.

## Phase 1.5: Series and federation exports

- **Goal:** series standings and federation exports.
- **Work (P1):** deliver the [features deferred from Phase 1](product.md#scope-of-the-first-release), including [public event search, race result pages and event visibility settings](docs/designs/public-event-results.md), plus series standings and federation exports. The five-step event setup is Implemented. A released wave can download its results as a CSV. Series setup, the public standings page and official sign-off are Implemented. Confirm the USA Cycling upload format under OD-6.
- **Exit gate:** standings and exports Verified against a past series. This phase stays Planned until that gate is met.

## Phase 2: Computer vision

- **Goal:** cut manual timing work and catch misses, with an official reviewing every proposed result ([CV requirements](product.md#phase-2-computer-vision-requirements-p2)).
- **Work (P2):** slit-scan photo finish first, then bib recognition and the review queue, then rider tracking and lap counting.
- **Exit gate:** the CV success measures in product.md met before CV results are trusted.

## Priority definitions

- **P0:** required for the phase's exit gate.
- **P1:** expected in the phase; may slip with an owner decision.
- **P2:** later, only from observed demand.

## Responsibilities

| Role | Owns |
|---|---|
| project owner | Scope, priorities, approvals |
| Author (person or agent) | Building a change and its tests |
| Independent verifier | Reviewing and verifying a change it did not write |

## Critical risks and decision points

Open blockers and decisions about priority or delivery, recorded with date, owner, why it matters, what can proceed, and when to revisit (format as in [product.md open decisions](product.md#open-decisions)).

| Risk or decision | Raised | Owner | Blocks | Revisit |
|---|---|---|---|---|
| Wrong results published publicly | 2026-11-30 | project owner | Trust with promoters | Keep Phase 1 results private. Require the public pilot and sign-off controls before public use. |
| No connectivity at the venue | 2026-11-30 | project owner | Live timing | Offline-first console; live results catch up after sync |
| Device clock drift | 2026-11-30 | project owner | Correct times, especially time trials | Clock sync at race start; offset stored per crossing |
| Officials won't adopt it | 2026-11-30 | project owner | Use beyond the club | Design with a chief judge (OD-7) |
| Liability for results disputes | 2026-11-30 | project owner | Public launch | Terms of service: promoter and officials own the official result |
| CV privacy (filming riders) | 2026-11-30 | project owner | Phase 2 | Signage, 30-day video retention, waiver language, no face recognition |
| Scope creep into registration and payments | 2026-11-30 | project owner | MVP pace | Import from BikeReg; revisit once results are solid |
| Private deployment: local only for now | 2026-12-09 | project owner | Using the app on phones away from the machine that runs it, and the club rehearsal | The owner chose to run the app only locally for now ([local stack](docs/runbooks/local-setup.md#run-the-whole-app-locally)); no hosted Supabase or Vercel project is created. Revisit before the Omnium rehearsal, when the design asks for a go-ahead for a private deployment by 2027-03-01. |
| Club workflow and volunteer effort | 2026-11-30 | project owner | Race-day adoption | Collect feedback and measure real effort when a club rehearsal is available |

## Next actions

1. Repeat the [production timing rehearsal](docs/runbooks/local-setup.md#production-timing-rehearsal) before the Omnium rehearsal.
