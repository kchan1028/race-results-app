#!/usr/bin/env bash
# Gives one email every staff role on the local stack's events, so the whole app can be used locally.
# Usage: scripts/local-staff.sh you@example.test   (after scripts/local-stack-start.sh)
# Local only: it reads the running local stack's keys and never touches a hosted project.
set -euo pipefail

cd "$(dirname "$0")/.."
email=${1:?Usage: scripts/local-staff.sh EMAIL}
# Supabase Auth stores emails in lower case, so look the account up the same way.
email=$(printf '%s' "$email" | tr '[:upper:]' '[:lower:]')
if [[ ! $email =~ ^[^@[:space:]\']+@[^@[:space:]\']+$ ]]; then
  echo "Not an email address: $email" >&2
  exit 2
fi

status=$(supabase status -o env 2>/dev/null) || { echo "The local stack isn’t running. Run: scripts/local-stack-start.sh" >&2; exit 1; }
value() { printf '%s\n' "$status" | sed -n "s/^$1=\"\(.*\)\"$/\1/p"; }
api=$(value API_URL)
service_key=$(value SERVICE_ROLE_KEY)

# Refuse before creating anything if the stack is reachable from the network.
scripts/local-stack-start.sh --check \
  || { echo "Restart it with: supabase stop && scripts/local-stack-start.sh" >&2; exit 1; }

# Send the service key only to this project's own API gateway, at the address it actually publishes.
# The --check above also confirmed Docker runs on this machine, so its 127.0.0.1 is ours.
gateway=$(docker port supabase_kong_race-results-app 8000/tcp 2>/dev/null | head -1)
if [[ -z $gateway || $api != "http://$gateway" ]]; then
  echo "Refusing: $api is not this project's local API gateway (${gateway:-not running})." >&2
  exit 1
fi

# The sign-in page never creates accounts, so make this one confirmed. An existing account is reused.
curl -sS --noproxy '*' -o /dev/null -X POST "$api/auth/v1/admin/users" \
  -H "apikey: $service_key" -H "Authorization: Bearer $service_key" -H 'Content-Type: application/json' \
  -d "$(python3 -c 'import json, sys; print(json.dumps({"email": sys.argv[1], "email_confirm": True}))' "$email")"

db=$(docker ps --format '{{.Names}}' | grep '^supabase_db_race-results-app$') || { echo "Local database container not found." >&2; exit 1; }
docker exec -i "$db" psql -v ON_ERROR_STOP=1 --single-transaction -f - -q -U postgres -d postgres -v email="$email" <<'SQL' \
  || { echo "Couldn't set up $email: Supabase did not create the account, or a database step failed." >&2; exit 1; }
-- One transaction, one run at a time: concurrent runs queue here, and a failure applies nothing.
select pg_advisory_xact_lock(hashtext('race-results local-staff')) as locked \gset
select id as staff from auth.users where email = :'email' \gset
\if :{?staff}
\else
  -- ON_ERROR_STOP turns this into a non-zero exit, so no setup lines are printed.
  do $$ begin raise exception 'The account was not created.'; end $$;
\endif

insert into public.organization_organizers (organization_id, user_id)
select id, :'staff' from public.organizations
on conflict do nothing;

insert into public.event_staff_assignments (event_id, user_id, role)
select event.id, :'staff', role
from public.events as event
cross join (values ('timer'), ('official'), ('organizer'), ('starter')) as roles (role)
on conflict do nothing;

-- Each wave needs an active timing device bound to a timer before the console offers it.
-- A wave can hold only one primary device, ever, so only a wave with no device gets one here.
insert into public.race_devices (race_id, device_id, role, active_from_ms)
select wave.id, gen_random_uuid(), 'primary', 0
from public.races as wave
where not exists (select from public.race_devices where race_id = wave.id);

insert into public.race_device_timers (race_id, device_id, event_id, timer_id)
select device.race_id, device.device_id, wave.event_id, :'staff'
from public.race_devices as device
join public.races as wave on wave.id = device.race_id
where device.active_to_ms is null
  and not exists (select from public.race_device_timers as bound
    where bound.race_id = device.race_id and bound.device_id = device.device_id)
on conflict do nothing;

-- The server freeze path signs in as a login that inherits race_freeze_executor.
do $$
begin
  if not exists (select from pg_roles where rolname = 'race_freeze_local') then
    create role race_freeze_local login password 'race-freeze-local' in role race_freeze_executor;
  end if;
end $$;

select count(*) as events from public.event_staff_assignments where user_id = :'staff' and role = 'timer' \gset
\echo :email 'is timer, official, organizer and starter on' :events 'local events.'

-- One active device per wave and one timer per device: say which waves this account cannot time.
select count(*) filter (where bound.timer_id = :'staff') as timed,
       count(*) as waves
from public.races as wave
left join public.race_devices as device on device.race_id = wave.id and device.active_to_ms is null
left join public.race_device_timers as bound on bound.race_id = device.race_id and bound.device_id = device.device_id \gset
\echo 'Timer on' :timed 'of' :waves 'waves.'
select string_agg(format('  %s: %s', wave.name, case
         when device.device_id is null then 'no active timing device (supabase db reset starts again)'
         else 'its device is bound to another account' end), E'\n' order by wave.name) as skipped
from public.races as wave
left join public.race_devices as device on device.race_id = wave.id and device.active_to_ms is null
left join public.race_device_timers as bound on bound.race_id = device.race_id and bound.device_id = device.device_id
where bound.timer_id is distinct from :'staff' \gset
\if :{?skipped}
\echo :skipped
\endif
SQL

db_port=$(value DB_URL | sed -n 's/.*@[^:/@]*:\([0-9][0-9]*\)\/.*/\1/p')
[[ -n $db_port ]] || { echo "Couldn't read the local database port from supabase status." >&2; exit 1; }
cat <<EOF

Put these lines in .env.local (local stack only), then run: npm run build && npm start -- -H 127.0.0.1
NEXT_PUBLIC_SUPABASE_URL=$api
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=$(value PUBLISHABLE_KEY)
RACE_FREEZE_DATABASE_URL=postgresql://race_freeze_local:race-freeze-local@127.0.0.1:$db_port/postgres
Sign-in codes arrive in the local inbox: $(value INBUCKET_URL)
EOF
