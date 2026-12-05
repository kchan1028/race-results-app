begin;

do $$
declare
  club uuid;
  assigned_event uuid;
  other_event uuid;
  wave uuid;
  other_wave uuid;
  starter uuid := gen_random_uuid();
  timer uuid := gen_random_uuid();
  official uuid := gen_random_uuid();
begin
  insert into auth.users (id) values (starter), (timer), (official);
  insert into public.organizations (name) values ('Fixture club') returning id into club;
  insert into public.events (organization_id, name, event_date, venue, timezone, discipline)
  values (club, 'Assigned event', '2030-04-07', 'Fixture park', 'America/Los_Angeles', 'road')
  returning id into assigned_event;
  insert into public.events (organization_id, name, event_date, venue, timezone, discipline)
  values (club, 'Other event', '2030-04-08', 'Fixture loop', 'America/Los_Angeles', 'road')
  returning id into other_event;
  insert into public.races (event_id, name, scheduled_start_ms, distance_meters)
  values (assigned_event, 'Assigned wave', 1901808000000, 70000) returning id into wave;
  insert into public.races (event_id, name, scheduled_start_ms, distance_meters)
  values (other_event, 'Other wave', 1901808000000, 70000) returning id into other_wave;
  insert into public.event_staff_assignments (event_id, user_id, role)
  values (assigned_event, starter, 'starter'), (assigned_event, timer, 'timer'), (assigned_event, official, 'official');
  if has_function_privilege('anon', 'public.list_my_starter_waves()', 'execute')
    or has_function_privilege('service_role', 'public.list_my_starter_waves()', 'execute') then
    raise exception 'Only signed-in accounts can list starter waves';
  end if;

  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', timer)::text, true);
  if exists (select from public.list_my_starter_waves()) then
    raise exception 'A finish timer received starter assignments';
  end if;
  perform set_config('request.jwt.claims', json_build_object('sub', starter)::text, true);
  if (select array_agg(race_id) from public.list_my_starter_waves() where not started)
      is distinct from array[wave]
    or (select count(*) from public.list_my_starter_waves()) <> 1 then
    raise exception 'Starter received the wrong wave list';
  end if;
  begin
    perform public.record_race_start(other_wave, 0, 1901808000000, 'starter_phone');
    raise exception 'Starter recorded a start outside their event';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.record_race_start(wave, 0, 1901808000000, 'radio');
    raise exception 'Starter recorded a radio correction';
  exception when insufficient_privilege then null;
  end;
  if public.record_race_start(wave, 0, 1901808000000, 'starter_phone') is distinct from 1 then
    raise exception 'Starter phone did not create the first version';
  end if;
  if (select started from public.list_my_starter_waves() where race_id = wave) is distinct from true then
    raise exception 'Starter did not see that the wave has started';
  end if;
  begin
    perform public.record_race_start(wave, 1, 1901808000200, 'starter_phone');
    raise exception 'Starter changed a saved time';
  exception when insufficient_privilege then null;
  end;
  perform set_config('request.jwt.claims', json_build_object('sub', official)::text, true);
  if public.record_race_start(wave, 1, 1901808000200, 'radio') is distinct from 2 then
    raise exception 'Assigned official could not correct a starter time';
  end if;
  perform set_config('request.jwt.claims', json_build_object('sub', starter)::text, true);
  if public.record_race_start(wave, 0, 1901808000000, 'starter_phone') is distinct from 1 then
    raise exception 'Starter retry did not acknowledge the original time';
  end if;
  reset role;
  if (select array_agg(entered_by order by version) from public.race_starts where race_id = wave)
      is distinct from array[starter, official] then
    raise exception 'Start history attributed a save to the wrong account';
  end if;
end
$$;

rollback;
