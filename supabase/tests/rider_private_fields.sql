begin;

do $$
declare
  club uuid;
  road_day uuid;
  organizer uuid := gen_random_uuid();
begin
  insert into public.riders (name, licence_number, birth_year) values ('Fixture Rider A', 'F100001', 1990);

  begin
    insert into public.riders (name, licence_number) values ('Fixture Rider B', 'f100001');
    raise exception 'Allowed the same licence twice with different case';
  exception when unique_violation then null;
  end;

  begin
    insert into public.riders (name, licence_number) values ('Fixture Rider B', E'\tF100001\n');
    raise exception 'Allowed a licence padded with tabs or line breaks';
  exception when check_violation then null;
  end;

  -- Riders without a licence never collide.
  insert into public.riders (name) values ('Fixture Rider C'), ('Fixture Rider D');

  begin
    insert into public.riders (name, licence_number) values ('Fixture Rider E', E' \t ');
    raise exception 'Allowed a blank licence number';
  exception when check_violation then null;
  end;

  begin
    insert into public.riders (name, birth_year) values ('Fixture Rider F', 1850);
    raise exception 'Allowed an implausible birth year';
  exception when check_violation then null;
  end;

  insert into auth.users (id) values (organizer);
  insert into public.organizations (name) values ('Fixture Club') returning id into club;
  insert into public.events (organization_id, name, event_date, venue, timezone, discipline)
  values (club, 'Fixture Road Race', '2030-04-06', 'Fixture Park', 'America/Los_Angeles', 'road')
  returning id into road_day;
  insert into public.event_staff_assignments (event_id, user_id, role) values (road_day, organizer, 'organizer');

  begin
    insert into public.event_staff_assignments (event_id, user_id, role) values (road_day, organizer, 'owner');
    raise exception 'Allowed an unknown staff role';
  exception when check_violation then null;
  end;

  if exists (
    select from (values ('anon'), ('authenticated'), ('service_role')) as roles(role_name)
    where has_any_column_privilege(role_name, 'public.riders', 'select,insert,update,references')
  ) then
    raise exception 'API roles must not read or write rider licence numbers or birth years';
  end if;
end
$$;

rollback;
