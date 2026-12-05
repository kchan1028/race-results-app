create function public.record_race_start(
  wave_id uuid,
  expected_version integer,
  gun_time_ms bigint,
  start_source text
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  official_id uuid := auth.uid();
  current_version integer;
  saved_version integer;
begin
  if not exists (
    select from public.races as wave
    join public.event_staff_assignments as assignment on assignment.event_id = wave.event_id
    where wave.id = wave_id and assignment.user_id = official_id and assignment.role = 'official'
  ) then
    raise exception 'An assigned official must record the gun time' using errcode = '42501';
  end if;

  if expected_version is null or expected_version < 0 or gun_time_ms is null or gun_time_ms < 0
    or start_source is null or start_source not in ('starter_phone', 'radio') then
    raise exception 'Provide a gun time and its source' using errcode = '22023';
  end if;

  -- Write the same wave row as freeze so neither operation can commit with stale start history.
  update public.races set preselected_for_shadow = preselected_for_shadow where id = wave_id;

  -- A lost reply can be acknowledged after a later correction or freeze.
  select version into saved_version
  from public.race_starts
  where race_id = wave_id and version = expected_version + 1::bigint
    and gun_ms = gun_time_ms and source = start_source and entered_by = official_id;
  if found then
    return saved_version;
  end if;

  if exists (select from public.result_snapshots where race_id = wave_id) then
    raise exception 'Gun time can only be changed before the first freeze' using errcode = '55000';
  end if;

  select coalesce(max(version), 0) into current_version
  from public.race_starts where race_id = wave_id;
  if current_version <> expected_version then
    raise exception 'Gun time changed. Refresh the wave and review the current start' using errcode = 'P0012';
  end if;

  insert into public.race_starts (race_id, version, gun_ms, source, entered_by)
  values (wave_id, current_version + 1, gun_time_ms, start_source, official_id)
  returning version into saved_version;
  return saved_version;
end
$$;

revoke all on function public.record_race_start(uuid, integer, bigint, text)
  from public, anon, authenticated, service_role;
grant execute on function public.record_race_start(uuid, integer, bigint, text) to authenticated;
