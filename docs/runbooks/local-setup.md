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

## Configuration

| Setting | Purpose | Where the value comes from | Secret? |
|---|---|---|---|

## Common problems

See [troubleshooting.md](troubleshooting.md).
