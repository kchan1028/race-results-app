begin;

do $$
declare
  club uuid;
  fixture_event uuid;
  other_event uuid;
  wave uuid;
  other_wave uuid;
  unbound_wave uuid;
  prior uuid := gen_random_uuid();
  spare uuid := gen_random_uuid();
  other_device uuid := gen_random_uuid();
  unbound_device uuid := gen_random_uuid();
  approver uuid := gen_random_uuid();
  timer uuid := gen_random_uuid();
begin
  insert into auth.users (id) values (approver), (timer);
  insert into public.organizations (name) values ('Fixture club') returning id into club;
  insert into public.events (organization_id, name, event_date, venue, timezone, discipline)
    values (club, 'Fixture crit', '2030-04-07', 'Fixture park', 'America/Los_Angeles', 'criterium')
    returning id into fixture_event;
  insert into public.events (organization_id, name, event_date, venue, timezone, discipline)
    values (club, 'Other crit', '2030-04-08', 'Other park', 'America/Los_Angeles', 'criterium')
    returning id into other_event;
  insert into public.races (event_id, name, scheduled_start_ms, lap_count)
    values (fixture_event, 'Fixture wave', 1000, 3) returning id into wave;
  insert into public.races (event_id, name, scheduled_start_ms, lap_count)
    values (other_event, 'Other wave', 1000, 3) returning id into other_wave;
  insert into public.races (event_id, name, scheduled_start_ms, lap_count)
    values (fixture_event, 'Unbound wave', 2000, 3) returning id into unbound_wave;
  insert into public.event_staff_assignments (event_id, user_id, role)
    values (fixture_event, approver, 'official'), (fixture_event, timer, 'timer'),
           (other_event, timer, 'timer');
  insert into public.race_devices (race_id, device_id, role, active_from_ms)
    values (wave, prior, 'primary', 1000), (other_wave, other_device, 'primary', 1000),
           (unbound_wave, unbound_device, 'primary', 1000);
  insert into public.race_device_timers (race_id, device_id, event_id, timer_id)
    values (wave, prior, fixture_event, timer),
           (other_wave, other_device, other_event, timer);

  if has_function_privilege('anon', 'public.list_my_open_device_handoffs()', 'execute')
    or has_function_privilege('service_role', 'public.list_my_open_device_handoffs()', 'execute')
    or not has_function_privilege('authenticated', 'public.list_my_open_device_handoffs()', 'execute') then
    raise exception 'The handoff list has the wrong execute grants';
  end if;

  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', timer)::text, true);
  if exists (select from public.list_my_open_device_handoffs()) then
    raise exception 'A timer listed waves for a device handoff';
  end if;

  perform set_config('request.jwt.claims', json_build_object('sub', approver)::text, true);
  if (select device_id from public.list_my_open_device_handoffs() where race_id = wave) is distinct from prior
    or exists (select from public.list_my_open_device_handoffs() where race_id = other_wave)
    or exists (select from public.list_my_open_device_handoffs() where race_id = unbound_wave) then
    raise exception 'The official did not see only the assigned open device with a timer';
  end if;

  perform public.approve_timing_device_handoff(wave, prior, spare);
  if (select device_id from public.list_my_open_device_handoffs() where race_id = wave) is distinct from spare then
    raise exception 'The handoff list still shows the phone that was replaced';
  end if;

  reset role;
  insert into public.race_starts (race_id, version, gun_ms, source, entered_by)
    values (wave, 1, 1100, 'radio', approver);
  insert into public.result_snapshots (
    race_id, seq, frozen_by, engine_version, gun_time_version, crossings_watermark,
    rulings_watermark, created_after_official_load, device_evidence
  ) values (wave, 1, approver, 'fixture-engine', 1, '{}', '{}', false, '[]');
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', approver)::text, true);
  if exists (select from public.list_my_open_device_handoffs() where race_id = wave) then
    raise exception 'A frozen wave stayed open for a device handoff';
  end if;
end;
$$;

rollback;
