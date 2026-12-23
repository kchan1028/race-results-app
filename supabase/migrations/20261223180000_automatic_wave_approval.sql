-- Automatic approval: a clean wave is approved when its timers end it, with no official review.
-- The server approves only a wave never approved before, and only for staff assigned to its event
-- (a timer or an official). The snapshot records who triggered it and that the approval was automatic.
-- Shared pieces are split out so the official and automatic paths write the same way.

alter table public.result_snapshots
  add column approval text not null default 'official' check (approval in ('official', 'automatic'));

-- The freeze inputs without an access check; callers check access first.
create function timing_private.wave_freeze_inputs(wave_id uuid)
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
  where wave.id = wave_id;
$$;

create or replace function timing_private.read_freeze_inputs(wave_id uuid, official_id uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select timing_private.wave_freeze_inputs(wave_id)
  where exists (
    select from public.races as wave
    join public.event_staff_assignments as assignment on assignment.event_id = wave.event_id
    where wave.id = wave_id and assignment.user_id = official_id and assignment.role = 'official'
  );
$$;

-- The inputs for an automatic approval: any timer or official assigned to the wave's event.
create function timing_private.automatic_freeze_view(wave_id uuid, actor_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select timing_private.wave_freeze_inputs(wave_id)
    || jsonb_build_object('head', coalesce((
      select max(snapshot.seq) from public.result_snapshots as snapshot where snapshot.race_id = wave_id
    ), 0))
  where exists (
    select from public.races as wave
    join public.event_staff_assignments as assignment on assignment.event_id = wave.event_id
    where wave.id = wave_id and assignment.user_id = actor_id and assignment.role in ('timer', 'official')
  );
$$;

-- Writes the approval defaults (DNF rulings and lap confirmation); callers check access first.
create function timing_private.write_approval_defaults(wave_id uuid, actor_id uuid, defaults jsonb, confirm_laps boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  item jsonb;
  target uuid;
  next_kind text;
  next_version integer;
  latest public.entry_rulings%rowtype;
begin
  if current_setting('transaction_isolation') <> 'serializable' then
    raise exception 'Approval writes require a serializable transaction' using errcode = '55000';
  end if;
  if jsonb_typeof(defaults) is distinct from 'array' then
    raise exception 'Provide the approval rulings as a list' using errcode = '22023';
  end if;

  -- Serialize with ruling edits and the snapshot, as the ruling and freeze functions do.
  update public.races set preselected_for_shadow = preselected_for_shadow where id = wave_id;
  perform set_config('timing_private.approval_write', 'on', true);

  for item in select value from jsonb_array_elements(defaults) loop
    target := (item ->> 'entry_id')::uuid;
    next_kind := item ->> 'kind';
    next_version := (item ->> 'version')::integer;
    if not exists (select from public.entries where id = target and race_id = wave_id) then
      raise exception 'Select a rider entered in this wave' using errcode = '22023';
    end if;
    latest := null;
    select * into latest from public.entry_rulings where entry_id = target order by version desc limit 1;
    -- A DNF goes only to a rider with no ruling or a cleared one; a clear only undoes an approval DNF.
    -- With no earlier ruling the fields are null, so the allowed transitions must be true, not just not false.
    if next_version is distinct from coalesce(latest.version, 0) + 1
      or (
        (next_kind = 'dnf' and coalesce(latest.kind, 'clear') = 'clear')
        or (next_kind = 'clear' and latest.kind = 'dnf' and latest.source = 'approval')
      ) is not true then
      raise exception 'The rulings changed. Review the wave again' using errcode = 'P0014';
    end if;
    insert into public.entry_rulings (entry_id, version, client_id, kind, source, made_by, made_at_ms)
    values (target, next_version, gen_random_uuid(), next_kind, 'approval', actor_id,
      floor(extract(epoch from clock_timestamp()) * 1000)::bigint);
  end loop;

  perform set_config('timing_private.approval_write', 'off', true);

  if confirm_laps then
    insert into public.race_confirmations (race_id, observer_name, confirmed_by, ruling_watermark)
    values (wave_id, 'Confirmed by approving the results', actor_id,
      timing_private.current_ruling_watermark(wave_id));
  end if;
end;
$$;

create or replace function timing_private.apply_approval_defaults(
  wave_id uuid,
  official_id uuid,
  defaults jsonb,
  confirm_laps boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select from public.races as wave
    join public.event_staff_assignments as assignment on assignment.event_id = wave.event_id
    where wave.id = wave_id and assignment.user_id = official_id and assignment.role = 'official'
  ) then
    raise exception 'An assigned official must approve this wave' using errcode = '42501';
  end if;
  perform timing_private.write_approval_defaults(wave_id, official_id, defaults, confirm_laps);
end;
$$;

-- Writes one snapshot from freeze inputs; callers check access first.
create function timing_private.write_snapshot(wave_id uuid, actor_id uuid, engine text, inputs jsonb, approval_kind text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  next_seq integer;
begin
  -- Updating the wave serializes the snapshot and load transactions in both directions.
  update public.races set preselected_for_shadow = preselected_for_shadow where id = wave_id;

  next_seq := (inputs ->> 'head')::integer + 1;
  insert into public.result_snapshots (
    race_id, seq, frozen_by, approval, engine_version, gun_time_version, crossings_watermark,
    rulings_watermark, confirmation_id, device_evidence,
    scoring_context
  ) values (
    wave_id, next_seq, actor_id, approval_kind, engine, (inputs #>> '{gunTime,version}')::integer,
    coalesce((
      select jsonb_object_agg(crossing ->> 'crossing_id', crossing -> 'version')
      from jsonb_array_elements(inputs -> 'crossings') as crossing
    ), '{}'::jsonb),
    coalesce((
      select jsonb_object_agg(ruling ->> 'entry_id', ruling -> 'version')
      from jsonb_array_elements(inputs -> 'rulings') as ruling
    ), '{}'::jsonb),
    (inputs ->> 'confirmationId')::uuid,
    inputs -> 'deviceEvidence',
    jsonb_build_object('lapCount', inputs -> 'lapCount', 'devices', inputs -> 'devices',
      'preselected', (select preselected_for_shadow from public.races where id = wave_id))
  );
  return next_seq;
end;
$$;

create or replace function timing_private.append_freeze(wave_id uuid, official_id uuid, engine text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  inputs jsonb;
begin
  if current_setting('transaction_isolation') <> 'serializable' then
    raise exception 'Snapshot writes require a serializable transaction' using errcode = '55000';
  end if;
  inputs := timing_private.freeze_view(wave_id, official_id);
  if inputs is null then
    raise exception 'An assigned official must freeze this wave' using errcode = '42501';
  end if;
  return timing_private.write_snapshot(wave_id, official_id, engine, inputs, 'official');
end;
$$;

-- Automatic approval: writes the defaults and the first snapshot together, for a wave never approved.
create function timing_private.append_automatic_freeze(
  wave_id uuid,
  actor_id uuid,
  engine text,
  defaults jsonb,
  confirm_laps boolean
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  inputs jsonb;
begin
  if current_setting('transaction_isolation') <> 'serializable' then
    raise exception 'Snapshot writes require a serializable transaction' using errcode = '55000';
  end if;
  if timing_private.automatic_freeze_view(wave_id, actor_id) is null then
    raise exception 'A timer or official assigned to the event must end this wave' using errcode = '42501';
  end if;
  if exists (select from public.result_snapshots where race_id = wave_id) then
    raise exception 'This wave is already approved' using errcode = 'P0015';
  end if;
  perform timing_private.write_approval_defaults(wave_id, actor_id, defaults, confirm_laps);
  -- Read again so the snapshot records the rulings and confirmation just written.
  inputs := timing_private.automatic_freeze_view(wave_id, actor_id);
  return timing_private.write_snapshot(wave_id, actor_id, engine, inputs, 'automatic');
end;
$$;

revoke all on function timing_private.wave_freeze_inputs(uuid), timing_private.write_approval_defaults(uuid, uuid, jsonb, boolean),
  timing_private.write_snapshot(uuid, uuid, text, jsonb, text), timing_private.automatic_freeze_view(uuid, uuid),
  timing_private.append_automatic_freeze(uuid, uuid, text, jsonb, boolean)
  from public, anon, authenticated, service_role;
grant execute on function timing_private.automatic_freeze_view(uuid, uuid),
  timing_private.append_automatic_freeze(uuid, uuid, text, jsonb, boolean)
  to race_freeze_executor;
