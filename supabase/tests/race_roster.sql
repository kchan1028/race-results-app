begin;

do $$
declare
  club uuid;
  road_event uuid;
  crit_event uuid;
  road_race uuid;
  crit_race uuid;
  later_race uuid;
  road_category uuid;
  crit_category uuid;
  later_category uuid;
  rider uuid;
  other_rider uuid;
begin
  insert into public.organizations (name) values ('Fixture Club') returning id into club;
  insert into public.events (organization_id, name, event_date, venue, timezone, discipline)
  values (club, 'Fixture Hills', '2030-04-06', 'Fixture Park', 'America/Los_Angeles', 'road')
  returning id into road_event;
  insert into public.events (organization_id, name, event_date, venue, timezone, discipline)
  values (club, 'Fixture Streets', '2030-04-07', 'Fixture Park', 'America/Los_Angeles', 'criterium')
  returning id into crit_event;

  insert into public.races (event_id, name, scheduled_start_ms, lap_count)
  values (road_event, 'Road wave', 1901721600000, 3) returning id into road_race;
  insert into public.races (event_id, name, scheduled_start_ms, lap_count)
  values (crit_event, 'Crit wave', 1901808000000, 24) returning id into crit_race;

  insert into public.races (event_id, name, scheduled_start_ms, lap_count)
  values (road_event, 'Later road wave', 1901725200000, 3) returning id into later_race;

  insert into public.categories (race_id, name) values (later_race, 'A') returning id into later_category;
  insert into public.categories (race_id, name) values (road_race, 'A') returning id into road_category;
  insert into public.categories (race_id, name) values (road_race, 'B');
  insert into public.categories (race_id, name) values (crit_race, 'A') returning id into crit_category;

  insert into public.riders (name) values ('Fixture Rider 1') returning id into rider;
  insert into public.riders (name) values ('Fixture Rider 2') returning id into other_rider;

  insert into public.entries (event_id, race_id, category_id, rider_id, bib)
  values (road_event, road_race, road_category, rider, 101),
         (crit_event, crit_race, crit_category, rider, 101);

  begin
    insert into public.entries (event_id, race_id, category_id, rider_id, bib)
    values (road_event, later_race, later_category, other_rider, 101);
    raise exception 'Allowed duplicate bib within a race day';
  exception when unique_violation then null;
  end;

  begin
    insert into public.entries (event_id, race_id, category_id, rider_id, bib)
    values (road_event, crit_race, crit_category, other_rider, 102);
    raise exception 'Allowed a wave from another event';
  exception when foreign_key_violation then null;
  end;

  begin
    insert into public.entries (event_id, race_id, category_id, rider_id, bib)
    values (road_event, road_race, crit_category, other_rider, 102);
    raise exception 'Allowed a category from another wave';
  exception when foreign_key_violation then null;
  end;
end
$$;

do $$
declare
  roster_table regclass;
  api_role text;
begin
  foreach roster_table in array array[
    'public.organizations'::regclass, 'public.events'::regclass, 'public.races'::regclass,
    'public.categories'::regclass, 'public.riders'::regclass, 'public.entries'::regclass
  ] loop
    if not (select relrowsecurity from pg_class where oid = roster_table) then
      raise exception 'Missing row-level security for %', roster_table;
    end if;

    foreach api_role in array array['anon', 'authenticated', 'service_role'] loop
      if has_table_privilege(api_role, roster_table, 'select,insert,update,delete,truncate,references,trigger') then
        raise exception 'Unexpected access for % on %', api_role, roster_table;
      end if;
    end loop;
  end loop;
end
$$;

rollback;
