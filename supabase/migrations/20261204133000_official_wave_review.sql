create function public.load_official_wave_review(wave_id uuid)
returns table (
  discipline text,
  gun_time_ms bigint,
  lap_confirmation text,
  device_evidence jsonb,
  wave_bibs integer[],
  crossings jsonb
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
    ), '[]'::jsonb)
  from timing_private.wave_wrap_up_evidence(wave_id) as evidence
  where exists (
    select from public.races as wave
    join public.event_staff_assignments as assignment on assignment.event_id = wave.event_id
    where wave.id = wave_id and assignment.user_id = (select auth.uid()) and assignment.role = 'official'
  );
$$;

revoke all on function public.load_official_wave_review(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.load_official_wave_review(uuid) to authenticated;
