begin isolation level serializable;

do $$
declare
  club uuid;
  event_id uuid;
  wave uuid;
  official uuid := gen_random_uuid();
  timer uuid := gen_random_uuid();
  starter uuid := gen_random_uuid();
  phone uuid := gen_random_uuid();
  spare uuid := gen_random_uuid();
  snapshot_seq integer;
begin
  -- Only the freeze executor may run the automatic path; the shared writers are private.
  if exists (
    select from unnest(array['anon', 'authenticated', 'service_role']) as role_name
    cross join unnest(array[
      'timing_private.automatic_freeze_view(uuid,uuid)',
      'timing_private.append_automatic_freeze(uuid,uuid,text,jsonb,boolean)',
      'timing_private.write_snapshot(uuid,uuid,text,jsonb,text)',
      'timing_private.write_approval_defaults(uuid,uuid,jsonb,boolean)',
      'timing_private.wave_freeze_inputs(uuid)'
    ]) as fn
    where has_function_privilege(role_name, fn, 'execute')
  ) or not has_function_privilege('race_freeze_executor', 'timing_private.append_automatic_freeze(uuid,uuid,text,jsonb,boolean)', 'execute')
    or has_function_privilege('race_freeze_executor', 'timing_private.write_snapshot(uuid,uuid,text,jsonb,text)', 'execute') then
    raise exception 'Only the freeze executor may approve automatically, through the checked functions';
  end if;

  insert into auth.users (id) values (official), (timer), (starter);
  insert into public.organizations (name) values ('Fixture Club') returning id into club;
  insert into public.events (organization_id, name, event_date, venue, timezone, discipline)
  values (club, 'Fixture Hills', '2030-04-06', 'Fixture Park', 'America/Los_Angeles', 'road') returning id into event_id;
  insert into public.event_staff_assignments (event_id, user_id, role)
  values (event_id, official, 'official'), (event_id, timer, 'timer'), (event_id, starter, 'starter');
  insert into public.races (event_id, name, scheduled_start_ms, lap_count)
  values (event_id, 'Fixture road wave', 1901808000000, 3) returning id into wave;
  insert into public.race_starts (race_id, version, gun_ms, source, entered_by)
  values (wave, 1, 1901808000000, 'starter_phone', starter);

  insert into public.race_devices (race_id, device_id, role, active_from_ms) values (wave, phone, 'primary', 1000);
  insert into public.race_device_timers (race_id, device_id, event_id, timer_id)
  select races.id, phone, races.event_id, timer from public.races where races.id = wave;

  -- The official path is unchanged: only an official reads the freeze inputs.
  if timing_private.read_freeze_inputs(wave, timer) is not null or timing_private.read_freeze_inputs(wave, official) is null then
    raise exception 'The official freeze inputs must stay official-only';
  end if;
  -- The automatic path accepts a timer or an official, not a starter.
  if timing_private.automatic_freeze_view(wave, timer) is null or timing_private.automatic_freeze_view(wave, starter) is not null then
    raise exception 'Automatic approval is for the event''s timers and officials';
  end if;
  begin
    perform timing_private.append_automatic_freeze(wave, starter, 'road-finish-v1', '[]'::jsonb, false);
    raise exception 'A starter approved a wave automatically';
  exception when insufficient_privilege then null;
  end;

  snapshot_seq := timing_private.append_automatic_freeze(wave, timer, 'road-finish-v1', '[]'::jsonb, false);
  if snapshot_seq is distinct from 1
    or (select approval || ':' || (frozen_by = timer)::text from public.result_snapshots where race_id = wave) is distinct from 'automatic:true' then
    raise exception 'Expected one automatic snapshot by the timer';
  end if;

  -- A wave is approved automatically only once.
  begin
    perform timing_private.append_automatic_freeze(wave, timer, 'road-finish-v1', '[]'::jsonb, false);
    raise exception 'A wave was approved automatically twice';
  exception when sqlstate 'P0015' then null;
  end;

  -- Nobody has checked the wave yet, so an official can still correct the gun time and replace the phone.
  perform set_config('request.jwt.claims', json_build_object('sub', official)::text, true);
  set local role authenticated;
  if (select gun_time_context -> 'locked' from public.load_official_wave_review(wave)) is distinct from 'false'::jsonb then
    raise exception 'An automatic approval must not show the gun time as locked';
  end if;
  if public.record_race_start(wave, 1, 1901808001000, 'radio') is distinct from 2 then
    raise exception 'An official must be able to correct the gun time after an automatic approval';
  end if;
  if (select device_id from public.list_my_open_device_handoffs() where race_id = wave) is distinct from phone then
    raise exception 'Phone replacement must stay listed after an automatic approval';
  end if;
  if public.approve_timing_device_handoff(wave, phone, spare) is null then
    raise exception 'An official must be able to replace the phone after an automatic approval';
  end if;
  reset role;

  -- The automatic snapshot keeps the gun time it was approved with.
  if (select gun_time_version from public.result_snapshots where race_id = wave) is distinct from 1 then
    raise exception 'Correcting the gun time changed the automatic snapshot';
  end if;

  -- An official can still approve again, recorded as an official approval.
  snapshot_seq := timing_private.append_freeze(wave, official, 'road-finish-v1');
  if snapshot_seq is distinct from 2
    or (select approval from public.result_snapshots where race_id = wave and result_snapshots.seq = 2) is distinct from 'official' then
    raise exception 'Expected the official approval to be recorded as official';
  end if;

  -- The official approval locks both.
  set local role authenticated;
  if (select gun_time_context -> 'locked' from public.load_official_wave_review(wave)) is distinct from 'true'::jsonb
    or exists (select from public.list_my_open_device_handoffs() where race_id = wave) then
    raise exception 'An official approval must lock the gun time and phone replacement';
  end if;
  begin
    perform public.record_race_start(wave, 2, 1901808002000, 'radio');
    raise exception 'An official changed the gun time after an official approval';
  exception when object_not_in_prerequisite_state then null;
  end;
  begin
    perform public.approve_timing_device_handoff(wave, spare, gen_random_uuid());
    raise exception 'An official replaced a phone after an official approval';
  exception when object_not_in_prerequisite_state then null;
  end;
  reset role;
end
$$;

rollback;
