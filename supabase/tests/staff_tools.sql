begin;

do $$
declare
  club uuid;
  event uuid;
  starter uuid := gen_random_uuid();
  timer uuid := gen_random_uuid();
  promoter uuid := gen_random_uuid();
begin
  insert into auth.users (id) values (starter), (timer), (promoter);
  insert into public.organizations (name) values ('Staff tools fixture') returning id into club;
  insert into public.events (organization_id, name, event_date, venue, timezone, discipline)
  values (club, 'Fixture event', '2030-04-06', 'Fixture Park', 'UTC', 'road') returning id into event;

  insert into public.event_staff_assignments (event_id, user_id, role) values
    (event, starter, 'starter'), (event, timer, 'timer'), (event, promoter, 'organizer');
  insert into public.organization_organizers values (club, promoter);

  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', starter)::text, true);
  if public.list_my_staff_tools() is distinct from array['start'] then
    raise exception 'A starter must receive only the start tool';
  end if;
  perform set_config('request.jwt.claims', json_build_object('sub', timer)::text, true);
  if public.list_my_staff_tools() is distinct from array['time'] then
    raise exception 'A timer without a device must still be able to show their phone ID';
  end if;
  perform set_config('request.jwt.claims', json_build_object('sub', promoter)::text, true);
  if public.list_my_staff_tools() is distinct from array['events', 'import'] then
    raise exception 'A promoter must receive the setup and rider import tools';
  end if;
  perform set_config('request.jwt.claims', '{}', true);
  if public.list_my_staff_tools() is distinct from array[]::text[] then
    raise exception 'A missing account must receive no tools';
  end if;
end;
$$;

rollback;
