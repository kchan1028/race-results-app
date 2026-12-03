create table public.race_confirmations (
  id uuid primary key default gen_random_uuid(),
  race_id uuid not null references public.races (id),
  kind text not null default 'lap_exceptions' check (kind = 'lap_exceptions'),
  observer_name text not null check (btrim(observer_name) <> ''),
  confirmed_by uuid not null,
  confirmed_at_ms bigint not null
    default floor(extract(epoch from clock_timestamp()) * 1000)::bigint
    check (confirmed_at_ms >= 0),
  ruling_watermark jsonb not null check (jsonb_typeof(ruling_watermark) = 'object')
);

create index race_confirmations_wave_idx
  on public.race_confirmations (race_id, confirmed_at_ms desc, id desc);

create function timing_private.current_ruling_watermark(wave_id uuid)
returns jsonb
language sql stable
set search_path = ''
as $$
  select coalesce(jsonb_object_agg(entry_id::text, version), '{}'::jsonb)
  from (
    select ruling.entry_id, max(ruling.version) as version
    from public.entry_rulings as ruling
    join public.entries as entry on entry.id = ruling.entry_id
    where entry.race_id = wave_id
    group by ruling.entry_id
  ) as latest_rulings;
$$;

create function timing_private.capture_race_confirmation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if not exists (
    select 1
    from public.races as race
    join public.events as event on event.id = race.event_id
    where race.id = new.race_id and event.discipline = 'criterium'
  ) then
    raise exception 'Lap confirmation requires a criterium wave' using errcode = '23514';
  end if;
  if new.ruling_watermark is distinct from timing_private.current_ruling_watermark(new.race_id) then
    raise exception 'Lap rulings changed before confirmation' using errcode = '23514';
  end if;
  new.confirmed_at_ms := floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
  return new;
end;
$$;

create function timing_private.reject_race_confirmation_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Race confirmations are append-only' using errcode = '55000';
end;
$$;

create trigger race_confirmations_capture
before insert on public.race_confirmations
for each row execute function timing_private.capture_race_confirmation();

create trigger race_confirmations_append_only
before update or delete or truncate on public.race_confirmations
for each statement execute function timing_private.reject_race_confirmation_mutation();

alter table public.race_confirmations enable row level security;
revoke all on public.race_confirmations from public, anon, authenticated, service_role;
revoke all on function timing_private.current_ruling_watermark(uuid), timing_private.capture_race_confirmation(),
  timing_private.reject_race_confirmation_mutation() from public, anon, authenticated, service_role;
