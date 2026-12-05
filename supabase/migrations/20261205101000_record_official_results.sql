create or replace function timing_private.append_freeze(wave_id uuid, official_id uuid, engine text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  inputs jsonb;
  next_seq integer;
begin
  if current_setting('transaction_isolation') <> 'serializable' then
    raise exception 'Snapshot writes require a serializable transaction' using errcode = '55000';
  end if;

  inputs := timing_private.freeze_view(wave_id, official_id);
  if inputs is null then
    raise exception 'An assigned official must freeze this wave' using errcode = '42501';
  end if;

  -- Updating the wave serializes the snapshot and load transactions in both directions.
  update public.races set preselected_for_shadow = preselected_for_shadow where id = wave_id;

  next_seq := (inputs ->> 'head')::integer + 1;
  insert into public.result_snapshots (
    race_id, seq, frozen_by, engine_version, gun_time_version, crossings_watermark,
    rulings_watermark, confirmation_id, device_evidence,
    scoring_context
  ) values (
    wave_id, next_seq, official_id, engine, (inputs #>> '{gunTime,version}')::integer,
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

create or replace function timing_private.replay_frozen_wave(wave_id uuid, snapshot_seq integer, official_id uuid)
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

create function timing_private.record_official_results(
  wave_id uuid,
  snapshot_seq integer,
  official_id uuid,
  load_id uuid,
  normalized_rows jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  next_seq integer;
  saved_rows jsonb;
  previous public.official_result_loads%rowtype;
begin
  if current_setting('transaction_isolation') <> 'serializable' then
    raise exception 'Official loads require a serializable transaction' using errcode = '55000';
  end if;
  if timing_private.replay_frozen_wave(wave_id, snapshot_seq, official_id) is null then
    raise exception 'An assigned official must select an existing snapshot' using errcode = '42501';
  end if;

  update public.races set preselected_for_shadow = preselected_for_shadow where id = wave_id;
  select loaded.* into previous
  from public.official_result_loads as loaded
  where loaded.race_id = wave_id and loaded.request_id = load_id;
  if found then
    if previous.snapshot_seq <> snapshot_seq or previous.loaded_by <> official_id
      or previous.rows is distinct from timing_private.normalize_official_rows(normalized_rows) then
      raise exception 'This request ID belongs to a different official result load' using errcode = '23505';
    end if;
    return jsonb_build_object('seq', previous.seq, 'rows', previous.rows);
  end if;

  select coalesce(max(seq), 0) + 1 into next_seq
  from public.official_result_loads where race_id = wave_id;
  insert into public.official_result_loads(race_id, seq, snapshot_seq, loaded_by, request_id, rows)
  values (wave_id, next_seq, snapshot_seq, official_id, load_id, normalized_rows)
  returning rows into saved_rows;
  return jsonb_build_object('seq', next_seq, 'rows', saved_rows);
end;
$$;

revoke all on function timing_private.record_official_results(uuid, integer, uuid, uuid, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function timing_private.record_official_results(uuid, integer, uuid, uuid, jsonb)
  to race_freeze_executor;
