#!/usr/bin/env bash
# Loads the invented demo race weekend (supabase/demo/demo-seed.sql) into the local stack.
# Usage: scripts/local-demo-data.sh, then scripts/local-staff.sh you@example.test to time its waves.
# Local only: it writes to this project's local database container and nothing else. Running it again changes nothing.
set -euo pipefail

cd "$(dirname "$0")/.."
db=$(docker ps --format '{{.Names}}' | grep '^supabase_db_race-results-app$') \
  || { echo "The local stack isn’t running. Run: scripts/local-stack-start.sh" >&2; exit 1; }

docker exec -i "$db" psql -X -q -v ON_ERROR_STOP=1 --single-transaction -U postgres -d postgres < supabase/demo/demo-seed.sql > /dev/null
docker exec -i "$db" psql -X -q -v ON_ERROR_STOP=1 -U postgres -d postgres < supabase/tests/demo/demo_seed.sql > /dev/null

cat <<'DONE'
Loaded the demo weekend for Demo Cycling Club:
  Demo Hills Road Race (2030-04-13): 12 waves, 418 riders entered
  Demo Streets Criterium (2030-04-14): 12 waves, 313 riders entered
  Demo Twilight Criterium (2030-05-02): 3 waves, empty start list. Import supabase/demo/twilight-import.csv at /admin/import.
Next: run scripts/local-staff.sh you@example.test to get every role and a timing device on the new waves.
DONE
