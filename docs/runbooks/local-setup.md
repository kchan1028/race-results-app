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

## Freeze endpoint

Set `RACE_FREEZE_DATABASE_URL` for a server login that inherits `race_freeze_executor`. Use a certificate-verifying connection for a hosted project. This role can call private freeze functions. It has no table grants.

The route at `/api/waves/[raceId]/freeze` uses an official’s Supabase access token. GET previews the current wave, POST confirms the reviewed input revision, and GET with `snapshot` replays a saved result. The route currently handles criterium waves before official results are loaded. Official results import and the comparison verdict are Planned.

## Generate database types

With Docker and Supabase CLI 2.120.0, run `scripts/test-race-schema.sh --types > /tmp/race-database.ts` to generate TypeScript from the current migration set. The command creates a disposable Postgres database on a randomly assigned loopback port and removes it when the command exits. It reads no hosted credentials.

## Common problems

See [troubleshooting.md](troubleshooting.md).
