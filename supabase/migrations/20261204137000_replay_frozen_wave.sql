create function timing_private.replay_frozen_wave(wave_id uuid, snapshot_seq integer, official_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'raceId', snapshot.race_id,
    'snapshotSeq', snapshot.seq,
    'engineVersion', snapshot.engine_version,
    'preselected', snapshot.scoring_context -> 'preselected',
    'createdAfterOfficialLoad', snapshot.created_after_official_load,
    'confirmedLaps', snapshot.confirmation_id is not null,
    'gunTimeMs', start.gun_ms,
    'lapCount', snapshot.scoring_context -> 'lapCount',
    'devices', snapshot.scoring_context -> 'devices',
    'scoringRoster', snapshot.scoring_roster,
    'deviceEvidence', snapshot.device_evidence,
    'crossings', coalesce((
      select jsonb_agg(to_jsonb(saved) order by saved.crossing_id)
      from (
        select crossing.race_id, crossing.crossing_id, crossing.version, crossing.bib,
          crossing.crossed_at_ms, crossing.captured_at_ms, crossing.clock_offset_ms,
          crossing.device_id, crossing.unresolved_sprint, crossing.state, crossing.deleted,
          crossing.insert_before_crossing_id
        from jsonb_each_text(snapshot.crossings_watermark) as recorded(id, version)
        join public.crossings as crossing on crossing.crossing_id = recorded.id::uuid
          and crossing.version = recorded.version::integer and crossing.race_id = snapshot.race_id
      ) as saved
    ), '[]'::jsonb),
    'rulings', coalesce((
      select jsonb_agg(to_jsonb(saved) order by saved.entry_id)
      from (
        select ruling.entry_id, ruling.version, ruling.kind, ruling.laps_down,
          ruling.pull_lap, ruling.pull_order
        from jsonb_each_text(snapshot.rulings_watermark) as recorded(id, version)
        join public.entry_rulings as ruling on ruling.entry_id = recorded.id::uuid
          and ruling.version = recorded.version::integer
      ) as saved
    ), '[]'::jsonb)
  )
  from public.result_snapshots as snapshot
  join public.races as wave on wave.id = snapshot.race_id
  join public.race_starts as start on start.race_id = snapshot.race_id
    and start.version = snapshot.gun_time_version
  where snapshot.race_id = wave_id and snapshot.seq = snapshot_seq
    and exists (
      select from public.event_staff_assignments as assignment
      where assignment.event_id = wave.event_id
        and assignment.user_id = official_id and assignment.role = 'official'
    );
$$;

revoke all on function timing_private.replay_frozen_wave(uuid, integer, uuid)
  from public, anon, authenticated, service_role;
grant execute on function timing_private.replay_frozen_wave(uuid, integer, uuid)
  to race_freeze_executor;
