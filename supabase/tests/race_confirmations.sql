begin;

do $$
declare
  club uuid;
  crit_event uuid;
  road_event uuid;
  wave uuid;
  road_wave uuid;
  category uuid;
  rider uuid;
  rider_entry uuid;
  actor uuid := gen_random_uuid();
  confirmation uuid;
  phone uuid := gen_random_uuid();
  start_ms bigint := 1901808000000;
begin
  insert into public.organizations (name) values ('Fixture Club') returning id into club;
  insert into public.events (organization_id, name, event_date, venue, timezone, discipline)
  values (club, 'Fixture Streets', '2030-04-07', 'Fixture Park', 'America/Los_Angeles', 'criterium')
  returning id into crit_event;
  insert into public.events (organization_id, name, event_date, venue, timezone, discipline)
  values (club, 'Fixture Hills', '2030-04-06', 'Fixture Park', 'America/Los_Angeles', 'road')
  returning id into road_event;
  insert into public.races (event_id, name, scheduled_start_ms, lap_count)
  values (crit_event, 'Fixture crit wave', start_ms, 24) returning id into wave;
  insert into public.races (event_id, name, scheduled_start_ms, lap_count)
  values (road_event, 'Fixture road wave', start_ms - 86400000, 3) returning id into road_wave;
  insert into public.categories (race_id, name) values (wave, 'A') returning id into category;
  insert into public.riders (name) values ('Fixture Rider') returning id into rider;
  insert into public.entries (event_id, race_id, category_id, rider_id, bib)
  values (crit_event, wave, category, rider, 137) returning id into rider_entry;

  if not exists (
    select from timing_private.wave_wrap_up_evidence(wave)
    where discipline = 'criterium' and gun_time_ms is null
      and lap_confirmation = 'missing' and device_evidence = '[]'::jsonb
  ) then
    raise exception 'Expected empty wrap-up facts for a wave with only a scheduled start';
  end if;

  insert into public.race_starts (race_id, version, gun_ms, source, entered_by) values
    (wave, 1, start_ms + 100, 'starter_phone', actor),
    (wave, 2, start_ms + 50, 'radio', actor);
  insert into public.race_devices (race_id, device_id, role, active_from_ms)
  values (wave, phone, 'primary', start_ms);
  insert into public.device_wave_events (
    client_id, race_id, device_id, kind, crossing_count, last_seq, captured_at_ms, source, entered_by
  ) values (gen_random_uuid(), wave, phone, 'end', 0, 0, start_ms + 500, 'device', actor);

  insert into public.entry_rulings (
    entry_id, version, client_id, kind, laps_down, source, made_by, made_at_ms
  ) values (rider_entry, 1, gen_random_uuid(), 'laps_down', 1, 'judge', actor, start_ms + 1000);

  insert into public.race_confirmations (race_id, observer_name, confirmed_by, ruling_watermark)
  values (wave, 'Fixture Observer', actor, jsonb_build_object(rider_entry::text, 1)) returning id into confirmation;

  if (select ruling_watermark from public.race_confirmations where id = confirmation)
    is distinct from jsonb_build_object(rider_entry::text, 1) then
    raise exception 'Expected the confirmation to preserve the reviewed ruling versions';
  end if;

  if not exists (
    select from timing_private.wave_wrap_up_evidence(wave)
    where gun_time_ms = start_ms + 50 and lap_confirmation = 'current'
      and device_evidence = jsonb_build_array(jsonb_build_object('device_id', phone, 'status', 'matched'))
  ) then
    raise exception 'Expected the latest gun time, current confirmation and matched phone evidence';
  end if;

  insert into public.entry_rulings (entry_id, version, client_id, kind, source, made_by, made_at_ms)
  values (rider_entry, 2, gen_random_uuid(), 'clear', 'judge', actor, start_ms + 2000);

  if timing_private.current_ruling_watermark(wave) is distinct from jsonb_build_object(rider_entry::text, 2)
    or (select ruling_watermark from public.race_confirmations where id = confirmation)
        is distinct from jsonb_build_object(rider_entry::text, 1)
    or (select lap_confirmation from timing_private.wave_wrap_up_evidence(wave)) is distinct from 'stale'
    or timing_private.current_ruling_watermark(road_wave) is distinct from '{}'::jsonb then
    raise exception 'A later ruling must make the recorded confirmation stale only for its own wave';
  end if;

  begin
    insert into public.race_confirmations (race_id, observer_name, confirmed_by, ruling_watermark)
    values (wave, 'Fixture Observer', actor, jsonb_build_object(rider_entry::text, 1));
    raise exception 'Accepted a confirmation of stale rulings';
  exception when check_violation then null;
  end;

  insert into public.race_confirmations (race_id, observer_name, confirmed_by, ruling_watermark, confirmed_at_ms)
  values (wave, 'Fixture Observer', actor, jsonb_build_object(rider_entry::text, 2), 0);
  if not exists (
    select from public.race_confirmations
    where race_id = wave and ruling_watermark = jsonb_build_object(rider_entry::text, 2) and confirmed_at_ms > 0
  ) then
    raise exception 'Expected the updated rulings and a server-stamped confirmation time';
  end if;

  if (select lap_confirmation from timing_private.wave_wrap_up_evidence(wave)) is distinct from 'current'
    or not exists (
      select from timing_private.wave_wrap_up_evidence(road_wave)
      where discipline = 'road' and gun_time_ms is null
        and lap_confirmation = 'missing' and device_evidence = '[]'::jsonb
    )
    or exists (select from timing_private.wave_wrap_up_evidence(gen_random_uuid())) then
    raise exception 'Expected a fresh confirmation and evidence limited to the requested wave';
  end if;

  begin
    insert into public.race_confirmations (race_id, observer_name, confirmed_by, ruling_watermark)
    values (road_wave, 'Fixture Observer', actor, '{}');
    raise exception 'Allowed lap exception confirmation for a road wave';
  exception when check_violation then null;
  end;

  begin
    update public.race_confirmations set observer_name = 'Another Observer' where id = confirmation;
    raise exception 'Updated confirmation history';
  exception when object_not_in_prerequisite_state then null;
  end;

  begin
    delete from public.race_confirmations where id = confirmation;
    raise exception 'Deleted confirmation history';
  exception when object_not_in_prerequisite_state then null;
  end;
  if not (select relrowsecurity from pg_class where oid = 'public.race_confirmations'::regclass)
    or exists (
      select from (values ('anon'), ('authenticated'), ('service_role')) as roles(role_name)
      where has_table_privilege(role_name, 'public.race_confirmations',
                                'select,insert,update,delete,truncate,references,trigger')
        or has_function_privilege(role_name, 'timing_private.current_ruling_watermark(uuid)', 'execute')
        or has_function_privilege(role_name, 'timing_private.wave_wrap_up_evidence(uuid)', 'execute')
    ) then
    raise exception 'Race confirmations, ruling watermarks and wrap-up evidence must remain private';
  end if;

  insert into auth.users (id) values (actor);
  insert into public.event_staff_assignments (event_id, user_id, role)
    values (crit_event, actor, 'official'), (road_event, actor, 'timer');
  insert into public.crossings (
    crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms,
    clock_offset_ms, source, state, device_id, operator_id
  ) values (gen_random_uuid(), 1, gen_random_uuid(), wave, 137, start_ms + 400, start_ms + 400,
    0, 'manual', 'accepted', phone, actor);

  perform set_config('fixture.review_actor', actor::text, true);
  perform set_config('fixture.review_wave', wave::text, true);
  perform set_config('fixture.review_road_wave', road_wave::text, true);
end
$$;

set local role authenticated;

do $$
declare
  wave uuid := current_setting('fixture.review_wave')::uuid;
  road_wave uuid := current_setting('fixture.review_road_wave')::uuid;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid())::text, true);
  if exists (select from public.load_official_wave_review(wave)) then
    raise exception 'An unassigned account can see official wrap-up inputs';
  end if;

  perform set_config('request.jwt.claims', json_build_object('sub', current_setting('fixture.review_actor'))::text, true);
  if not exists (
    select from public.load_official_wave_review(wave)
    where discipline = 'criterium' and lap_confirmation = 'current'
      and gun_time_context = '{"version": 2, "source": "radio", "timezone": "America/Los_Angeles", "event_date": "2030-04-07", "locked": false}'::jsonb
      and wave_bibs = array[137] and jsonb_array_length(crossings) = 1
      and crossings @> '[{"bib": 137, "state": "accepted", "deleted": false}]'::jsonb
  ) then
    raise exception 'The assigned official must receive the wave roster, crossing and wrap-up inputs';
  end if;

  if exists (select from public.load_official_wave_review(road_wave)) then
    raise exception 'The same user can read wrap-up inputs while assigned only as timer';
  end if;
end
$$;

reset role;
do $$
begin
  if has_function_privilege('anon', 'public.load_official_wave_review(uuid)', 'execute') then
    raise exception 'An anonymous account can execute the review query';
  end if;
end
$$;

do $$
declare
  wave uuid := current_setting('fixture.review_wave')::uuid;
  road_wave uuid := current_setting('fixture.review_road_wave')::uuid;
  official uuid := current_setting('fixture.review_actor')::uuid;
  inputs jsonb;
begin
  insert into public.crossings (
    crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms,
    clock_offset_ms, source, state, device_id, operator_id
  )
  select crossing_id, 2, gen_random_uuid(), wave, 137, captured_at_ms + 20, crossed_at_ms,
    20, 'manual', 'accepted', device_id, official
  from public.crossings where race_id = wave;

  inputs := timing_private.read_freeze_inputs(wave, official);
  if inputs is null
    or not inputs @> '{
      "discipline": "criterium",
      "lapCount": 24,
      "gunTime": {"version": 2, "epochMs": 1901808000050},
      "lapConfirmation": "current",
      "scoringRoster": [{"bib": 137}],
      "crossings": [{"version": 2, "bib": 137, "clock_offset_ms": 20}],
      "rulings": [{"version": 2, "kind": "clear"}]
    }'::jsonb
    or inputs ->> 'confirmationId' is null
    or jsonb_array_length(inputs -> 'devices') <> 1
    or jsonb_array_length(inputs -> 'crossings') <> 1 then
    raise exception 'The freeze view must contain the roster and current inputs of the wave';
  end if;
  if timing_private.read_freeze_inputs(road_wave, official) is not null
    or timing_private.read_freeze_inputs(wave, gen_random_uuid()) is not null then
    raise exception 'A timer or unassigned account can load freeze inputs';
  end if;
  if exists (
    select from (values ('anon'), ('authenticated'), ('service_role')) as roles(role_name)
    where has_function_privilege(role_name, 'timing_private.read_freeze_inputs(uuid, uuid)', 'execute')
  ) then
    raise exception 'API roles can invoke the private freeze view';
  end if;
end
$$;

rollback;
