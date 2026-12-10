#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
if (( $# > 1 )) || [[ ${1-} != "" && ${1-} != --types ]]; then
  echo "Usage: $0 [--types]" >&2
  exit 2
fi

docker_args=(--detach --rm)
db_password=
if [[ ${1-} == --types ]]; then
  db_password=$(node -e 'process.stdout.write(require("node:crypto").randomBytes(24).toString("hex"))')
  docker_args+=(--publish 127.0.0.1::5432 --env POSTGRES_PASSWORD)
else
  docker_args+=(--network none --env POSTGRES_HOST_AUTH_METHOD=trust)
fi
container=$(POSTGRES_PASSWORD="$db_password" docker run "${docker_args[@]}" postgres:17-alpine)
typegen_workdir=
cleanup() {
  docker stop "$container" >/dev/null || true
  if [[ -n "$typegen_workdir" ]]; then
    rm -rf "$typegen_workdir"
  fi
}
trap cleanup EXIT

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

prepare_schema() {
  run_sql < supabase/tests/fixtures/schema-bootstrap.sql

  for migration in supabase/migrations/*.sql; do
    run_sql --single-transaction < "$migration"
  done
}

if [[ ${1-} == --types ]]; then
  prepare_schema >&2
  db_port=$(docker port "$container" 5432/tcp | awk -F: 'NR == 1 { print $NF }')
  typegen_workdir=$(mktemp -d)
  supabase --workdir "$typegen_workdir" gen types --lang typescript --schema public \
    --db-url "postgresql://postgres:${db_password}@127.0.0.1:${db_port}/postgres?sslmode=disable"
  exit
fi

prepare_schema
# Run twice to verify that the local event seed can be reapplied.
run_sql --single-transaction < supabase/seed.sql
run_sql --single-transaction < supabase/seed.sql

for test in supabase/tests/*.sql; do
  run_sql < "$test"
done

# The demo weekend loads after the tests above so it never changes what they count. Twice checks it can be reapplied.
run_sql --single-transaction -f - < supabase/demo/demo-seed.sql
run_sql --single-transaction -f - < supabase/demo/demo-seed.sql
run_sql < supabase/tests/demo/demo_seed.sql
