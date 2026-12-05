begin;

do $$
declare
  club uuid;
  event uuid;
  other_event uuid;
  wave uuid;
  other_wave uuid;
  official uuid := gen_random_uuid();
  timer uuid := gen_random_uuid();
begin
  insert into auth.users (id) values (official), (timer);
  insert into public.organizations (name) values ('Fixture Club') returning id into club;
  insert into public.events (organization_id, name, event_date, venue, timezone, discipline)
  values (club, 'Fixture Road Race', '2030-04-07', 'Fixture Park', 'America/Los_Angeles', 'road')
  returning id into event;
  insert into public.events (organization_id, name, event_date, venue, timezone, discipline)
  values (club, 'Other Fixture Race', '2030-04-07', 'Fixture Loop', 'America/Los_Angeles', 'road')
  returning id into other_event;
  insert into public.races (event_id, name, scheduled_start_ms, distance_meters)
  values (event, 'Fixture wave', 1901808000000, 70000) returning id into wave;
  insert into public.races (event_id, name, scheduled_start_ms, distance_meters)
  values (other_event, 'Other fixture wave', 1901808000000, 70000) returning id into other_wave;

  insert into public.event_staff_assignments (event_id, user_id, role)
  values (event, official, 'official'), (event, timer, 'timer');
  if exists (select from (values ('anon'), ('service_role')) as roles(role_name)
    where has_function_privilege(role_name, 'public.record_race_start(uuid,integer,bigint,text)', 'execute')) then
    raise exception 'Only authenticated accounts may call the gun-time function';
  end if;

  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', timer)::text, true);
  begin
    perform public.record_race_start(wave, 0, 1901808001000, 'starter_phone');
    raise exception 'An assigned finish timer saved a gun time';
  exception when insufficient_privilege then null;
  end;

  perform set_config('request.jwt.claims', json_build_object('sub', official)::text, true);
  begin
    perform public.record_race_start(other_wave, 0, 1901808001000, 'starter_phone');
    raise exception 'An official saved a gun time outside their event';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.record_race_start(wave, 0, 1901808000000, 'scheduled');
    raise exception 'The gun time accepted the schedule as evidence';
  exception when invalid_parameter_value then null;
  end;

  if public.record_race_start(wave, 0, 1901808001000, 'starter_phone') is distinct from 1 then
    raise exception 'The first gun time must return version one';
  end if;
  if public.record_race_start(wave, 1, 1901808001200, 'radio') is distinct from 2 then
    raise exception 'The gun time correction must return version two';
  end if;
  begin
    perform public.record_race_start(wave, 1, 1901808001400, 'radio');
    raise exception 'An official changed a stale gun time';
  exception when sqlstate 'P0012' then null;
  end;

  reset role;
  insert into public.result_snapshots (race_id, seq, frozen_by, engine_version, gun_time_version,
    crossings_watermark, rulings_watermark, created_after_official_load, device_evidence)
  values (wave, 1, official, 'fixture', 2, '{}', '{}', false, '[]');

  set local role authenticated;
  if (select gun_time_context -> 'locked' from public.load_official_wave_review(wave))
      is distinct from 'true'::jsonb then
    raise exception 'An official must see when freeze locks the gun time';
  end if;
  if public.record_race_start(wave, 0, 1901808001000, 'starter_phone') is distinct from 1 then
    raise exception 'Retrying a saved gun time must return its original version after freeze';
  end if;
  begin
    perform public.record_race_start(wave, 2, 1901808001500, 'radio');
    raise exception 'An official changed a gun time after freeze';
  exception when object_not_in_prerequisite_state then null;
  end;

  reset role;
  if (select array_agg(gun_ms order by version) from public.race_starts where race_id = wave)
      is distinct from array[1901808001000::bigint, 1901808001200::bigint]
    or exists (select from public.race_starts where entered_by <> official or race_id <> wave) then
    raise exception 'The gun-time history must retain both values and attribute them to the official';
  end if;
end
$$;

rollback;
