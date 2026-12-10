-- Share one snapshot projection across official replay and the server's public result page.
create function timing_private.frozen_wave_payload(wave_id uuid, snapshot_seq integer)
returns jsonb
language sql stable security definer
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
  join public.race_starts as start on start.race_id = snapshot.race_id
    and start.version = snapshot.gun_time_version
  where snapshot.race_id = wave_id and snapshot.seq = snapshot_seq;
$$;

revoke all on function timing_private.frozen_wave_payload(uuid, integer)
  from public, anon, authenticated, service_role, race_freeze_executor;

create or replace function timing_private.replay_frozen_wave(wave_id uuid, snapshot_seq integer, official_id uuid)
returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select timing_private.frozen_wave_payload(wave_id, snapshot_seq)
  where exists (
    select from public.races as wave
    join public.event_staff_assignments as assignment on assignment.event_id = wave.event_id
    where wave.id = wave_id and assignment.user_id = official_id and assignment.role = 'official'
  );
$$;

create function timing_private.list_public_events(needle text, event_year integer, discipline_filter text, page_offset integer)
returns table (id uuid, name text, event_date date, venue text, club text, discipline text, has_results boolean)
language sql stable security definer
set search_path = ''
as $$
  select event.id, event.name, event.event_date, event.venue, organization.name, event.discipline,
    exists (select from public.races as wave where wave.event_id = event.id and wave.published_snapshot_seq is not null)
  from public.events as event
  join public.organizations as organization on organization.id = event.organization_id
  where event.public_visibility and event.published
    and (event_year is null or extract(year from event.event_date) = event_year)
    and (discipline_filter is null or event.discipline = discipline_filter)
    and strpos(lower(concat_ws(' ', event.name, event.venue, organization.name)), lower(trim(coalesce(needle, '')))) > 0
  order by event.event_date desc, event.id
  limit 31 offset greatest(0, page_offset);
$$;

create function timing_private.read_public_event(target_event uuid)
returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', event.id, 'name', event.name, 'event_date', event.event_date, 'venue', event.venue,
    'club', organization.name, 'discipline', event.discipline, 'timezone', event.timezone,
    'waves', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', wave.id, 'name', wave.name, 'scheduled_start_ms', wave.scheduled_start_ms,
        'has_results', wave.published_snapshot_seq is not null, 'categories', coalesce((
          select jsonb_agg(jsonb_build_object('id', category.id, 'name', category.name) order by category.name)
          from public.categories as category where category.race_id = wave.id
        ), '[]'::jsonb)
      ) order by wave.scheduled_start_ms, wave.id)
      from public.races as wave where wave.event_id = event.id
    ), '[]'::jsonb)
  )
  from public.events as event
  join public.organizations as organization on organization.id = event.organization_id
  where event.id = target_event and event.public_visibility and event.published;
$$;

create function timing_private.read_public_result(target_event uuid, target_wave uuid)
returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'snapshot', timing_private.frozen_wave_payload(wave.id, snapshot.seq),
    'roster', coalesce((
      select jsonb_agg(jsonb_build_object('bib', saved.bib, 'name', rider.name, 'team', entry.team))
      from jsonb_to_recordset(snapshot.scoring_roster) as saved(entry_id uuid, rider_id uuid, bib integer)
      join public.riders as rider on rider.id = saved.rider_id
      left join public.entries as entry on entry.id = saved.entry_id and entry.event_id = event.id
        and entry.rider_id = saved.rider_id
      where not rider.hide_from_public_results
    ), '[]'::jsonb)
  )
  from public.events as event
  join public.races as wave on wave.event_id = event.id
  join public.result_snapshots as snapshot on snapshot.race_id = wave.id and snapshot.seq = wave.published_snapshot_seq
  where event.id = target_event and wave.id = target_wave and event.public_visibility and event.published;
$$;

revoke all on function timing_private.list_public_events(text, integer, text, integer),
  timing_private.read_public_event(uuid), timing_private.read_public_result(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function timing_private.list_public_events(text, integer, text, integer),
  timing_private.read_public_event(uuid), timing_private.read_public_result(uuid, uuid)
  to race_freeze_executor;
