#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
container=$(docker run --detach --rm --network none \
  --env POSTGRES_HOST_AUTH_METHOD=trust postgres:17-alpine)
trap 'docker stop "$container" >/dev/null' EXIT

for attempt in {1..30}; do
  if docker exec "$container" pg_isready -h 127.0.0.1 -U postgres --quiet; then
    break
  fi
  if [[ $attempt == 30 ]]; then
    docker logs --tail 30 "$container" >&2
    exit 1
  fi
  sleep 1
done

run_sql() {
  docker exec -i "$container" psql -X -v ON_ERROR_STOP=1 -U postgres "$@"
}

run_sql <<'SQL'
create role anon;
create role authenticated;
create role service_role bypassrls;
alter default privileges in schema public
  grant all on tables to anon, authenticated, service_role;
SQL

for migration in supabase/migrations/*.sql; do
  run_sql --single-transaction < "$migration"
done

# Run twice to verify that the local event seed can be reapplied.
run_sql --single-transaction < supabase/seed.sql
run_sql --single-transaction < supabase/seed.sql

for test in supabase/tests/*.sql; do
  run_sql < "$test"
done
