alter table public.crossings add column bib_correction_evidence text check (
  bib_correction_evidence is null or (
    bib_correction_evidence in ('video', 'judge') and version > 1 and bib is not null
    and source = 'manual' and state = 'accepted' and crossed_at_ms is not null and not deleted
  )
);

create function public.correct_measured_bib(
  wave_id uuid, measured_crossing uuid, expected_version integer, corrected_bib integer,
  write_id uuid, evidence text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  official_id uuid := auth.uid();
  prior public.crossings%rowtype;
  saved public.crossings%rowtype;
begin
  if not exists (
    select from public.races as wave
    join public.event_staff_assignments as assignment on assignment.event_id = wave.event_id
    where wave.id = wave_id and assignment.user_id = official_id and assignment.role = 'official'
  ) then
    raise exception 'An assigned official must correct the bib' using errcode = '42501';
  end if;
  if expected_version is null or expected_version < 1 or corrected_bib is null or write_id is null
    or evidence is null or evidence not in ('video', 'judge') then
    raise exception 'Select a crossing and provide a bib and evidence' using errcode = '22023';
  end if;

  -- Conflicts with freeze and other official corrections use the same wave row.
  update public.races set preselected_for_shadow = preselected_for_shadow where id = wave_id;
  select * into saved from public.crossings where client_id = write_id;
  if found then
    if saved.race_id = wave_id and saved.crossing_id = measured_crossing
      and saved.version = expected_version + 1::bigint and saved.bib = corrected_bib
      and saved.operator_id = official_id and saved.bib_correction_evidence = evidence then
      return write_id;
    end if;
    raise exception 'This write ID belongs to a different correction' using errcode = '23505';
  end if;

  select * into prior from public.crossings where race_id = wave_id and crossing_id = measured_crossing
  order by version desc limit 1;
  if prior.version is distinct from expected_version then
    raise exception 'The crossing changed. Reload the wave before correcting it' using errcode = 'P0015';
  end if;
  if prior.deleted or prior.state <> 'accepted' or prior.source <> 'manual'
    or prior.crossed_at_ms is null or prior.bib is not distinct from corrected_bib then
    raise exception 'Select a measured manual crossing and a different bib' using errcode = '22023';
  end if;

  -- Take the same bib lock as the insert trigger before checking the roster.
  perform pg_advisory_xact_lock_shared(hashtextextended('crossing_bib:' || wave_id::text || ':' || corrected_bib::text, 0));
  if not exists (select from public.entries where race_id = wave_id and bib = corrected_bib) then
    raise exception 'Select a bib entered in this wave' using errcode = '22023';
  end if;

  insert into public.crossings (
    crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms, clock_offset_ms,
    source, confidence, state, device_id, operator_id, media_reference, bib_correction_evidence
  ) values (
    measured_crossing, expected_version + 1, write_id, wave_id, corrected_bib,
    prior.captured_at_ms, prior.crossed_at_ms, prior.clock_offset_ms, prior.source, prior.confidence,
    prior.state, prior.device_id, official_id, prior.media_reference, evidence
  );
  return write_id;
end
$$;

revoke all on function public.correct_measured_bib(uuid, uuid, integer, integer, uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.correct_measured_bib(uuid, uuid, integer, integer, uuid, text)
  to authenticated;
