create function timing_private.check_unresolved_sprint_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  prior public.crossings%rowtype;
begin
  if (select auth.uid()) is null then
    return new;
  end if;
  if not timing_private.is_bound_timing_operator(new.race_id, new.device_id, new.operator_id) then
    raise exception 'This timer cannot revise the crossing' using errcode = '42501';
  end if;

  -- Serialize this check with a freeze and with another correction from the same wave.
  perform from public.races where id = new.race_id for no key update;
  if exists (
    select from public.crossings as saved
    where saved.client_id = new.client_id and saved.race_id = new.race_id
      and saved.crossing_id = new.crossing_id and saved.version = new.version
      and saved.device_id = new.device_id and saved.operator_id = new.operator_id
      and saved.unresolved_sprint
  ) then
    return new; -- The sender's no-op conflict target acknowledges the saved revision.
  end if;
  select * into prior from public.crossings
  where race_id = new.race_id and crossing_id = new.crossing_id
  order by version desc limit 1;

  -- crossings_unresolved_sprint_correction requires the new row to stay manual, accepted,
  -- active and without a bib. Both clock offsets are NOT NULL in public.crossings.
  if not found or prior.version <> new.version - 1 or prior.bib is not null
    or prior.deleted or prior.unresolved_sprint or prior.state <> 'accepted'
    or prior.source <> 'manual' or prior.device_id <> new.device_id
    or prior.operator_id <> new.operator_id
    or prior.crossed_at_ms is distinct from new.crossed_at_ms
    or prior.clock_offset_ms is distinct from new.clock_offset_ms
    or new.captured_at_ms < prior.captured_at_ms
    or exists (
      select from public.result_snapshots as snapshot
      where snapshot.race_id = new.race_id
        and snapshot.frozen_at_ms <= new.captured_at_ms - new.clock_offset_ms
    ) then
    raise exception 'The unresolved sprint correction was refused' using errcode = 'P0010';
  end if;
  return new;
end;
$$;

revoke all on function timing_private.check_unresolved_sprint_write()
  from public, anon, authenticated, service_role;

create trigger check_unresolved_sprint_write before insert on public.crossings
for each row when (new.unresolved_sprint)
execute function timing_private.check_unresolved_sprint_write();
