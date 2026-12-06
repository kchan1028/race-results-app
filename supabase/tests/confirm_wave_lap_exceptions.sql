begin;

do $$
declare
  club uuid;
  event uuid;
  road_event uuid;
  wave uuid;
  road_wave uuid;
  category uuid;
  rider uuid;
  target_entry uuid;
  official uuid := gen_random_uuid();
  timer uuid := gen_random_uuid();
  first_write uuid := gen_random_uuid();
  second_write uuid := gen_random_uuid();
  expected_watermark jsonb;
begin
  insert into auth.users (id) values (official), (timer);
  insert into public.organizations (name) values ('Fixture club') returning id into club;
  insert into public.events (organization_id, name, event_date, venue, timezone, discipline)
    values (club, 'Fixture crit', '2030-04-07', 'Fixture park', 'America/Los_Angeles', 'criterium')
    returning id into event;
  insert into public.events (organization_id, name, event_date, venue, timezone, discipline)
    values (club, 'Fixture road', '2030-04-08', 'Fixture loop', 'America/Los_Angeles', 'road')
    returning id into road_event;
  insert into public.races (event_id, name, scheduled_start_ms, lap_count)
    values (event, 'Fixture wave', 1901808000000, 24) returning id into wave;
  insert into public.races (event_id, name, scheduled_start_ms, distance_meters)
    values (road_event, 'Road wave', 1901808000000, 70000) returning id into road_wave;
  insert into public.categories (race_id, name) values (wave, 'A') returning id into category;
  insert into public.riders (name) values ('Fixture rider') returning id into rider;
  insert into public.entries (event_id, race_id, category_id, rider_id, bib)
    values (event, wave, category, rider, 101) returning id into target_entry;
  insert into public.event_staff_assignments (event_id, user_id, role)
    values (event, official, 'official'), (road_event, official, 'official'), (event, timer, 'timer');
  if has_function_privilege('anon', 'public.confirm_wave_lap_exceptions(uuid,uuid,text,jsonb)', 'execute')
    or has_function_privilege('service_role', 'public.confirm_wave_lap_exceptions(uuid,uuid,text,jsonb)', 'execute') then
    raise exception 'Only an authenticated account may call lap confirmation';
  end if;

  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', timer)::text, true);
  begin
    perform public.confirm_wave_lap_exceptions(wave, first_write, 'Fixture observer', '{}');
    raise exception 'A timer confirmed lap exceptions';
  exception when insufficient_privilege then null;
  end;
  perform set_config('request.jwt.claims', json_build_object('sub', official)::text, true);
  begin
    perform public.confirm_wave_lap_exceptions(road_wave, first_write, 'Fixture observer', '{}');
    raise exception 'A road wave accepted a criterium confirmation';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.confirm_wave_lap_exceptions(wave, first_write, '  ', '{}');
    raise exception 'The confirmation accepted a blank observer';
  exception when invalid_parameter_value then null;
  end;
  if public.confirm_wave_lap_exceptions(wave, first_write, ' Fixture observer ', '{}') is distinct from first_write then
    raise exception 'Expected confirmation of an empty list of lap rulings';
  end if;

  reset role;
  insert into public.entry_rulings (entry_id, version, client_id, kind, laps_down, source, made_by, made_at_ms)
    values (target_entry, 1, gen_random_uuid(), 'laps_down', 2, 'judge', official, 1901808000100);
  expected_watermark := jsonb_build_object(target_entry, 1);

  set local role authenticated;
  if public.confirm_wave_lap_exceptions(wave, first_write, 'Fixture observer', '{}') is distinct from first_write then
    raise exception 'An identical retry should acknowledge the older confirmation';
  end if;
  begin
    perform public.confirm_wave_lap_exceptions(wave, second_write, 'Fixture observer', '{}');
    raise exception 'An old set of rulings was confirmed';
  exception when sqlstate 'P0014' then null;
  end;
  if public.confirm_wave_lap_exceptions(wave, second_write, 'Fixture observer', expected_watermark)
      is distinct from second_write then
    raise exception 'The official could not confirm the updated rulings';
  end if;

  reset role;
  if (select count(*) from public.race_confirmations where race_id = wave) <> 2
    or not exists (select from public.race_confirmations where id = second_write
      and confirmed_by = official and observer_name = 'Fixture observer' and ruling_watermark = expected_watermark)
    or (select lap_confirmation from timing_private.wave_wrap_up_evidence(wave)) is distinct from 'current' then
    raise exception 'Confirmation history, attribution or review state was wrong';
  end if;
end
$$;

rollback;
