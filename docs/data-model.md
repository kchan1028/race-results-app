# Race data model

The first migration defines the roster for a private road race or criterium. Each Omnium day is its own event. A bib can repeat across event days. A race wave is one group that starts together and can contain several scoring categories.

| Table | Columns and constraints |
|---|---|
| `organizations` | UUID `id`, nonblank `name`. One organization can own several events. |
| `events` | UUID `id`, `organization_id`, `name`, `event_date` (local calendar date), `venue`, `timezone`, and `discipline` (`road` or `criterium`). The organization is indexed. |
| `races` | UUID `id`, `event_id`, `name`, `scheduled_start_ms` (UTC epoch milliseconds), and a positive `lap_count` or `distance_meters`, or both. |
| `categories` | UUID `id`, `race_id`, and `name` unique within the wave. |
| `riders` | UUID `id`, nonblank `name`, and private optional `licence_number` and `birth_year` (1900 to 2100). A licence is stored without whitespace. Riders belong to the `organization_id` that imported them, and a licence is unique per organization, ignoring case; riders without an organization (fixtures) keep a global licence rule. A missing licence never matches another rider. The [rider organization migration](../supabase/migrations/20261205105000_rider_organization.sql) adds the scope. Rider IDs can be reused across events. Added by the [rider fields migration](../supabase/migrations/20261205100000_rider_private_fields.sql). |
| `entries` | UUID `id`, `event_id`, `race_id`, `category_id`, `rider_id`, positive integer `bib`, and optional `team`. The wave must belong to the event, and the category must belong to the wave. Bibs are unique per event, and riders can enter each wave once. Indexed by wave and category, and by rider. |

IDs default to generated UUIDs. Foreign keys prevent deleting a referenced parent. The roster migration enables row-level security and removes API-role grants on all six tables. Access policies and imports are Planned. Use only synthetic riders until role access and privacy are verified.

The [roster migration](../supabase/migrations/20261201130000_race_roster.sql) and [database test](../supabase/tests/race_roster.sql) are the source for these constraints.

## Series

A club can store a series, the points for each place, tie-break rules in order, and the events in that series. The [series migration](../supabase/migrations/20261223210000_series_points.sql) adds the tables. The [standings engine](../src/shared/engine/series-standings.ts) calculates standings from the same rules. The [public series read](../supabase/migrations/20261225110000_public_series_read.sql) gives the server the released results of a series’ public, published events; the [server function](../src/server/public-results.ts) runs the calculation each time the [standings page](../src/app/(public)/series/[seriesId]/standings/page.tsx) loads.

| Table | Columns and constraints |
|---|---|
| `series` | UUID `id`, `organization_id`, nonblank `name`, and `setup_version`, which goes up with each saved edit. The club and id together are unique. |
| `series_points` | `series_id`, a positive `place`, and `points` of zero or more. Each place is listed once. Two places can share a points value. |
| `series_tie_breaks` | `series_id`, a positive `sort_order`, and a `rule`: `most wins` or `best last result` ([rule check](../supabase/migrations/20261225100000_series_tie_break_rules.sql)). The same rule is listed once. |
| `series_events` | `event_id` is the primary key, so an event belongs to one series. Also `series_id`, `organization_id`, and a positive whole `points_multiplier` that defaults to 1. A value of 2 is the double-points case. The series and the event must belong to that same club. |

The migration adds a unique key on `events (organization_id, id)` for that club check. Deleting a club, series, or event that is still referenced is refused. Row-level security is on, and API roles have no table grants. A club’s organizers read and save a series through the [series setup functions](../supabase/migrations/20261225130000_series_setup.sql). A save replaces the points, tie-break rules and events together. A save based on an older `setup_version` is refused, unless the stored setup already matches it, so a retry after a lost reply is safe. There is no standings table. Official sign-off is still a later step, and each category still belongs to one wave.

The [series tests](../supabase/tests/series_points.sql) cover one series per event, another club's event, a repeated place, a blank or unknown rule, a zero multiplier, and API-role grants. The [setup tests](../supabase/tests/series_setup.sql) cover who can save, replacing a setup, a retry, a stale retry, and refused saves.

## Registration import

The [import function](../supabase/migrations/20261205110000_import_event_entries.sql) `import_event_entries(event, rows)` saves a previewed registration file for one event. Only a signed-in organizer of that event can call it, and it returns only the added, updated and unchanged counts.

The [import event query](../supabase/migrations/20261205113000_list_my_import_events.sql) returns the IDs, names and dates of events assigned to the signed-in organizer. It lists newer events first.

- One call is one transaction. A problem in any row raises an error naming that row, and nothing is written.
- Riders match on licence number within the event's organization, ignoring case and surrounding whitespace. One club's import never links to or changes another club's riders. A row without a licence keeps the existing rider on its bib only if that rider has no licence either. Otherwise it creates a new rider.
- Entries match on event and bib. A category name must match exactly one category among the event's waves.
- A bib or licence repeated in the file, a missing bib or name, and an unknown or ambiguous category are refused.
- A bib that already has crossings cannot move to another rider or wave by import. That needs a logged swap (Planned).

## Event staff assignments

The [staff assignment migration](../supabase/migrations/20261202153000_event_staff_assignments.sql) stores timer and official assignments for specific events. Each row links an event to the account ID in the Supabase-managed `auth.users` table. An account can hold more than one role or work multiple events. Deleting the account removes its assignments. The assignment table enables row-level security and revokes API-role access. The [starter migration](../supabase/migrations/20261205122000_starter_phone_capture.sql) adds the starter role and lists waves in the signed-in starter’s assigned events. The [rider fields migration](../supabase/migrations/20261205100000_rider_private_fields.sql) adds the organizer role for [registration import](#registration-import).

The [database tests](../supabase/tests/event_staff_assignments.sql) use synthetic account IDs and verify the event and account references, allowed roles, account removal and API grants.

## Timing device windows

The [device migration](../supabase/migrations/20261201170000_race_devices.sql) records when a phone can supply crossings for a wave.

| Fields in `race_devices` | Meaning |
|---|---|
| `race_id`, `device_id` | UUIDs identify one phone registration within a wave. A phone may join multiple waves. |
| `role` | Primary or replacement. Each wave can have one primary registration. |
| `active_from_ms`, `active_to_ms` | UTC epoch milliseconds. The start is included and the end is excluded. An open end means the device is still active. |

A database exclusion constraint prevents device windows in the same wave from overlapping. It uses the bundled PostgreSQL `btree_gist` extension for the wave comparison. A replacement can start at the exact instant the previous device ends. The private `replace_race_device` function closes the expected active window and opens the replacement in one transaction. It rejects a stale request and rolls back if the replacement cannot be inserted. The table enables row-level security. The migration revokes API-role access to the table and function while the sign-in policies are Planned.

Until an official approves the wave, the [approval function](../supabase/migrations/20261223190000_official_approval_locks.sql) lets an assigned official switch the active registration to a replacement for the same timer. The transaction records who approved the switch and which device it replaced. The original timer can still sync queued writes from the old phone. Crossings the old phone records after the switch (for example offline, before it loads the new assignment list) are timed after its window closed, so [frozen results](../src/server/prepare-wave-freeze.ts) leave them out for road and criterium alike. The [open-handoff list](../supabase/migrations/20261223190000_official_approval_locks.sql) returns the active device for each wave the signed-in official can still switch, and omits waves an official has approved, other officials’ events, and an active device with no timer binding. The official's [approval screen](../src/app/review/handoff/page.tsx) lists those waves and submits the id from the replacement phone's [pairing screen](../src/app/time/pair/page.tsx).

The [device tests](../supabase/tests/race_devices.sql) verify exact handoff timing, failed replacement rollback, stale request rejection, and overlap prevention.

### Timing device bindings

The [device binding migration](../supabase/migrations/20261202160000_race_device_timers.sql) adds `race_device_timers`. A privileged database caller can link a registered device in a wave to one timer. The event must match the wave, and the account must hold the timer assignment for that event. Removing the assignment or device registration removes the binding. Crossings and their recorded operator IDs stay in history. API roles have no access to the binding table. The [timing assignment query](../supabase/migrations/20261207110000_timing_assignment_device_role.sql) lets each signed-in timer load their own wave and device assignments whose windows have no end time. It returns event and wave names, the beginning of each device window, the gun time from the latest start version if one is saved, and whether the device is the primary or the approved replacement. The [policy tests](../supabase/tests/timing_write_policies.sql) verify what each caller can see. The [assignment and binding tests](../supabase/tests/event_staff_assignments.sql) verify those rules.

The [operator check](../supabase/migrations/20261202163000_timing_operator_identity.sql) requires the signed-in account ID and the operator ID on a write to match the timer bound to that wave and device. A session without an account or a write without a matching binding fails the check. The function runs with its owner’s privileges so policies can read bindings, and only the signed-in role can execute it.

The [timing-write policies](../supabase/migrations/20261204100000_timing_write_policies.sql) let a signed-in timer insert manual crossings and device finish reports only as the operator bound to that wave and device. The database sets the receipt time, timers cannot write placement references, and a correction must come from the device that first captured a manual crossing. A timer can revise a crossing only while the latest version is that timer's own unplaced manual write, so a judge's later version stands. Timers can read back only the client IDs of their own bound writes, which a retry needs to skip a duplicate. Paper reports, CV crossings, judge placements and capture-window checks are Planned. The [policy tests](../supabase/tests/timing_write_policies.sql) cover each refusal.

## Device finish evidence

The [device evidence migration](../supabase/migrations/20261201180000_device_wave_events.sql) stores append-only reports in `device_wave_events`. Each report belongs to a phone registered for that wave.

| Fields | Meaning |
|---|---|
| `client_id`, `race_id`, `device_id` | The write UUID deduplicates retries. The wave and device identify a registration. |
| `kind`, `source` | A device may end or resume recording. A paper report is always an end count. |
| `crossing_count`, `last_seq` | An end report includes the count, which may be zero. Device end reports include the last local sequence number. Paper reports need only the count. Resume reports carry neither. |
| `captured_at_ms`, `received_at`, `entered_by` | Capture time is UTC epoch milliseconds and receipt time defaults to the database clock. The actor UUID identifies who entered the report. |

The [report comparison](../supabase/migrations/20261202140000_compare_device_finish_reports.sql) returns the reported count, stored count and whether they match for one device finish report. It counts original captures for the same device and wave through the report’s [last sequence](#crossing-device-sequence). It returns no row for paper reports, resume events or unknown IDs.

An assigned official can record a paper finish count on Wave review. A report entered after freeze is checked against the captures in the snapshot. A conflicting phone report keeps the comparison unverified.

The [device evidence check](../supabase/migrations/20261203100000_device_finish_evidence_status.sql) returns one status per registered device in the wave. It uses the latest receipt for each report source. A device that resumed needs a new finish report. If the phone has never reported, a paper count can match the sequenced originals currently stored. If the latest phone and paper counts disagree, the check flags a conflict. API roles cannot run either comparison. Frozen snapshot checks are Planned.

The [evidence tests](../supabase/tests/device_wave_events.sql) cover reports from both sources, retry IDs and rejected writes. The [comparison tests](../supabase/tests/compare_device_finish_reports.sql) cover missing captures, late arrivals, zero counts, unrelated crossings and API-role permissions.

The [timing outbox](../src/client/outbox/index.ts) queues a device finish report after the sequenced captures it covers. It saves the count and last sequence for that device and wave in the same transaction. Acknowledged captures still count, and a device with zero captures reports zero for both values. A retry of a queued report keeps the first payload.

The browser retains the most recent device finish for each wave and device after its queued write is acknowledged. The next capture from the console queues a Resume event and the crossing in the same transaction. Reopening explicitly queues only Resume. The local upgrade keeps pending finish reports and capture sequences.

### Timing clock

The [clock query](../supabase/migrations/20261204131000_timing_server_clock.sql) returns server epoch milliseconds to signed-in users. The console compares it with the midpoint of the browser request and stores the estimated device offset with each capture.

## Crossing history

The [crossing migration](../supabase/migrations/20261201140000_crossing_history.sql) stores one row per version in `crossings`. Each version belongs to a wave through `race_id`. The database rejects updates, deletes and truncation. Corrections and deletions append versions. The browser and sync API are Planned.

| Fields | Meaning |
|---|---|
| `crossing_id`, `version`, `previous_version` | UUID and positive integer identify a version. Version 1 starts a record. Each later row references the preceding version in the same wave. |
| `client_id` | Unique UUID assigned to the write. A retry skips the insert when the same client ID, wave, device and operator are already stored. The same ID with any other combination fails. |
| `bib` | Optional positive integer. An unknown bib can be left blank or recorded as entered so it can be corrected later. |
| `captured_at_ms`, `crossed_at_ms`, `clock_offset_ms`, `received_at` | Action and crossing times are UTC epoch milliseconds. Capture time records when the version was made. The row also carries the device clock offset and defaults receipt time to the database clock. |
| `source`, `state`, `confidence`, `media_reference` | Source is manual, CV or chip. State is proposed, accepted or rejected. Confidence and the media reference are optional. |
| `device_id`, `operator_id` | Required UUIDs that identify the device and actor. A signed-in write must come from the [bound timer](#timing-device-bindings). |
| `deleted` | Defaults to false. The timer Undo revision marks a recent original crossing deleted without changing its measured time or counting as a new capture. The server keeps the original version and rejects a new Undo after the first freeze. |
| `unresolved_sprint` | Defaults to false, including on existing rows. A later accepted manual version with no bib can record an unresolved sprint while the crossing is active. A version that adds the bib clears the flag. |
| `insert_before_crossing_id`, `insert_before_version`, `has_measured_time`, `anchor_is_measured` | A live row with no measured time needs a different crossing's measured version in the same wave as its placement reference. The two generated flags let the database enforce the measured reference. |

The planned results engine will select the latest version of each crossing and include it only if accepted and active. The database stores placement references for unmeasured crossings. The [crossing order](../src/shared/engine/crossing-order.ts) places each one just before its measured anchor.

The [sprint migration](../supabase/migrations/20261203113000_crossing_unresolved_sprint.sql) adds the flag, and the [timing sender](../src/client/outbox/supabase.ts) maps `unresolvedSprint` from queued corrections to the database column. Timers can mark a crossing from the device that recorded it. The [write boundary](../supabase/migrations/20261205112000_unresolved_sprint_write_boundary.sql) keeps the original measured time and refuses corrections made on or after the first freeze. Refused corrections stay visible on the device while the queue sends later writes.

### Crossing device sequence

The [device-sequence migration](../supabase/migrations/20261201185000_crossing_device_sequence.sql) adds an optional `device_seq` to manual crossing records. Only the original version can carry a sequence. Each positive sequence identifies one original capture per device and wave. Existing records and manual placements entered away from the timing device can leave it blank.

A finish report covers that device's original captures in that wave through the reported sequence. Corrections leave that count intact. The [browser outbox](../src/client/outbox/index.ts) numbers original manual captures from 1 for each device and wave. The [Supabase sender](../src/client/outbox/supabase.ts) maps the saved `deviceSeq` to `device_seq` on every attempt. Signed-in writes remain Planned. The [SQL tests](../supabase/tests/crossing_device_sequence.sql) check the sequence limit and scope.

### Official placements

The [placement migration](../supabase/migrations/20261204132000_official_video_placement.sql) lets an assigned official append an unmeasured finish crossing for a rider in the wave. The placement references the current version of a measured crossing and records the evidence source in `placement_evidence` (`video` or `judge`). A retry with the same write ID and input returns the existing placement. Official placements carry no device sequence.

The [measured bib correction function](../supabase/migrations/20261205125000_correct_measured_bib.sql) lets an assigned official append a new bib to a measured manual crossing. It keeps the phone’s timestamps and offset. The new version records the official and the video or judge evidence. The device sequence stays on the first capture.

An assigned official can remove a mistaken crossing by appending a deleted version with a reason. A measured crossing that anchors an active placement can be removed after the placement is removed. Original device counts and frozen versions remain available.

## Entry rulings

The [ruling migration](../supabase/migrations/20261201150000_entry_rulings.sql) stores corrections and lap exceptions in `entry_rulings`. Each ruling belongs to a roster entry, including riders who did not start. Writes are append-only. The results engine will use the latest version per entry.

| Fields | Meaning |
|---|---|
| `entry_id`, `version`, `previous_version` | Entry UUID and positive version identify a ruling. Each version after the first references its predecessor for that entry. |
| `client_id` | Unique UUID for a write. A retry uses the same ID. |
| `kind` | Laps down, pulled, DNS, DNF, DQ, OTL, free lap, or clear. A clear version restores the default while preserving prior rulings. |
| `laps_down`, `pull_lap`, `pull_order`, `free_lap_reason` | Laps down needs a positive count. A pull needs a completed lap count and positive order. A free lap needs a nonblank reason. |
| `source`, `made_by`, `made_at_ms` | Source is timer, video or judge. The database records the signed-in official’s account and the time of the save. |

The database rejects updates, deletes and truncation. Row-level security is enabled and API-role grants are revoked. The [official ruling functions](../supabase/migrations/20261205123000_record_entry_ruling.sql) list each entry’s current ruling and append a version when the official supplies the version they reviewed. Retrying the same write returns its original version. A correction leaves existing snapshots intact and makes any earlier lap confirmation stale. An entry with ruling history cannot move to a different rider or wave. The [policy tests](../supabase/tests/record_entry_ruling.sql) exercise these rules.

## Criterium lap confirmations

The [confirmation migration](../supabase/migrations/20261203103000_race_confirmations.sql) adds `race_confirmations`. Each row records the observer, confirming account, server timestamp and the ruling versions reviewed for a criterium wave. The database rejects a confirmation if its ruling versions differ from the current versions. A later ruling leaves the earlier confirmation in history and makes it stale. The [confirmation function](../supabase/migrations/20261205123500_confirm_wave_lap_exceptions.sql) accepts the reviewed versions and observer from an official assigned to the event. It acknowledges identical retries and rejects an older set of rulings. No screen calls it any more. Approving a wave also writes a confirmation, observed as "Confirmed by approving the results", through the [approval function](../supabase/migrations/20261210200000_approve_wave_defaults.sql), which first records DNF for each rider with no finish and no ruling. Those rulings have the source `approval`, which only that function can write; a later approval appends a `clear` for one once the rider has a result. It runs only inside the serializable freeze transaction, for an official assigned to the event; its [database tests](../supabase/tests/approve_wave_defaults.sql) cover these rules. API roles have no direct table access. The [database tests](../supabase/tests/race_confirmations.sql) cover freshness, privacy and append-only history.

## Wave wrap-up evidence

The [private query](../supabase/migrations/20261203110000_wave_wrap_up_evidence.sql) returns the wave discipline, latest recorded gun time, criterium confirmation status and each registered device’s finish evidence status. It returns no row for an unknown wave. API roles cannot call it. The [database tests](../supabase/tests/race_confirmations.sql) cover missing evidence, corrected gun times, confirmation freshness and wave isolation.

The [official review query](../supabase/migrations/20261205121000_official_review_gun_time.sql) adds the wave’s bibs and crossing versions to those facts for an official assigned to the event. It also returns the current gun-time version and source, the event date and time zone, and whether a snapshot locked the start. This is a live view used for corrections and readiness checks.

The [private freeze query](../supabase/migrations/20261204135000_read_freeze_inputs.sql) assembles the selected wave’s roster, latest crossing and ruling versions, start, lap confirmation, and device windows. It checks the supplied official’s event assignment. API accounts cannot execute the query.

## Race start history

The [race start migration](../supabase/migrations/20261201160000_race_start_history.sql) stores the actual start separately from the scheduled start.

| Fields in `race_starts` | Meaning |
|---|---|
| `race_id`, `version`, `previous_version` | The wave and a positive version identify a start record. A correction appends the next version in that wave. |
| `gun_ms` | Actual start in UTC epoch milliseconds. |
| `source`, `entered_by` | Evidence came from the starter's phone or a radio call. The database records the signed-in account that saved the start. |

The database prevents updates, deletes and truncation. Row-level security is enabled and API-role grants are revoked. Each snapshot references the gun time version it used. The [gun-time function](../supabase/migrations/20261223190000_official_approval_locks.sql) appends the next version when the official supplies the current version, or zero for the first start. An assigned starter can save version one with the phone source. A retry from the same account with the same version, time and source receives the original version. New versions require a wave no official has approved; an automatic approval does not block them. The [SQL tests](../supabase/tests/record_race_start.sql) cover permission, retries, stale edits and freeze.

## Event visibility and result releases

The [publication migration](../supabase/migrations/20261210190000_event_publication.sql) stores an event’s Public or Private preference separately from whether its public page is published. Existing events stay private. New events default to Public and start as drafts. Club admins can manage events for their own organization. A wave’s release points to an exact frozen snapshot for that wave.

The [server read functions](../supabase/migrations/20261210191000_public_event_reads.sql) return event metadata and the selected snapshot only when the event is public and published. The public rider projection contains the event bib, name, and team for riders who have not been hidden. The app calculates places from the immutable snapshot when serving results. API roles cannot read the server functions or snapshot tables directly.

## Result change log

The [change log migration](../supabase/migrations/20261226100000_result_change_log.sql) adds `result_changes`, an append-only history for each wave. It starts at the wave’s first release. After that, database triggers add a row when results are released or withdrawn, when a new snapshot is approved, and when a crossing, rider ruling, gun time, roster entry, rider name or hidden setting changes. Withdrawing results does not stop the log. A wave that was released and withdrawn before this migration left no record of it, so its log starts at its next release.

A row records the UTC time in epoch milliseconds, the account that made the change, and the values before and after. It also carries the official’s reason when a crossing is removed. The account is empty when a database script made the change. Licence numbers and birth years are never copied into it. API roles have no access to the table, and updates and deletes are refused. The [change log tests](../supabase/tests/result_change_log.sql) cover each kind of change, private rider data and waves that were never released.

## Official sign-off

The [sign-off migration](../supabase/migrations/20261226110000_result_sign_off.sql) adds `races.official_snapshot_seq`, the released snapshot an official signed. An assigned official can sign only the latest snapshot, only while it is released, and only if scoring the wave again would use the same crossings, rulings, gun time, roster, laps and phone reports. An automatically approved snapshot can be signed, because signing is the official’s own review. Signing and reopening run only at the read committed level. After waiting for another change to the wave, they check the official’s role and the results again.

While a wave is signed, the database refuses new approvals, gun times, rulings, official crossing changes, roster changes, rider name changes, and any new release or withdrawal. Two changes stay possible. A phone’s late crossings are still saved so that none are lost, but they do not change the signed snapshot. A rider can still be hidden from public results. Reopening needs a reason of up to 500 characters and leaves the results released. `races.sign_off_version` rises with every sign-off and reopening. A request must name the version it saw, so a delayed retry cannot undo a newer decision.

The change log records who signed or reopened and when. `load_wave_sign_off` returns the state, the bibs in each category and the newest 200 changes to the assigned official. It marks each change as the reader’s own or not, without account IDs or emails. The [sign-off tests](../supabase/tests/result_sign_off.sql) cover access, outdated results, each refused change, late crossings and reopening.

The [label migration](../supabase/migrations/20261226120000_public_official_label.sql) adds `events.pilot`, true for every event. The public read calls a wave official only when it is signed and its event is not a pilot. No screen changes the flag: ending the pilot is the project owner’s decision under the [launch criteria](../product.md#launch-criteria), made in the database.

## Frozen result snapshots

The [snapshot migration](../supabase/migrations/20261204134000_result_snapshots.sql) adds `result_snapshots`. Each wave has a series of immutable rows keyed by `(race_id, seq)`. A row records the official, freeze time in UTC epoch milliseconds, engine version, gun time version, crossing and ruling version maps, optional lap confirmation, whether official results were already loaded, and device evidence at freeze.

An insert copies the wave’s entry IDs, rider IDs, category IDs and bibs into `scoring_roster`, ordered by bib. Live roster edits cannot change that copy. The gun time version and any confirmation must belong to the same wave. API roles have no direct table access. The server freeze route and snapshot comparison remain Planned. The [snapshot tests](../supabase/tests/result_snapshots.sql) cover roster isolation, later edits, and append-only history.

The [automatic approval migration](../supabase/migrations/20261223180000_automatic_wave_approval.sql) adds `approval` (`official` or `automatic`). An automatic approval is written by `timing_private.append_automatic_freeze`, for a timer or official assigned to the event and only for a wave with no snapshot yet; `frozen_by` is the account whose ended wave triggered it. The official and automatic paths share the freeze inputs, the approval-default writer and the snapshot writer. A wave with a problem when the server checks it after a phone ends it, or that an official or a rider import changes after a phone ends it, is marked `races.needs_official` by the [needs-official migration](../supabase/migrations/20261223200000_wave_needs_official.sql), and automatic approval then refuses it. The [lock migration](../supabase/migrations/20261223190000_official_approval_locks.sql) makes only an `official` snapshot lock the gun time and phone replacement; timer Undo and the unresolved-sprint mark close at either kind. The [database tests](../supabase/tests/automatic_wave_approval.sql) cover access, the single automatic approval, the locks and the official path.

## Official comparison rows

The [official-results migration](../supabase/migrations/20261204135500_official_result_loads.sql) stores each normalized load in `official_result_loads`. Each load belongs to a wave and a snapshot taken before the first official load. Bibs match the snapshot roster. Only scoring fields such as status, place and elapsed time are stored. Rows and loads are append-only and private. The same migration adds the wave’s preselection flag for the shadow trial. Officials can map and preview a CSV or paste prepared rows on Wave review. The browser sends only the mapped scoring fields after preview and confirmation.

The [comparison migration](../supabase/migrations/20261205101000_record_official_results.sql) records preselection at freeze. It serializes freeze and load writes on the wave and uses the request ID to return the same saved load after a retry.
