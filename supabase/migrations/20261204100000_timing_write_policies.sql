-- Signed-in timers append their own manual captures and device finish reports through the API.
-- Policies call the operator check, which must read device bindings that API roles cannot see,
-- so it runs with its owner's privileges. It still compares against the caller's auth.uid().
alter function timing_private.is_bound_timing_operator(uuid, uuid, uuid) security definer;
grant usage on schema timing_private to authenticated;
grant execute on function timing_private.is_bound_timing_operator(uuid, uuid, uuid) to authenticated;

-- A timer may revise only manual crossings first captured on a device bound to that timer, and
-- only while the latest version is that timer's own unplaced manual write from the device, so a
-- judge's or official's later version cannot be superseded. The
-- lookup runs with the owner's privileges because timers cannot read other crossing columns, and
-- it checks the caller's binding itself so a direct call reveals nothing outside that device.
create function timing_private.revises_same_device_crossing(
  write_race_id uuid,
  write_crossing_id uuid,
  write_version integer,
  write_device_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select timing_private.is_bound_timing_operator(write_race_id, write_device_id, (select auth.uid()))
    and (write_version = 1 or exists (
      select from public.crossings as original
      where original.race_id = write_race_id
        and original.crossing_id = write_crossing_id
        and original.version = 1
        and original.device_id = write_device_id
        and original.source = 'manual'
    ) and exists (
      select from public.crossings as latest
      where latest.race_id = write_race_id
        and latest.crossing_id = write_crossing_id
        and latest.version = write_version - 1
        and latest.device_id = write_device_id
        and latest.operator_id = (select auth.uid())
        and latest.source = 'manual'
        and latest.insert_before_crossing_id is null
    ));
$$;

revoke all on function timing_private.revises_same_device_crossing(uuid, uuid, integer, uuid)
  from public, anon, authenticated, service_role;
grant execute on function timing_private.revises_same_device_crossing(uuid, uuid, integer, uuid)
  to authenticated;

-- received_at keeps the database clock, and placement references are for judges, so both are
-- left out of the column grants. A retry uses insert ... on conflict (client ID, wave, device,
-- writer) do nothing: the same writer's write from the same wave and device is skipped, while a
-- client ID reused anywhere else, including by a later timer on a rebound device, violates the
-- global client ID constraint and fails instead of being acknowledged. The conflict target needs
-- SELECT on its columns and a SELECT policy, so timers can read those four columns of their own
-- timing rows and nothing else.
create unique index crossings_retry_key
  on public.crossings (client_id, race_id, device_id, operator_id);
create unique index device_wave_events_retry_key
  on public.device_wave_events (client_id, race_id, device_id, entered_by);
grant select (client_id, race_id, device_id, operator_id) on public.crossings to authenticated;
grant select (client_id, race_id, device_id, entered_by) on public.device_wave_events to authenticated;

grant insert (
  crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms, clock_offset_ms,
  source, confidence, state, device_id, operator_id, media_reference, deleted, unresolved_sprint,
  device_seq
) on public.crossings to authenticated;

create policy crossings_insert_bound_timer on public.crossings
  for insert to authenticated
  with check (
    source = 'manual'
    and timing_private.is_bound_timing_operator(race_id, device_id, operator_id)
    and timing_private.revises_same_device_crossing(race_id, crossing_id, version, device_id)
  );

create policy crossings_select_bound_timer_retry_keys on public.crossings
  for select to authenticated
  using (
    source = 'manual'
    and timing_private.is_bound_timing_operator(race_id, device_id, operator_id)
  );

grant insert (
  client_id, race_id, device_id, kind, crossing_count, last_seq, captured_at_ms, source, entered_by
) on public.device_wave_events to authenticated;

create policy device_wave_events_insert_bound_timer on public.device_wave_events
  for insert to authenticated
  with check (
    source = 'device'
    and timing_private.is_bound_timing_operator(race_id, device_id, entered_by)
  );

create policy device_wave_events_select_bound_timer_retry_keys on public.device_wave_events
  for select to authenticated
  using (
    source = 'device'
    and timing_private.is_bound_timing_operator(race_id, device_id, entered_by)
  );
