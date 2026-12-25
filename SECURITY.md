# Security policy

Status: Staff sign in with an emailed 6-digit code, and every staff tool (timing, start, review, replacement approval, rider import, event setup) needs that sign-in. Anyone can read published events, released results and series standings without signing in. There are no payments. The app runs only locally for now ([roadmap](roadmap.md#critical-risks-and-decision-points)), with synthetic accounts and race data. The browser's API roles reach the database only through tables with row-level security and the reviewed functions that the [API exposure test](supabase/tests/api_role_exposure.sql) pins; nothing they can call returns licence numbers or birth years.

## Supported versions

`main` only.

## What to report

Anything that could expose personal data, let someone act with permissions they should not have, move money incorrectly, or leak secrets.

## How to report

Do not open a public issue, pull request, or discussion. Use GitHub's private vulnerability reporting: https://github.com/kchan1028/race-results-app/security/advisories/new. Include what you found, how to reproduce it with fake data, and the impact you expect.

## What happens next

The project owner acknowledges a report within 7 days, coordinates the fix privately, and credits the reporter if they want.

The [roster, staff assignment and timing tables](docs/data-model.md), including [device bindings](docs/data-model.md#timing-device-bindings) and [lap confirmations](docs/data-model.md#criterium-lap-confirmations), have row-level security enabled and API-role grants revoked. The exception is [timing writes](docs/data-model.md#timing-device-bindings): a signed-in timer can insert manual crossings and device finish reports only for the wave and device it is bound to, and can read back only its own retry IDs. Staff sign in with an emailed one-time code at `/sign-in` ([product.md](product.md#roles-p0)); the page asks Supabase not to create accounts for unknown emails. The browser uses only the publishable key. The staff tools lookup returns tool names for the signed-in account. The tab keeps those names for the same account if the server is unreachable. Each tool still checks its own permissions.

An organization organizer can manage event visibility, select a frozen snapshot for release, and set up the club’s series. Each write checks the organization assignment. The anonymous API role has no publication or snapshot grants. Server reads require a public, published event and an explicitly released snapshot for its wave. The series read follows the same rule: only released results of public, published events count, and a hidden rider’s name is never returned. A released wave can be downloaded as a CSV of those same rows. A value that starts with a spreadsheet formula character is prefixed so a spreadsheet does not treat it as a formula.

Changes to a wave’s results after its first release are kept in an [append-only log](docs/data-model.md#result-change-log) with the account that made each one. API roles cannot read or write the log, and it holds no licence numbers or birth years. Only an official assigned to the event can sign off a wave’s released results, reopen them with a reason, or read the wave’s log through a function that leaves out account IDs. The database refuses changes to signed results until they are reopened.

Event setup requires an explicit assignment to the organization. The setup function transfers no access to other events and assigns the creator as organizer of the new event. A database administrator provisions organizers in `organization_organizers` using the club and staff account IDs.

Licence numbers and birth years are stored only in private rider columns that API roles cannot read ([data model](docs/data-model.md)). Only a signed-in organizer of an event can save an import through the [import function](docs/data-model.md#registration-import), which returns counts and no rider data. Rider records are scoped to the importing organization, so one club cannot change another club's riders. The [registration import preview](src/shared/import/registrations.ts) keeps only name, team, category, bib, licence number and birth year from a registration CSV. Email, phone, address and every other column are dropped before anything can be stored. Importing real riders stays blocked until role access and privacy are Verified ([launch criteria](product.md#launch-criteria)). A staff session is required to preview a file at `/admin/import`. The app bar only shows staff tools after sign-in and role lookup. The browser sends the previewed rows only when a signed-in organizer selects an assigned event and saves. The database checks that assignment on every save.

The import event list returns only the IDs, names and dates of events the signed-in account organizes. [Import database tests](supabase/tests/import_event_entries.sql).

**Accepted risk (project owner, 2026-12-04):** because unknown emails are refused, the sign-in flow reveals whether an address belongs to club timing staff. Supabase Auth returns that refusal itself, so the page cannot hide it. This is accepted for the club trial. Revisit before any public launch. The hosted project keeps self sign-up turned off. Other access policies are Planned. Use synthetic data for local testing.

Only assigned officials can approve a replacement through the handoff function. The private device record retains the approver and the device it replaced. Signed-in staff can show a phone id at `/time/pair`, and an assigned official approves it at `/review/handoff`. On a replacement assignment the timing console offers capture only in the browser whose saved phone id is the approved device. That id is a random value the browser keeps in local storage, so the check guards against an accidental second phone (such as the original phone, still signed in as the same timer); it does not prove which physical phone is writing. The database still limits writes to the assigned timer account and the active device, as before. Device-bound proof is an [open decision](product.md#od-11-device-bound-proof-of-the-timing-phone).

The timing assignment query returns only the signed-in timer’s own open device assignments, including the latest saved gun time for each assigned wave. It grants no direct access to the wave, event, binding or start history tables. To reopen offline, the console keeps the assignments and clock offset in the current tab. It checks the saved owner against the local session before using that data and clears it on sign-out.

An assigned starter can list the waves in their own events and save the first gun time from their phone. An assigned official can also enter a start and can correct it until an official approves the wave. An automatic approval leaves it open. Wave review shows the event time zone, the saved start’s source and version, and whether an official approval locked the gun time. The database records the signed-in account in the start history.

Only assigned officials can list or save the rulings for a wave. A save records the signed-in account and leaves earlier ruling versions in history. Only an assigned official can confirm a criterium’s laps, which freezing the wave does.

Only an official assigned to the event can record a finish placement through the placement query. Assigned officials can also correct a measured crossing’s bib in their event. The database records the signed-in official as the operator.

The review index lists event names, dates and waves only for events assigned to the signed-in official. The official wave review query returns live timing and roster bibs only to officials assigned to the event. A timer’s unresolved sprint correction must come from the assigned device, keep the measured crossing time and reach the server before the first freeze. Retrying a correction the server already accepted still acknowledges the saved row. A timer Undo appends a deletion for their own recent manual capture on the assigned device. The server rejects new Undo writes after the first freeze.

Only an official assigned to the event can save a paper count for a registered timing phone. The report records the official’s account and stays in the append-only history.

Only an assigned official can remove a crossing from scoring. The new version records the official’s account and reason.

Frozen result snapshots are private and append-only. The stored roster contains the scoring identifiers and bibs. API roles have no direct access to the snapshot table. The private automatic approval function accepts only a timer or official assigned to the event, writes at most one automatic snapshot per wave, and can be run only by the server’s freeze role. The finalize route calls it for the signed-in account and returns only a status or the reasons an official is needed, never results. The timing console calls it once a phone’s end report syncs.

Official result loads retain the fields used by the private comparison. The browser reads the CSV locally and sends only scoring fields from the confirmed preview. The stored rows exclude personal fields from the source data and API roles have no access to the table. The comparison route checks the staff session and limits access to officials assigned to the wave’s event.

## Security requirements the product is held to (Planned)

- Role-based access for owner, organizer, timer and official, enforced in the database; the public reads only ([product.md](product.md#quality-requirements)).
- Public pages show only name, team and category; licence numbers and birth years stay private ([product.md](product.md#quality-requirements)).
- Secrets come from the environment and are never committed ([coding guide](docs/coding-guide.md#roles-privacy-secrets-and-audit-history)).

The server freeze client reads its connection string from `RACE_FREEZE_DATABASE_URL`. Keep this credential out of browser environment variables and client code. The freeze endpoint verifies the staff session and the official’s wave assignment. Its database role can call the private freeze functions.
