alter table public.crossings
  add column placement_evidence text check (
    placement_evidence is null or (
      placement_evidence in ('video', 'judge') and insert_before_crossing_id is not null
    )
  );

create function public.record_unmeasured_place(
  wave_id uuid,
  write_id uuid,
  rider_bib integer,
  anchor_id uuid,
  anchor_version integer,
  evidence text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  official_id uuid := auth.uid();
  anchor_device_id uuid;
begin
  if not exists (
    select from public.races as wave
    join public.event_staff_assignments as assignment on assignment.event_id = wave.event_id
    where wave.id = wave_id and assignment.user_id = official_id and assignment.role = 'official'
  ) then
    raise exception 'An assigned official must record the placement' using errcode = '42501';
  end if;

  if rider_bib is null or evidence is null or evidence not in ('video', 'judge')
    or not exists (select from public.entries as entry where entry.race_id = wave_id and entry.bib = rider_bib) then
    raise exception 'Select a rider in the wave and provide placement evidence' using errcode = '22023';
  end if;

  -- A lost reply can be retried even after a later correction to the anchor.
  if not exists (select from public.crossings where client_id = write_id) then
    select crossing.device_id into anchor_device_id
    from public.crossings as crossing
    where crossing.race_id = wave_id and crossing.crossing_id = anchor_id
      and crossing.version = anchor_version and crossing.crossed_at_ms is not null
      and crossing.state = 'accepted' and not crossing.deleted
      and not exists (
        select from public.crossings as revision
        where revision.crossing_id = anchor_id and revision.version > anchor_version
      );

    if not found then
      raise exception 'Refresh the crossing list and select a current measured anchor' using errcode = '22023';
    end if;

    insert into public.crossings (
      crossing_id, version, client_id, race_id, bib, captured_at_ms, clock_offset_ms,
      source, state, device_id, operator_id, insert_before_crossing_id, insert_before_version,
      placement_evidence
    ) values (
      write_id, 1, write_id, wave_id, rider_bib,
      floor(extract(epoch from clock_timestamp()) * 1000)::bigint, 0,
      'manual', 'accepted', anchor_device_id, official_id, anchor_id, anchor_version, evidence
    ) on conflict (client_id) do nothing;
  end if;

  if not exists (
    select from public.crossings as placed
    where placed.client_id = write_id and placed.crossing_id = write_id and placed.version = 1
      and placed.operator_id = official_id and placed.race_id = wave_id and placed.bib = rider_bib
      and placed.insert_before_crossing_id = anchor_id and placed.insert_before_version = anchor_version
      and placed.placement_evidence = evidence
  ) then
    raise exception 'This write ID belongs to a different capture' using errcode = '23505';
  end if;

  return write_id;
end
$$;

revoke all on function public.record_unmeasured_place(uuid, uuid, integer, uuid, integer, text)
  from public, anon, authenticated, service_role;
grant execute on function public.record_unmeasured_place(uuid, uuid, integer, uuid, integer, text)
  to authenticated;
