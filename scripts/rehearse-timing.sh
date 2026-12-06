#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

mkdir -p rehearsal-results
run_dir=$(mktemp -d rehearsal-results/production-timing.XXXXXX)
fixture_password=$(node -e 'process.stdout.write(require("node:crypto").randomBytes(24).toString("hex"))')
container=
app_pid=
service_pid=
cleanup() {
  if [[ -n "$app_pid" ]]; then kill "$app_pid" 2>/dev/null || true; fi
  if [[ -n "$service_pid" ]]; then kill "$service_pid" 2>/dev/null || true; fi
  if [[ -n "$container" ]]; then docker stop "$container" >/dev/null; fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

export NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:3155
export NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=fixture-public
npm run build >"$run_dir/build.log" 2>&1 || { tail -30 "$run_dir/build.log"; exit 1; }

container=$(POSTGRES_PASSWORD="$fixture_password" docker run --detach --rm \
  --publish 127.0.0.1::5432 --env POSTGRES_PASSWORD postgres:17-alpine)
for attempt in {1..30}; do
  if docker exec "$container" pg_isready -h 127.0.0.1 -U postgres --quiet; then break; fi
  if [[ $attempt == 30 ]]; then docker logs --tail 20 "$container" >&2; exit 1; fi
  sleep 1
done
run_sql() { docker exec -i "$container" psql -X -v ON_ERROR_STOP=1 -U postgres "$@"; }
for sql in supabase/tests/fixtures/schema-bootstrap.sql supabase/migrations/*.sql \
  supabase/tests/fixtures/production-timing-rehearsal.sql; do
  run_sql <"$sql"
done >"$run_dir/schema.log"

port=$(docker port "$container" 5432/tcp | awk -F: 'NR == 1 { print $NF }')
RACE_TEST_POSTGRES_URL="postgresql://postgres:${fixture_password}@127.0.0.1:${port}/postgres" \
  node tests/rehearsal/timing-service.cjs >"$run_dir/timing-service.log" 2>&1 &
service_pid=$!
RACE_FREEZE_DATABASE_URL="postgresql://fixture_freeze:${fixture_password}@127.0.0.1:${port}/postgres" \
  node node_modules/next/dist/bin/next start --hostname 127.0.0.1 --port 3154 >"$run_dir/next.log" 2>&1 &
app_pid=$!
for attempt in {1..30}; do
  kill -0 "$app_pid" "$service_pid" 2>/dev/null || { echo "A local server failed. See $run_dir" >&2; exit 1; }
  if curl --silent --fail http://127.0.0.1:3154 >/dev/null && curl --silent http://127.0.0.1:3155 >/dev/null; then break; fi
  if [[ $attempt == 30 ]]; then echo "Local servers did not start. See $run_dir" >&2; exit 1; fi
  sleep 1
done

npx playwright test --config playwright.timing-rehearsal.config.ts --output "$run_dir/browser"
test "$(run_sql -Atc 'select count(*) from public.result_snapshots')" = 1
test "$(run_sql -Atc 'select count(*) from public.entry_rulings')" = 1
test "$(run_sql -Atc '
  select count(*) from public.result_snapshots as snapshot
  join public.race_confirmations as confirmation on confirmation.id = snapshot.confirmation_id
  where confirmation.ruling_watermark = snapshot.rulings_watermark
    and confirmation.ruling_watermark <> jsonb_build_object()
')" = 1
test "$(run_sql -Atc 'select count(*) from public.official_result_loads')" = 1
test "$(run_sql -Atc 'select crossing_count from public.device_wave_events')" = 12
test "$(run_sql -Atc 'select count(*) from public.crossings')" = 15
test "$(run_sql -Atc '
  select count(*) from public.crossings as revised
  join public.crossings as original using (race_id, crossing_id)
  where original.version = 1 and original.bib is null and revised.bib = 103
    and revised.bib_correction_evidence is not null and revised.crossed_at_ms = original.crossed_at_ms
')" = 1
test "$(run_sql -Atc 'select count(*) from public.crossings where deleted and version = 2 and device_seq is null')" = 1
printf 'Database checks passed. Rehearsal evidence is in %s\n' "$run_dir"
