alter table public.crossings add column official_removal_reason text check (
  official_removal_reason is null or (deleted and length(btrim(official_removal_reason)) between 1 and 240)
);

create function public.remove_official_crossing(
  wave_id uuid, target_crossing uuid, expected_version integer, write_id uuid, reason text
)
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  official_id uuid := auth.uid();
  saved public.crossings%rowtype;
  prior public.crossings%rowtype;
  removal_reason text := btrim(reason);
begin
  perform 1 from public.races as wave
  join public.event_staff_assignments as staff on staff.event_id = wave.event_id
  where wave.id = wave_id and staff.user_id = official_id and staff.role = 'official'
  for key share of staff;
  if not found then
    raise exception 'Only an assigned official can remove the crossing' using errcode = '42501';
  end if;
  if expected_version is null or expected_version < 1 or write_id is null
    or coalesce(length(removal_reason), 0) not between 1 and 240 then
    raise exception 'Choose a crossing and enter a reason up to 240 characters' using errcode = '22023';
  end if;

  -- Use the same wave write as other official corrections and the freeze transaction.
  update public.races set preselected_for_shadow = preselected_for_shadow where id = wave_id;
  select * into saved from public.crossings where client_id = write_id;
  if found then
    if saved.race_id = wave_id and saved.crossing_id = target_crossing
      and saved.version = expected_version + 1::bigint and saved.operator_id = official_id
      and saved.official_removal_reason = removal_reason then
      return write_id;
    end if;
    raise exception 'This write ID belongs to another crossing change' using errcode = '23505';
  end if;

  select * into prior from public.crossings
    where race_id = wave_id and crossing_id = target_crossing order by version desc limit 1;
  if prior.version is distinct from expected_version then
    raise exception 'The crossing changed. Reload the wave before removing it' using errcode = 'P0015';
  end if;
  if prior.deleted or prior.state <> 'accepted' or prior.source <> 'manual' then
    raise exception 'Only an active manual crossing can be removed' using errcode = '22023';
  end if;
  if exists (
    select from (
      select distinct on (crossing_id) state, deleted, insert_before_crossing_id
      from public.crossings where race_id = wave_id order by crossing_id, version desc
    ) as latest
    where latest.state = 'accepted' and not latest.deleted and latest.insert_before_crossing_id = target_crossing
  ) then
    raise exception 'Remove the unmeasured placements that use this crossing first' using errcode = '22023';
  end if;

  insert into public.crossings (
    crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms, clock_offset_ms,
    source, confidence, state, device_id, operator_id, media_reference, deleted,
    insert_before_crossing_id, insert_before_version, official_removal_reason
  ) values (
    target_crossing, expected_version + 1, write_id, wave_id, prior.bib, prior.captured_at_ms, prior.crossed_at_ms,
    prior.clock_offset_ms, prior.source, prior.confidence, prior.state, prior.device_id, official_id,
    prior.media_reference, true, prior.insert_before_crossing_id, prior.insert_before_version, removal_reason
  );
  return write_id;
end;
$$;

revoke all on function public.remove_official_crossing(uuid, uuid, integer, uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.remove_official_crossing(uuid, uuid, integer, uuid, text) to authenticated;


drop trigger check_timer_undo on public.crossings;
create trigger check_timer_undo before insert on public.crossings
for each row when (new.deleted and new.official_removal_reason is null)
execute function timing_private.check_timer_undo();

-- This column has no client INSERT grant. The only writer is the official action above.
-- Share its wave lock with the placement action so a newly placed rider cannot race a removal.
create or replace function public.record_unmeasured_place(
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

  update public.races set preselected_for_shadow = preselected_for_shadow where id = wave_id;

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
