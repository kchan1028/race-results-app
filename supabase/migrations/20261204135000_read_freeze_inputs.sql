-- The server supplies the account ID after validating its session. API roles cannot call this
-- function with an arbitrary account ID. Its caller also needs read access to the inputs.
create function timing_private.read_freeze_inputs(wave_id uuid, official_id uuid)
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
      select jsonb_agg(to_jsonb(device) - 'race_id' order by device.active_from_ms, device.device_id)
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

revoke all on function timing_private.read_freeze_inputs(uuid, uuid)
  from public, anon, authenticated, service_role;
