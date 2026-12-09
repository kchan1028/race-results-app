create function public.record_paper_finish_count(wave_id uuid, timing_device_id uuid, reported_count integer, write_id uuid)
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  official_id uuid := auth.uid();
  saved public.device_wave_events%rowtype;
begin
  perform 1 from public.races as wave
  join public.event_staff_assignments as staff on staff.event_id = wave.event_id
  where wave.id = wave_id and staff.user_id = official_id and staff.role = 'official'
  for key share of staff;
  if not found then
    raise exception 'Only an assigned official can record a paper count' using errcode = '42501';
  end if;
  if write_id is null or reported_count is null or reported_count < 0
    or not exists (select from public.race_devices where race_id = wave_id and device_id = timing_device_id) then
    raise exception 'Select a registered phone and enter its recorded count' using errcode = '22023';
  end if;

  -- Serialize with freeze. A lost response can be retried with the same write ID.
  update public.races set preselected_for_shadow = preselected_for_shadow where id = wave_id;
  insert into public.device_wave_events (
    client_id, race_id, device_id, kind, crossing_count, captured_at_ms, source, entered_by
  ) values (
    write_id, wave_id, timing_device_id, 'end', reported_count,
    floor(extract(epoch from clock_timestamp()) * 1000)::bigint, 'paper', official_id
  ) on conflict (client_id) do nothing;
  select * into saved from public.device_wave_events where client_id = write_id;
  if saved.race_id <> wave_id or saved.device_id <> timing_device_id or saved.crossing_count is distinct from reported_count
      or saved.source <> 'paper' or saved.entered_by <> official_id then
    raise exception 'This write ID belongs to a different finish report' using errcode = '23505';
  end if;
  return write_id;
end;
$$;

revoke all on function public.record_paper_finish_count(uuid, uuid, integer, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.record_paper_finish_count(uuid, uuid, integer, uuid) to authenticated;

-- A later paper count can fill a gap in evidence, but only for captures already in the snapshot.
create function timing_private.snapshot_device_evidence(snapshot public.result_snapshots)
returns jsonb
language sql stable
set search_path = ''
as $$
  select coalesce(jsonb_agg(case
    when paper.crossing_count is null then frozen.item
    else jsonb_set(frozen.item, '{status}', to_jsonb(case
      when phone.kind = 'resume' then 'resumed'
      when phone.crossing_count <> paper.crossing_count then 'report_conflict'
      when paper.crossing_count = (
        select count(*) from jsonb_object_keys(snapshot.crossings_watermark) as included(id)
        join public.crossings as capture
          on capture.race_id = snapshot.race_id and capture.crossing_id = included.id::uuid
        where capture.version = 1 and capture.device_seq is not null and capture.device_id = frozen.device_id
      ) then 'matched'
      else 'count_mismatch'
    end))
  end order by frozen.position), '[]'::jsonb)
  from (
    select item, position, (item ->> 'device_id')::uuid as device_id
    from jsonb_array_elements(snapshot.device_evidence) with ordinality as evidence(item, position)
  ) as frozen
  left join lateral (
    select crossing_count from public.device_wave_events
    where race_id = snapshot.race_id and device_id = frozen.device_id and source = 'paper'
      and captured_at_ms > snapshot.frozen_at_ms
    order by received_at desc, client_id desc limit 1
  ) as paper on true
  left join lateral (
    select kind, crossing_count from public.device_wave_events
    where race_id = snapshot.race_id and device_id = frozen.device_id and source = 'device'
    order by received_at desc, client_id desc limit 1
  ) as phone on paper.crossing_count is not null;
$$;

revoke all on function timing_private.snapshot_device_evidence(public.result_snapshots)
  from public, anon, authenticated, service_role;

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
    'deviceEvidence', timing_private.snapshot_device_evidence(snapshot),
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
