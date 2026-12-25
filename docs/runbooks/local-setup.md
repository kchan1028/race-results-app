# Local setup

Last verified: December 1, 2026, with Node.js 24.

## What you need

- Node.js 22 or later and npm
- Git

## Steps

1. Run `npm ci` to install dependencies from the lockfile.
2. Run `npm run dev` and open the local address printed in the terminal. The home page shows “Race Results App.”

## Check it worked

Run `npm run typecheck` and `npm test` for the scaffold and fixture checks. For the browser smoke test, run `npx playwright install chromium` once, then `npx playwright test tests/e2e/home.spec.ts`.

## Synthetic race days

Run `scripts/test-race-schema.sh` with Docker to apply the migrations and load the [synthetic event seed](../../supabase/seed.sql) in a disposable Postgres database. The seed creates separate road race and criterium days with their waves and categories. It leaves the start lists empty so later tests can supply their own riders. Running it twice checks that event setup is repeatable.

The local schema fixture supplies a minimal Auth account table and reads synthetic account IDs from the test session. A hosted project gets its account table and signed-in account lookup from Supabase Auth.

## Configuration

| Setting | Purpose | Where the value comes from | Secret? |
|---|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project address used by [staff sign-in](../../src/app/sign-in/page.tsx) | The project's API settings, in an untracked `.env.local` | No. It is sent to the browser. |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Publishable API key for browser requests | The project's API keys page, in `.env.local` | No. It is public by design; row-level security protects the data. Never put the secret key here. |

In the hosted project, edit the Magic Link email template (Authentication, Email Templates) so it shows the code with `{{ .Token }}`. The default template sends a link, which the sign-in page doesn't use. Also turn off self sign-up so only staff accounts created ahead of time can sign in. Without both settings, the sign-in page says sign-in isn't set up. The browser tests point the app at a fake Supabase server and need no project.

## Server freeze database connection

`RACE_FREEZE_DATABASE_URL` is the PostgreSQL connection string for the server freeze path. Keep it in the server environment. Local tests use a disposable Postgres instance. A hosted connection needs certificate verification and a database account limited to freeze operations.

The client opens a connection when a freeze transaction starts. The current app starts without this setting. Freeze route wiring is Planned.

## Freeze endpoint

Set `RACE_FREEZE_DATABASE_URL` for a server login that inherits `race_freeze_executor`. Use a certificate-verifying connection for a hosted project. This role can call private freeze functions. It has no table grants.

The route at `/api/waves/[raceId]/freeze` uses an official’s Supabase access token. GET previews the current wave, POST confirms the reviewed input revision, and GET with `snapshot` replays a saved result. The route currently handles criterium waves before official results are loaded. Official results import and the comparison verdict are Planned.

## Private comparison endpoint

An assigned official can send normalized scoring rows to `POST /api/waves/[raceId]/official-results` after freezing a preselected wave. Send `snapshotSeq`, a UUID `loadId`, and `rows`. The same load ID with the same normalized rows returns the saved load. Use a new ID for corrected official rows.

A row includes `bib` and `status`. Where available, send `place`, `laps_down`, `elapsed_ms`, `finish` (`solo` or `bunch`), `group_elapsed_ms`, and `place_changed_after_protest`. Finish classifications and protest reasons come from official race evidence. The response gives the verdict and explains skipped comparisons. Organizer file parsing is Planned.

## Generate database types

With Docker and Supabase CLI 2.120.0, run `scripts/test-race-schema.sh --types > /tmp/race-database.ts` to generate TypeScript from the current migration set. The command creates a disposable Postgres database on a randomly assigned loopback port and removes it when the command exits. It reads no hosted credentials.

## Run the whole app locally

The app can run end to end on one machine against a local Supabase stack, with real Supabase sign-in, the migrations and the [synthetic seed](../../supabase/seed.sql). Nothing is deployed. You need Docker and the Supabase CLI.

1. Run `scripts/local-stack-start.sh`. On a Linux host it needs Docker Engine 28.0 or later (older engines let hosts on the same network reach ports published to 127.0.0.1); Docker Desktop on macOS is not affected. The loopback-only check covers Docker Desktop on macOS and standard Linux setups; it does not cover a Linux host whose Docker daemon has direct routing enabled, where peers with a route to the bridge network can reach container addresses directly. It runs `supabase start` on a Docker network that publishes every port on 127.0.0.1 only; plain `supabase start` publishes them on all network interfaces, where anyone on the same network could read sign-in codes. The first start downloads the Supabase images. This project uses ports 55420 to 55429, so it can run beside another project's local stack on the default ports. The stack applies every migration and loads the seed.
2. Run `scripts/local-staff.sh you@example.test` with any email. Self sign-up is off on the local stack, as staff sign-in expects, so this script is how accounts are made. It creates that sign-in account and makes it timer, official, organizer and starter on every local event, and organizer of every organization. It also registers a timing device on each wave and binds it to that account. A wave has one active timing device with one timer, so a second account gets the other roles but not the timing of waves the first account already times; the script lists those waves. It refuses to run against anything but a local stack, and running it again changes nothing.
3. Copy the three lines it prints into an untracked `.env.local`, then run `npm run build && npm start -- -H 127.0.0.1`, which serves the app on this machine only at `http://127.0.0.1:3000`.
4. Sign in at `/sign-in` with that email. The 6-digit code arrives in the local inbox the script prints (Mailpit, `http://127.0.0.1:55424`), not in a real mailbox.

### Demo race weekend

For a demo or hands-on testing with full fields, run `scripts/local-demo-data.sh` before `scripts/local-staff.sh` (or run the staff script again afterwards so the new waves get a timing device). It loads the [demo weekend](../../supabase/demo/demo-seed.sql) for a "Demo Cycling Club": a road race day and a criterium day with 12 waves each and 418 and 313 riders entered, plus an evening criterium with waves but an empty start list. The two weekend days are already raced: each wave has a gun time and an accepted finish for about eleven riders in twelve (the rest are DNFs to rule on), so Wave review at `/review` shows a finish order. The evening criterium has no timing, for a live timing demo. Import [twilight-import.csv](../../supabase/demo/twilight-import.csv) into that event at `/admin/import` to try rider import; half its riders already raced the weekend and match by licence. The waves, categories and field sizes follow a real two-day club omnium, but every rider, team, licence number (D9 and five digits) and birth year is invented. Running it again changes nothing; `supabase db reset` removes it.

From there the timing console, Start a wave, Review a wave, rider import and event setup all use the local database. `supabase stop` stops the stack and keeps its data; `supabase db reset` starts again from the migrations and seed. The sign-in email template is in [supabase/templates/magic-link.html](../../supabase/templates/magic-link.html); a hosted project needs the same template (see [Configuration](#configuration)).

## Common problems

See [troubleshooting.md](troubleshooting.md).

## Offline timing reload check

Build the timing console with the synthetic Auth fixture address before running the local production-server rehearsal.

```sh
NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54399 NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=fixture-publishable-key npm run build
npx playwright test --config playwright.offline.config.ts
```

Open the assigned wave while connected to prepare the page and clock offset. The browser can reopen the prepared page in the same tab while the original local session is available. The rehearsal uses a production build because the development client needs a live-reload connection when it starts.

## Production timing rehearsal

With Node, Docker and Chromium for Playwright installed, run `scripts/rehearse-timing.sh`. The runner builds the app, starts a disposable PostgreSQL database with fictional riders and staff, and runs the timing and official review screens. Ports 3154 and 3155 on loopback must be free. CI runs the same script on every pull request and keeps the evidence folder for 7 days when the job fails.

Each run saves its Playwright trace, screenshots and server logs in a new folder under `rehearsal-results/`. The run passes when the device reports all 12 captures, including one accidental Mark that is undone. The database keeps the original capture and its Undo revision. The official places the missed rider, and the frozen comparison returns PASS for all 12 finishers. The fixture supplies local authentication. The test sets synthetic finish times and uses the same schedule to prepare its official rows before freezing.

A second wave has no problems. The run passes when its timer ends it, the phone shows that the results were approved automatically, the official can open them on Wave review, and the database holds one automatic snapshot. The first wave has an unknown rider, so its phone must ask for an official instead. An organizer then sets up a series, publishes the event and releases both waves, and a visitor who is not signed in opens the series standings. Last, the official signs off the clean wave. The public page must stay Provisional during the pilot and say Official after it. The organizer must be refused when withdrawing the signed results, and the official then reopens them with a reason.
