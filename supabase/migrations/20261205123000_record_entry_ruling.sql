create function public.record_entry_ruling(
  wave_id uuid,
  target_entry_id uuid,
  write_id uuid,
  expected_version integer,
  ruling_kind text,
  ruling_source text,
  laps_down_count integer default null,
  pulled_on_lap integer default null,
  pulled_in_order integer default null,
  free_lap_note text default null
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := auth.uid();
  wave_discipline text;
  lap_limit integer;
  prior_version integer;
  saved public.entry_rulings%rowtype;
begin
  select event.discipline, wave.lap_count into wave_discipline, lap_limit
  from public.races as wave
  join public.events as event on event.id = wave.event_id
  join public.event_staff_assignments as assignment on assignment.event_id = event.id
  where wave.id = wave_id and assignment.user_id = actor_id and assignment.role = 'official';
  if not found then
    raise exception 'An assigned official must record the ruling' using errcode = '42501';
  end if;

  if write_id is null or expected_version is null or expected_version < 0 then
    raise exception 'Provide the ruling write ID and current version' using errcode = '22023';
  end if;

  -- Use the wave row shared by freeze so a snapshot cannot commit an older reviewed ruling.
  update public.races set preselected_for_shadow = preselected_for_shadow where id = wave_id;
  if not exists (select from public.entries where id = target_entry_id and race_id = wave_id for no key update) then
    raise exception 'Select a rider entered in this wave' using errcode = '22023';
  end if;

  select * into saved from public.entry_rulings where client_id = write_id;
  if found then
    if saved.entry_id = target_entry_id and saved.made_by = actor_id
      and saved.version = expected_version + 1::bigint
      and saved.kind = ruling_kind and saved.source = ruling_source
      and saved.laps_down is not distinct from laps_down_count
      and saved.pull_lap is not distinct from pulled_on_lap
      and saved.pull_order is not distinct from pulled_in_order
      and saved.free_lap_reason is not distinct from free_lap_note then
      return saved.version;
    end if;
    raise exception 'This write ID belongs to a different ruling' using errcode = '23505';
  end if;

  if (ruling_kind in ('laps_down', 'free_lap') and wave_discipline <> 'criterium')
    or (ruling_kind = 'laps_down' and laps_down_count >= lap_limit)
    or (ruling_kind = 'pulled' and wave_discipline = 'criterium' and pulled_on_lap > lap_limit) then
    raise exception 'The lap ruling does not fit this wave' using errcode = '22023';
  end if;

  select coalesce(max(version), 0) into prior_version
  from public.entry_rulings where entry_id = target_entry_id;
  if prior_version <> expected_version then
    raise exception 'The ruling changed. Reload the wave and review it again' using errcode = 'P0013';
  end if;

  insert into public.entry_rulings (
    entry_id, version, client_id, kind, laps_down, pull_lap, pull_order, free_lap_reason, source, made_by, made_at_ms
  ) values (
    target_entry_id, prior_version + 1, write_id, ruling_kind, laps_down_count, pulled_on_lap,
    pulled_in_order, free_lap_note, ruling_source, actor_id, floor(extract(epoch from clock_timestamp()) * 1000)::bigint
  );
  return prior_version + 1;
end
$$;

revoke all on function public.record_entry_ruling(uuid, uuid, uuid, integer, text, text, integer, integer, integer, text)
  from public, anon, authenticated, service_role;
grant execute on function public.record_entry_ruling(uuid, uuid, uuid, integer, text, text, integer, integer, integer, text)
  to authenticated;

-- A roster import must not carry an existing ruling to a different rider or wave.
create function timing_private.preserve_ruled_entry()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if exists (select from public.entry_rulings where entry_id = old.id) then
    raise exception 'An entry with ruling history cannot change rider or wave' using errcode = '55000';
  end if;
  return new;
end
$$;

revoke all on function timing_private.preserve_ruled_entry() from public, anon, authenticated, service_role;

create trigger preserve_ruled_entry
before update of rider_id, race_id on public.entries
for each row when ((old.rider_id, old.race_id) is distinct from (new.rider_id, new.race_id))
execute function timing_private.preserve_ruled_entry();

create function public.list_wave_entry_rulings(wave_id uuid)
returns table (
  entry_id uuid,
  bib integer,
  version integer,
  kind text,
  source text,
  laps_down integer,
  pull_lap integer,
  pull_order integer,
  free_lap_reason text
)
language sql stable security definer
set search_path = ''
as $$
  select entry.id, entry.bib, coalesce(latest.version, 0), latest.kind, latest.source,
    latest.laps_down, latest.pull_lap, latest.pull_order, latest.free_lap_reason
  from public.entries as entry
  join public.event_staff_assignments as assignment on assignment.event_id = entry.event_id
  left join lateral (
    select ruling.version, ruling.kind, ruling.source, ruling.laps_down, ruling.pull_lap,
      ruling.pull_order, ruling.free_lap_reason
    from public.entry_rulings as ruling
    where ruling.entry_id = entry.id order by ruling.version desc limit 1
  ) as latest on true
  where entry.race_id = wave_id and assignment.user_id = (select auth.uid()) and assignment.role = 'official'
  order by entry.bib;
$$;

revoke all on function public.list_wave_entry_rulings(uuid) from public, anon, authenticated, service_role;
grant execute on function public.list_wave_entry_rulings(uuid) to authenticated;
