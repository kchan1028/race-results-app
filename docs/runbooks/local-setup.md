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

## Configuration

| Setting | Purpose | Where the value comes from | Secret? |
|---|---|---|---|

## Generate database types

With Docker and Supabase CLI 2.120.0, run `scripts/test-race-schema.sh --types > /tmp/race-database.ts` to generate TypeScript from the current migration set. The command creates a disposable Postgres database on a randomly assigned loopback port and removes it when the command exits. It reads no hosted credentials.

## Common problems

See [troubleshooting.md](troubleshooting.md).
