-- Signed-in timers append their own manual captures and device finish reports through the API.
-- Policies call the operator check, which must read device bindings that API roles cannot see,
-- so it runs with its owner's privileges. It still compares against the caller's auth.uid().
alter function timing_private.is_bound_timing_operator(uuid, uuid, uuid) security definer;
grant usage on schema timing_private to authenticated;
grant execute on function timing_private.is_bound_timing_operator(uuid, uuid, uuid) to authenticated;

-- received_at keeps the database clock, so it is left out of the column grants. A retry uses
-- insert ... on conflict (client_id) do nothing, which needs SELECT on client_id and a SELECT
-- policy covering the row. Timers see only the client IDs of their own bound writes.
grant select (client_id) on public.crossings, public.device_wave_events to authenticated;
grant insert (
  crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms, clock_offset_ms,
  source, confidence, state, device_id, operator_id, media_reference, deleted, unresolved_sprint,
  insert_before_crossing_id, insert_before_version, device_seq
) on public.crossings to authenticated;

create policy crossings_insert_bound_timer on public.crossings
  for insert to authenticated
  with check (
    source = 'manual'
    and timing_private.is_bound_timing_operator(race_id, device_id, operator_id)
  );

create policy crossings_select_bound_timer_retry_keys on public.crossings
  for select to authenticated
  using (timing_private.is_bound_timing_operator(race_id, device_id, operator_id));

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
  using (timing_private.is_bound_timing_operator(race_id, device_id, entered_by));
