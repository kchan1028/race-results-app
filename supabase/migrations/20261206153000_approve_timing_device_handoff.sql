alter table public.race_devices
  add column replaces_device_id uuid,
  add column approved_by uuid references auth.users (id),
  add foreign key (race_id, replaces_device_id) references public.race_devices (race_id, device_id),
  add check (
    (replaces_device_id is null and approved_by is null)
    or (role = 'replacement' and replaces_device_id is not null and approved_by is not null)
  );

create function public.approve_timing_device_handoff(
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

  if exists (select from public.result_snapshots where race_id = wave_id) then
    raise exception 'Device handoff is closed after the first freeze' using errcode = '55000';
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

revoke all on function public.approve_timing_device_handoff(uuid, uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.approve_timing_device_handoff(uuid, uuid, uuid) to authenticated;

-- Keep approval audit fields out of the freeze input and frozen scoring context.
create or replace function timing_private.read_freeze_inputs(wave_id uuid, official_id uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'raceId', wave.id,
    'discipline', facts.discipline,
    'lapCount', wave.lap_count,
    'gunTime', (
      select jsonb_build_object('version', start.version, 'epochMs', start.gun_ms)
      from public.race_starts as start
      where start.race_id = wave.id
      order by start.version desc
      limit 1
    ),
    'lapConfirmation', facts.lap_confirmation,
    'confirmationId', (
      select confirmation.id
      from public.race_confirmations as confirmation
      where confirmation.race_id = wave.id
        and confirmation.ruling_watermark = timing_private.current_ruling_watermark(wave.id)
      order by confirmation.confirmed_at_ms desc, confirmation.id desc
      limit 1
    ),
    'deviceEvidence', facts.device_evidence,
    'devices', coalesce((
      select jsonb_agg(jsonb_build_object(
        'device_id', device.device_id, 'role', device.role,
        'active_from_ms', device.active_from_ms, 'active_to_ms', device.active_to_ms
      ) order by device.active_from_ms, device.device_id)
      from public.race_devices as device
      where device.race_id = wave.id
    ), '[]'::jsonb),
    'scoringRoster', coalesce((
      select jsonb_agg(to_jsonb(roster_entry) order by roster_entry.bib)
      from (
        select entry.id as entry_id, entry.rider_id, entry.category_id, entry.bib
        from public.entries as entry
        where entry.race_id = wave.id
      ) as roster_entry
    ), '[]'::jsonb),
    'crossings', coalesce((
      select jsonb_agg(to_jsonb(latest) order by latest.crossing_id)
      from (
        select distinct on (crossing.crossing_id)
          crossing.race_id, crossing.crossing_id, crossing.version, crossing.bib,
          crossing.crossed_at_ms, crossing.captured_at_ms, crossing.clock_offset_ms,
          crossing.device_id, crossing.unresolved_sprint, crossing.state, crossing.deleted,
          crossing.insert_before_crossing_id, crossing.insert_before_version
        from public.crossings as crossing
        where crossing.race_id = wave.id
        order by crossing.crossing_id, crossing.version desc
      ) as latest
    ), '[]'::jsonb),
    'rulings', coalesce((
      select jsonb_agg(to_jsonb(latest) order by latest.entry_id)
      from (
        select distinct on (ruling.entry_id)
          ruling.entry_id, ruling.version, ruling.kind, ruling.laps_down,
          ruling.pull_lap, ruling.pull_order, ruling.free_lap_reason, ruling.source
        from public.entry_rulings as ruling
        join public.entries as entry on entry.id = ruling.entry_id
        where entry.race_id = wave.id
        order by ruling.entry_id, ruling.version desc
      ) as latest
    ), '[]'::jsonb)
  )
  from public.races as wave
  cross join lateral timing_private.wave_wrap_up_evidence(wave.id) as facts
  where wave.id = wave_id
    and exists (
      select from public.event_staff_assignments as assignment
      where assignment.event_id = wave.event_id
        and assignment.user_id = official_id and assignment.role = 'official'
    );
$$;
