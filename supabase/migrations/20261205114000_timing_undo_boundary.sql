create function timing_private.check_timer_undo()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  original public.crossings%rowtype;
begin
  if (select auth.uid()) is null then
    return new;
  end if;
  if new.unresolved_sprint then
    raise exception 'Undo cannot also mark an unresolved sprint' using errcode = '23514';
  end if;
  if not timing_private.is_bound_timing_operator(new.race_id, new.device_id, new.operator_id) then
    raise exception 'This timer cannot undo the crossing' using errcode = '42501';
  end if;

  select * into original from public.crossings
  where race_id = new.race_id and crossing_id = new.crossing_id and version = 1;
  if not found or original.device_id <> new.device_id or original.operator_id <> new.operator_id
    or original.source <> 'manual' then
    raise exception 'This timer cannot undo the crossing' using errcode = '42501';
  end if;

  -- Write the same wave row as the serializable freeze transaction so a freeze that already
  -- read the old crossing cannot commit after this Undo.
  update public.races set preselected_for_shadow = preselected_for_shadow where id = new.race_id;
  if exists (
    select from public.crossings as saved
    where saved.client_id = new.client_id and saved.race_id = new.race_id
      and saved.crossing_id = new.crossing_id and saved.version = new.version
      and saved.device_id = new.device_id and saved.operator_id = new.operator_id and saved.deleted
  ) then
    return new;
  end if;

  if new.version <> 2 or original.state <> 'accepted' or new.state <> original.state
    or original.device_seq is null or new.device_seq is not null
    or new.bib is distinct from original.bib
    or new.crossed_at_ms is distinct from original.crossed_at_ms
    or new.clock_offset_ms is distinct from original.clock_offset_ms
    or new.confidence is distinct from original.confidence
    or new.media_reference is distinct from original.media_reference
    or new.captured_at_ms < original.captured_at_ms
    or new.captured_at_ms - original.captured_at_ms >= 10000
    or exists (select from public.result_snapshots where race_id = new.race_id)
    or exists (
      select from public.crossings
      where race_id = new.race_id and crossing_id = new.crossing_id and version > 1
    )
    or exists (
      select from public.crossings as newer
      where newer.race_id = new.race_id and newer.device_id = new.device_id
        and newer.device_seq > original.device_seq and newer.captured_at_ms <= new.captured_at_ms
    ) then
    raise exception 'The crossing could not be undone' using errcode = 'P0011';
  end if;
  return new;
end;
$$;

revoke all on function timing_private.check_timer_undo()
  from public, anon, authenticated, service_role;

create trigger check_timer_undo before insert on public.crossings
for each row when (new.deleted)
execute function timing_private.check_timer_undo();
