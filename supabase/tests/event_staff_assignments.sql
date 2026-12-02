begin;

do $$
declare
  club uuid;
  road_day uuid;
  criterium_day uuid;
  wave uuid;
  phone uuid := gen_random_uuid();
  replacement_phone uuid := gen_random_uuid();
  crossing uuid := gen_random_uuid();
  staff_user uuid := gen_random_uuid();
  other_user uuid := gen_random_uuid();
  start_ms bigint := 1901808000000;
begin
  insert into auth.users (id) values (staff_user), (other_user);
  insert into public.organizations (name) values ('Fixture Club') returning id into club;
  insert into public.events (organization_id, name, event_date, venue, timezone, discipline)
  values (club, 'Fixture Road Race', '2030-04-06', 'Fixture Park', 'America/Los_Angeles', 'road')
  returning id into road_day;
  insert into public.events (organization_id, name, event_date, venue, timezone, discipline)
  values (club, 'Fixture Criterium', '2030-04-07', 'Fixture Streets', 'America/Los_Angeles', 'criterium')
  returning id into criterium_day;

  insert into public.event_staff_assignments (event_id, user_id, role) values
    (road_day, staff_user, 'timer'), (road_day, staff_user, 'official'),
    (criterium_day, staff_user, 'timer'), (road_day, other_user, 'official'),
    (criterium_day, other_user, 'timer');

  begin
    insert into public.event_staff_assignments values (road_day, staff_user, 'timer');
    raise exception 'Allowed a duplicate role assignment';
  exception when unique_violation then null;
  end;

  begin
    insert into public.event_staff_assignments values (road_day, staff_user, 'owner');
    raise exception 'An event assignment must be for a timer or official';
  exception when check_violation then null;
  end;

  begin
    insert into public.event_staff_assignments values (road_day, gen_random_uuid(), 'timer');
    raise exception 'Assigned a timer role to a missing account';
  exception when foreign_key_violation then null;
  end;

  begin
    insert into public.event_staff_assignments values (gen_random_uuid(), staff_user, 'timer');
    raise exception 'Assigned a role for a missing event';
  exception when foreign_key_violation then null;
  end;

  insert into public.races (event_id, name, scheduled_start_ms, lap_count)
  values (road_day, 'Fixture wave', start_ms, 3) returning id into wave;
  insert into public.race_devices (race_id, device_id, role, active_from_ms, active_to_ms) values
    (wave, phone, 'primary', start_ms, start_ms + 5000),
    (wave, replacement_phone, 'replacement', start_ms + 5000, null);

  insert into public.race_device_timers (race_id, device_id, event_id, timer_id)
  values (wave, phone, road_day, staff_user);

  perform set_config('request.jwt.claims', '{}', true);
  if timing_private.is_bound_timing_operator(wave, phone, staff_user) then
    raise exception 'An unsigned session must not match a device binding';
  end if;

  perform set_config('request.jwt.claims', json_build_object('sub', other_user)::text, true);
  if timing_private.is_bound_timing_operator(wave, phone, staff_user) then
    raise exception 'A different account must not match the bound operator';
  end if;

  perform set_config('request.jwt.claims', json_build_object('sub', staff_user)::text, true);
  if not timing_private.is_bound_timing_operator(wave, phone, staff_user)
    or timing_private.is_bound_timing_operator(wave, phone, other_user)
    or timing_private.is_bound_timing_operator(wave, replacement_phone, staff_user)
    or timing_private.is_bound_timing_operator(gen_random_uuid(), phone, staff_user) then
    raise exception 'The account, operator, device and wave must match the same binding';
  end if;

  begin
    insert into public.race_device_timers (race_id, device_id, event_id, timer_id)
    values (wave, phone, road_day, staff_user);
    raise exception 'Allowed two timer bindings for one registered device';
  exception when unique_violation then null;
  end;

  begin
    insert into public.race_device_timers (race_id, device_id, event_id, timer_id)
    values (wave, replacement_phone, road_day, other_user);
    raise exception 'An official or a timer assigned only to a different event must not bind a device';
  exception when foreign_key_violation then null;
  end;

  begin
    insert into public.race_device_timers (race_id, device_id, event_id, timer_id)
    values (wave, replacement_phone, criterium_day, staff_user);
    raise exception 'The event on the binding must match the wave';
  exception when foreign_key_violation then null;
  end;

  begin
    insert into public.race_device_timers (race_id, device_id, event_id, timer_id)
    values (wave, gen_random_uuid(), road_day, staff_user);
    raise exception 'Allowed a timer binding for an unregistered device';
  exception when foreign_key_violation then null;
  end;

  insert into public.crossings (
    crossing_id, version, client_id, race_id, captured_at_ms, crossed_at_ms,
    clock_offset_ms, source, state, device_id, operator_id
  ) values (crossing, 1, gen_random_uuid(), wave, start_ms + 1000, start_ms + 1000,
            0, 'manual', 'accepted', phone, staff_user);

  delete from public.event_staff_assignments
  where event_id = road_day and user_id = staff_user and role = 'timer';
  if exists (select from public.race_device_timers where race_id = wave and device_id = phone)
    or timing_private.is_bound_timing_operator(wave, phone, staff_user)
    or not exists (select from public.crossings where crossing_id = crossing and operator_id = staff_user) then
    raise exception 'Revoking the assignment must remove the binding and preserve crossing history';
  end if;

  insert into public.event_staff_assignments (event_id, user_id, role) values (road_day, staff_user, 'timer');
  insert into public.race_device_timers (race_id, device_id, event_id, timer_id)
  values (wave, replacement_phone, road_day, staff_user);
  delete from public.race_devices where race_id = wave and device_id = replacement_phone;
  if exists (select from public.race_device_timers where race_id = wave and device_id = replacement_phone) then
    raise exception 'Removing a device registration must remove its timer binding';
  end if;

  insert into public.race_device_timers (race_id, device_id, event_id, timer_id)
  values (wave, phone, road_day, staff_user);

  delete from auth.users where id = staff_user;
  if exists (select from public.event_staff_assignments where user_id = staff_user)
    or exists (select from public.race_device_timers where timer_id = staff_user)
    or not exists (
      select from public.event_staff_assignments
      where event_id = road_day and user_id = other_user and role = 'official'
    ) then
    raise exception 'Deleting an account must remove only that account''s assignments';
  end if;

  if not (select relrowsecurity from pg_class where oid = 'public.event_staff_assignments'::regclass)
    or not (select relrowsecurity from pg_class where oid = 'public.race_device_timers'::regclass)
    or exists (
      select from (values ('anon'), ('authenticated'), ('service_role')) as roles(role_name)
      where has_table_privilege(role_name, 'public.event_staff_assignments',
                                'select,insert,update,delete,truncate,references,trigger')
        or has_table_privilege(role_name, 'public.race_device_timers',
                               'select,insert,update,delete,truncate,references,trigger')
        or has_schema_privilege(role_name, 'timing_private', 'usage,create')
        or has_function_privilege(role_name, 'timing_private.is_bound_timing_operator(uuid, uuid, uuid)', 'execute')
    ) then
    raise exception 'API roles must not access private assignments, device bindings or the operator check';
  end if;
end
$$;

rollback;
