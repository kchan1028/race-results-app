begin;

do $$
declare
  club uuid;
  road_day uuid;
  criterium_day uuid;
  staff_user uuid := gen_random_uuid();
  other_user uuid := gen_random_uuid();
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
    (criterium_day, staff_user, 'timer'), (road_day, other_user, 'official');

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

  delete from auth.users where id = staff_user;
  if exists (select from public.event_staff_assignments where user_id = staff_user)
    or not exists (
      select from public.event_staff_assignments
      where event_id = road_day and user_id = other_user and role = 'official'
    ) then
    raise exception 'Deleting an account must remove only that account''s assignments';
  end if;

  if not (select relrowsecurity from pg_class where oid = 'public.event_staff_assignments'::regclass)
    or exists (
      select from (values ('anon'), ('authenticated'), ('service_role')) as roles(role_name)
      where has_table_privilege(role_name, 'public.event_staff_assignments',
                                'select,insert,update,delete,truncate,references,trigger')
    ) then
    raise exception 'Event staff assignments must have row-level security and no API-role grants';
  end if;
end
$$;

rollback;
