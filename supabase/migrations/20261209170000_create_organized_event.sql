create table public.organization_organizers (
  organization_id uuid not null references public.organizations (id),
  user_id uuid not null references auth.users (id) on delete cascade,
  primary key (organization_id, user_id)
);

alter table public.organization_organizers enable row level security;
revoke all on public.organization_organizers from public, anon, authenticated, service_role;

create function public.list_my_event_setup_organizations()
returns table (id uuid, name text)
language sql stable security definer
set search_path = ''
as $$
  select org.id, org.name
  from public.organization_organizers as membership
  join public.organizations as org on org.id = membership.organization_id
  where membership.user_id = (select auth.uid())
  order by org.name, org.id;
$$;

create function public.create_organized_event(
  target_organization uuid, new_event_id uuid, event_name text, event_day date,
  event_venue text, event_timezone text, event_discipline text, waves jsonb
)
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  organizer uuid := auth.uid();
  wave jsonb;
  wave_id uuid;
  local_start timestamp;
  scheduled_start timestamptz;
begin
  perform 1 from public.organization_organizers as membership
  where membership.organization_id = target_organization and membership.user_id = organizer
  for key share;
  if not found then
    raise exception 'You must be assigned to organize events for this club.' using errcode = '42501';
  end if;

  if new_event_id is null then
    raise exception 'The event request is missing its identifier.' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('create_organized_event:' || new_event_id::text, 0));
  if exists (select from public.events where id = new_event_id) then
    if exists (
      select from public.events as existing
      join public.event_staff_assignments as staff on staff.event_id = existing.id
      where existing.id = new_event_id and existing.organization_id = target_organization
        and staff.user_id = organizer and staff.role = 'organizer'
    ) then
      return new_event_id;
    end if;
    raise exception 'This event identifier is already in use.' using errcode = '23505';
  end if;

  if nullif(btrim(event_name), '') is null or event_day is null
    or nullif(btrim(event_venue), '') is null or coalesce(event_discipline, '') not in ('road', 'criterium')
    or not exists (select from pg_timezone_names where name = event_timezone) then
    raise exception 'Enter the event name, date, venue, discipline and a valid timezone.' using errcode = '22023';
  end if;
  if jsonb_typeof(waves) is distinct from 'array' or waves = '[]'::jsonb then
    raise exception 'Add at least one start wave.' using errcode = '22023';
  end if;

  insert into public.events (id, organization_id, name, event_date, venue, timezone, discipline)
  values (new_event_id, target_organization, btrim(event_name), event_day, btrim(event_venue), event_timezone, event_discipline);

  for wave in select value from jsonb_array_elements(waves) loop
    if nullif(btrim(wave->>'name'), '') is null
      or not coalesce(wave->>'start', '') ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
      or jsonb_typeof(wave->'categories') is distinct from 'array'
      or wave->'categories' = '[]'::jsonb then
      raise exception 'Each wave needs a name, start time and at least one category.' using errcode = '22023';
    end if;
    if exists (
      select from jsonb_array_elements(wave->'categories') as item(value)
      where jsonb_typeof(item.value) <> 'string' or btrim(item.value #>> '{}') = ''
    ) or exists (
      select from jsonb_array_elements_text(wave->'categories') as item(name)
      group by lower(btrim(item.name)) having count(*) > 1
    ) or exists (
      select from public.categories as category
      join public.races as race on race.id = category.race_id
      where race.event_id = new_event_id and exists (
        select from jsonb_array_elements_text(wave->'categories') as item(name)
        where lower(btrim(item.name)) = lower(category.name)
      )
    ) then
      raise exception 'Each category must have a unique name within this event.' using errcode = '22023';
    end if;

    local_start := event_day + (wave->>'start')::time;
    scheduled_start := local_start at time zone event_timezone;
    if scheduled_start at time zone event_timezone <> local_start then
      raise exception 'A wave starts at a time skipped by the local clock. Choose another time.' using errcode = '22023';
    end if;

    insert into public.races (event_id, name, scheduled_start_ms, lap_count, distance_meters)
    values (new_event_id, btrim(wave->>'name'), (extract(epoch from scheduled_start) * 1000)::bigint,
      (wave->>'laps')::integer, (wave->>'distance')::integer)
    returning id into wave_id;

    insert into public.categories (race_id, name)
    select wave_id, btrim(item.name) from jsonb_array_elements_text(wave->'categories') as item(name);
  end loop;

  insert into public.event_staff_assignments (event_id, user_id, role)
  values (new_event_id, organizer, 'organizer');
  return new_event_id;
end;
$$;

revoke all on function public.list_my_event_setup_organizations(),
  public.create_organized_event(uuid, uuid, text, date, text, text, text, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.list_my_event_setup_organizations(),
  public.create_organized_event(uuid, uuid, text, date, text, text, text, jsonb) to authenticated;
