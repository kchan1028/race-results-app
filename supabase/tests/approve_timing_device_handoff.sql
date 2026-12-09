begin;

do $$
declare
  club uuid;
  fixture_event uuid;
  wave uuid;
  prior uuid := gen_random_uuid();
  spare uuid := gen_random_uuid();
  approver uuid := gen_random_uuid();
  unassigned uuid := gen_random_uuid();
  timer uuid := gen_random_uuid();
  handoff bigint;
begin
  insert into auth.users (id) values (approver), (unassigned), (timer);
  insert into public.organizations (name) values ('Fixture club') returning id into club;
  insert into public.events (organization_id, name, event_date, venue, timezone, discipline)
    values (club, 'Fixture crit', '2030-04-07', 'Fixture park', 'America/Los_Angeles', 'criterium')
    returning id into fixture_event;
  insert into public.races (event_id, name, scheduled_start_ms, lap_count)
    values (fixture_event, 'Fixture wave', 1000, 3) returning id into wave;
  insert into public.event_staff_assignments (event_id, user_id, role)
    values (fixture_event, approver, 'official'), (fixture_event, timer, 'timer');
  insert into public.race_devices (race_id, device_id, role, active_from_ms)
    values (wave, prior, 'primary', 1000);
  insert into public.race_device_timers (race_id, device_id, event_id, timer_id)
    values (wave, prior, fixture_event, timer);

  if has_function_privilege('anon', 'public.approve_timing_device_handoff(uuid,uuid,uuid)', 'execute')
    or has_function_privilege('service_role', 'public.approve_timing_device_handoff(uuid,uuid,uuid)', 'execute') then
    raise exception 'An unauthorized API role can call the handoff function';
  end if;
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', timer)::text, true);
  begin
    perform public.approve_timing_device_handoff(wave, prior, spare);
    raise exception 'A timer approved a device handoff';
  exception when insufficient_privilege then null;
  end;
  perform set_config('request.jwt.claims', json_build_object('sub', unassigned)::text, true);
  begin
    perform public.approve_timing_device_handoff(wave, prior, spare);
    raise exception 'An unassigned user approved a device handoff';
  exception when insufficient_privilege then null;
  end;

  perform set_config('request.jwt.claims', json_build_object('sub', approver)::text, true);
  begin
    perform public.approve_timing_device_handoff(wave, prior, prior);
    raise exception 'An official reused the current device as its own replacement';
  exception when invalid_parameter_value then null;
  end;
  handoff := public.approve_timing_device_handoff(wave, prior, spare);
  if public.approve_timing_device_handoff(wave, prior, spare) is distinct from handoff then
    raise exception 'Retry did not return the original handoff time';
  end if;
  begin
    perform public.approve_timing_device_handoff(wave, prior, gen_random_uuid());
    raise exception 'A stale approval replaced the active device';
  exception when object_not_in_prerequisite_state then null;
  end;

  perform set_config('request.jwt.claims', json_build_object('sub', timer)::text, true);
  if (select array_agg(device_id) from public.list_my_timing_assignments() where race_id = wave)
    is distinct from array[spare]
    or (select role from public.list_my_timing_assignments() where race_id = wave) is distinct from 'replacement' then
    raise exception 'The timer was not switched to the replacement assignment';
  end if;
  insert into public.crossings (
    client_id, crossing_id, version, race_id, captured_at_ms, crossed_at_ms,
    clock_offset_ms, source, state, device_id, operator_id, device_seq
  ) values (gen_random_uuid(), gen_random_uuid(), 1, wave, handoff - 1, handoff - 1,
    0, 'manual', 'accepted', prior, timer, 1);
  insert into public.device_wave_events (
    client_id, race_id, device_id, kind, crossing_count, last_seq, captured_at_ms, source, entered_by
  ) values (gen_random_uuid(), wave, prior, 'end', 1, 1, handoff - 1, 'device', timer);

  reset role;
  if not exists (select from public.race_devices where race_id = wave and device_id = prior and active_to_ms = handoff)
    or not exists (select from public.race_devices where race_id = wave and device_id = spare
      and active_from_ms = handoff and active_to_ms is null and approved_by = approver and replaces_device_id = prior) then
    raise exception 'The device windows or approval audit do not match';
  end if;

  insert into public.race_starts (race_id, version, gun_ms, source, entered_by)
    values (wave, 1, 1100, 'radio', approver);
  insert into public.result_snapshots (
    race_id, seq, frozen_by, engine_version, gun_time_version, crossings_watermark,
    rulings_watermark, created_after_official_load, device_evidence
  ) values (wave, 1, approver, 'fixture-engine', 1, '{}', '{}', false, '[]');
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', approver)::text, true);
  begin
    perform public.approve_timing_device_handoff(wave, spare, gen_random_uuid());
    raise exception 'An official changed devices after freeze';
  exception when object_not_in_prerequisite_state then null;
  end;
  if public.approve_timing_device_handoff(wave, prior, spare) is distinct from handoff then
    raise exception 'Freeze prevented acknowledgement of an earlier handoff';
  end if;
end;
$$;

rollback;
