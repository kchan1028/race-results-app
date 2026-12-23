-- An automatic approval happens before anyone checks the wave, so it leaves the gun time and phone
-- replacement open. They lock when an official approves. Timer Undo and the unresolved-sprint mark
-- still close at the first snapshot of either kind.
-- The four functions below are unchanged except for which approval locks them.

create function timing_private.officially_approved(wave_id uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select from public.result_snapshots as snapshot
    where snapshot.race_id = wave_id and snapshot.approval = 'official'
  );
$$;

revoke all on function timing_private.officially_approved(uuid)
  from public, anon, authenticated, service_role;

create or replace function public.record_race_start(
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
  actor_id uuid := auth.uid();
  current_version integer;
  saved_version integer;
begin
  if not exists (
    select from public.races as wave
    join public.event_staff_assignments as assignment on assignment.event_id = wave.event_id
    where wave.id = wave_id and assignment.user_id = actor_id and (
      assignment.role = 'official'
      or (assignment.role = 'starter' and expected_version = 0 and start_source = 'starter_phone')
    )
  ) then
    raise exception 'This account cannot save that gun time' using errcode = '42501';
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
    and gun_ms = gun_time_ms and source = start_source and entered_by = actor_id;
  if found then
    return saved_version;
  end if;

  if timing_private.officially_approved(wave_id) then
    raise exception 'Gun time can only be changed before an official approves the wave' using errcode = '55000';
  end if;

  select coalesce(max(version), 0) into current_version
  from public.race_starts where race_id = wave_id;
  if current_version <> expected_version then
    raise exception 'Gun time changed. Refresh the wave and review the current start' using errcode = 'P0012';
  end if;

  insert into public.race_starts (race_id, version, gun_ms, source, entered_by)
  values (wave_id, current_version + 1, gun_time_ms, start_source, actor_id)
  returning version into saved_version;
  return saved_version;
end
$$;

create or replace function public.load_official_wave_review(wave_id uuid)
returns table (
  discipline text,
  gun_time_ms bigint,
  lap_confirmation text,
  device_evidence jsonb,
  wave_bibs integer[],
  crossings jsonb,
  gun_time_context jsonb
)
language sql
stable
security definer
set search_path = ''
as $$
  select evidence.discipline, evidence.gun_time_ms, evidence.lap_confirmation, evidence.device_evidence,
    array(select entry.bib from public.entries as entry where entry.race_id = wave_id order by entry.bib),
    coalesce((
      select jsonb_agg(to_jsonb(input) order by input.crossing_id, input.version)
      from (
        select crossing.race_id, crossing.crossing_id, crossing.version, crossing.bib,
          crossing.crossed_at_ms, crossing.captured_at_ms, crossing.unresolved_sprint,
          crossing.state, crossing.deleted, crossing.insert_before_crossing_id
        from public.crossings as crossing
        where crossing.race_id = wave_id
      ) as input
    ), '[]'::jsonb),
    jsonb_build_object(
      'version', coalesce(start.version, 0),
      'source', start.source,
      'timezone', event.timezone,
      'event_date', event.event_date,
      'locked', timing_private.officially_approved(wave_id)
    )
  from public.races as wave
  join public.events as event on event.id = wave.event_id
  cross join lateral timing_private.wave_wrap_up_evidence(wave.id) as evidence
  left join lateral (
    select version, source from public.race_starts
    where race_id = wave.id order by version desc limit 1
  ) as start on true
  where wave.id = wave_id and exists (
    select from public.event_staff_assignments as assignment
    where assignment.event_id = wave.event_id and assignment.user_id = (select auth.uid()) and assignment.role = 'official'
  );
$$;

create or replace function public.approve_timing_device_handoff(
  wave_id uuid, expected_device_id uuid, replacement_device_id uuid
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  official_id uuid := auth.uid();
  current_binding public.race_device_timers%rowtype;
  saved public.race_devices%rowtype;
  handoff_ms bigint;
begin
  perform 1 from public.races as wave
    join public.event_staff_assignments as staff on staff.event_id = wave.event_id
    where wave.id = wave_id and staff.user_id = official_id and staff.role = 'official'
    for key share of staff;
  if not found then
    raise exception 'An assigned official must approve the device handoff' using errcode = '42501';
  end if;
  if expected_device_id is null or replacement_device_id is null or expected_device_id = replacement_device_id then
    raise exception 'Choose a different replacement device' using errcode = '22023';
  end if;

  -- Serialize against freeze and other handoffs for this wave.
  update public.races set preselected_for_shadow = preselected_for_shadow where id = wave_id;
  select * into saved from public.race_devices where race_id = wave_id and device_id = replacement_device_id;
  if found then
    if saved.replaces_device_id = expected_device_id and saved.approved_by = official_id then
      return saved.active_from_ms;
    end if;
    raise exception 'This device is already registered for the wave' using errcode = '23505';
  end if;

  if timing_private.officially_approved(wave_id) then
    raise exception 'Device handoff is closed once an official approves the wave' using errcode = '55000';
  end if;
  select * into current_binding from public.race_device_timers
    where race_id = wave_id and device_id = expected_device_id for key share;
  if not found then
    raise exception 'The current device has no timer assignment' using errcode = '55000';
  end if;

  handoff_ms := floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
  perform public.replace_race_device(wave_id, expected_device_id, replacement_device_id, handoff_ms);
  update public.race_devices set replaces_device_id = expected_device_id, approved_by = official_id
    where race_id = wave_id and device_id = replacement_device_id;
  insert into public.race_device_timers (race_id, device_id, event_id, timer_id)
    values (wave_id, replacement_device_id, current_binding.event_id, current_binding.timer_id);

  -- Keep the previous binding so the old phone can still sync its queue.
  return handoff_ms;
end;
$$;

create or replace function public.list_my_open_device_handoffs()
returns table (
  race_id uuid,
  event_name text,
  event_date date,
  wave_name text,
  device_id uuid
)
language sql
stable
security definer
set search_path = ''
as $$
  select wave.id, event.name, event.event_date, wave.name, device.device_id
  from public.event_staff_assignments as assignment
  join public.events as event on event.id = assignment.event_id
  join public.races as wave on wave.event_id = event.id
  join public.race_devices as device
    on device.race_id = wave.id and device.active_to_ms is null
  join public.race_device_timers as binding
    on binding.race_id = device.race_id and binding.device_id = device.device_id
  where assignment.user_id = (select auth.uid())
    and assignment.role = 'official'
    and not timing_private.officially_approved(wave.id)
  order by event.event_date, wave.scheduled_start_ms, wave.id;
$$;
