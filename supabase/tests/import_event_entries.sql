begin;

-- All riders, licences and accounts below are fictional.
do $$
declare
  club uuid;
  road_day uuid;
  other_day uuid;
  wave_a uuid;
  wave_b uuid;
  organizer uuid := gen_random_uuid();
  timer uuid := gen_random_uuid();
  other_organizer uuid := gen_random_uuid();
begin
  insert into auth.users (id) values (organizer), (timer), (other_organizer);
  insert into public.organizations (name) values ('Fixture Club') returning id into club;
  insert into public.events (organization_id, name, event_date, venue, timezone, discipline)
  values (club, 'Fixture Road Race', '2030-04-06', 'Fixture Park', 'America/Los_Angeles', 'road')
  returning id into road_day;
  insert into public.events (organization_id, name, event_date, venue, timezone, discipline)
  values (club, 'Fixture Criterium', '2030-04-07', 'Fixture Streets', 'America/Los_Angeles', 'criterium')
  returning id into other_day;
  insert into public.races (event_id, name, scheduled_start_ms, lap_count)
  values (road_day, 'Wave A', 1901808000000, 3) returning id into wave_a;
  insert into public.races (event_id, name, scheduled_start_ms, lap_count)
  values (road_day, 'Wave B', 1901809000000, 3) returning id into wave_b;
  insert into public.categories (race_id, name) values
    (wave_a, 'Women 1/2/3'), (wave_b, 'Men 4/5'), (wave_a, 'Juniors'), (wave_b, 'Juniors');
  insert into public.event_staff_assignments (event_id, user_id, role) values
    (road_day, organizer, 'organizer'), (road_day, timer, 'timer'), (other_day, other_organizer, 'organizer');

  perform set_config('fixture.road_day', road_day::text, true);
  perform set_config('fixture.other_day', other_day::text, true);
  perform set_config('fixture.club', club::text, true);
  perform set_config('fixture.wave_a', wave_a::text, true);
  perform set_config('fixture.organizer', organizer::text, true);
  perform set_config('fixture.timer', timer::text, true);
  perform set_config('fixture.other_organizer', other_organizer::text, true);
end
$$;

do $$
begin
  if has_function_privilege('anon', 'public.list_my_import_events()', 'EXECUTE')
    or has_function_privilege('service_role', 'public.list_my_import_events()', 'EXECUTE') then
    raise exception 'Only authenticated sessions may call the import event list';
  end if;
end
$$;

set local role authenticated;

do $$
begin
  perform set_config('request.jwt.claims', '{}', true);
  if exists (select from public.list_my_import_events()) then
    raise exception 'A session without an account found import events';
  end if;

  perform set_config('request.jwt.claims', json_build_object('sub', current_setting('fixture.timer'))::text, true);
  if exists (select from public.list_my_import_events()) then
    raise exception 'A timer found import events';
  end if;

  perform set_config('request.jwt.claims', json_build_object('sub', current_setting('fixture.organizer'))::text, true);
  if (select jsonb_agg(to_jsonb(event)) from public.list_my_import_events() as event)
    is distinct from jsonb_build_array(jsonb_build_object(
      'event_id', current_setting('fixture.road_day'), 'event_name', 'Fixture Road Race', 'event_date', '2030-04-06'
    )) then
    raise exception 'The organizer must see only the assigned event and its display fields';
  end if;

  perform set_config('request.jwt.claims', json_build_object('sub', current_setting('fixture.other_organizer'))::text, true);
  if (select array_agg(event_id::text) from public.list_my_import_events())
    is distinct from array[current_setting('fixture.other_day')] then
    raise exception 'The other organizer must see their own event only';
  end if;
end
$$;

do $$
declare
  road_day uuid := current_setting('fixture.road_day')::uuid;
  file jsonb := '[
    {"row": 2, "bib": 101, "name": "Ana Rider", "team": "Fixture Team", "category": "Women 1/2/3", "licence": " F100001 ", "birthYear": 1990},
    {"row": 3, "bib": 102, "name": "Ben Rider", "team": null, "category": "men 4/5", "licence": null, "birthYear": null}
  ]';
  result jsonb;
begin
  -- Only an organizer of this event may import.
  perform set_config('request.jwt.claims', json_build_object('sub', current_setting('fixture.timer'))::text, true);
  begin
    perform public.import_event_entries(road_day, file);
    raise exception 'A timer imported riders';
  exception when insufficient_privilege then null;
  end;
  perform set_config('request.jwt.claims', json_build_object('sub', current_setting('fixture.other_organizer'))::text, true);
  begin
    perform public.import_event_entries(road_day, file);
    raise exception 'Another event''s organizer imported riders';
  exception when insufficient_privilege then null;
  end;

  perform set_config('request.jwt.claims', json_build_object('sub', current_setting('fixture.organizer'))::text, true);
  result := public.import_event_entries(road_day, file);
  if result is distinct from '{"added": 2, "updated": 0, "unchanged": 0}' then
    raise exception 'First import should add both riders, got %', result;
  end if;

  -- Re-running the same file changes nothing.
  result := public.import_event_entries(road_day, file);
  if result is distinct from '{"added": 0, "updated": 0, "unchanged": 2}' then
    raise exception 'A re-run should change nothing, got %', result;
  end if;

  -- The blank-licence row keeps its rider by bib; a changed team updates the entry.
  result := public.import_event_entries(road_day, '[
    {"row": 2, "bib": 102, "name": "Ben Rider", "team": "New Team", "category": "Men 4/5", "licence": null, "birthYear": 1985}
  ]');
  if result is distinct from '{"added": 0, "updated": 1, "unchanged": 0}' then
    raise exception 'Updating a blank-licence row should update one entry, got %', result;
  end if;

  -- Problems in any row stop the whole import.
  begin
    perform public.import_event_entries(road_day, '[
      {"row": 2, "bib": 103, "name": "Cy Rider", "category": "Women 1/2/3"},
      {"row": 3, "bib": 104, "name": "Dee Rider", "category": "Juniors"}
    ]');
    raise exception 'Imported a category that is in two waves';
  exception when invalid_parameter_value then
    if sqlerrm not like 'Row 3:%more than one wave' then raise; end if;
  end;
  begin
    perform public.import_event_entries(road_day, '[{"row": 2, "bib": 105, "name": "Eve Rider", "category": "Elite"}]');
    raise exception 'Imported an unknown category';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.import_event_entries(road_day, '[
      {"row": 2, "bib": 106, "name": "Fay Rider", "category": "Women 1/2/3"},
      {"row": 3, "bib": "0106", "name": "Gus Rider", "category": "Men 4/5"}
    ]');
    raise exception 'Imported the same bib twice from one file';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.import_event_entries(road_day, '[
      {"row": 2, "bib": 107, "name": "Hal Rider", "category": "Men 4/5", "licence": "F200002"},
      {"row": 3, "bib": 108, "name": "Ivy Rider", "category": "Men 4/5", "licence": "\tf200002\n"}
    ]');
    raise exception 'Imported the same licence twice from one file';
  exception when invalid_parameter_value then null;
  end;

  -- A licence of only tabs and line breaks counts as missing.
  if public.import_event_entries(road_day, '[{"row": 2, "bib": 140, "name": "Tab Rider", "category": "Men 4/5", "licence": "\t\n"}]')
    is distinct from '{"added": 1, "updated": 0, "unchanged": 0}' then
    raise exception 'A whitespace-only licence should import as no licence';
  end if;
  begin
    perform public.import_event_entries(road_day, '[
      {"row": 2, "bib": 130, "name": "Lu Rider", "category": "Men 4/5"},
      {"row": 3, "bib": "13x", "name": "Mo Rider", "category": "Men 4/5"}
    ]');
    raise exception 'Imported a bib that is not a number';
  exception when invalid_parameter_value then
    if sqlerrm is distinct from 'Row 3: the bib must be a whole number from 1 to 2147483647' then raise; end if;
  end;
  begin
    perform public.import_event_entries(road_day, '[{"row": 5, "bib": 0, "name": "Zed Rider", "category": "Men 4/5"}]');
    raise exception 'Imported bib 0';
  exception when invalid_parameter_value then
    if sqlerrm not like 'Row 5:%' then raise; end if;
  end;
  begin
    perform public.import_event_entries(road_day, '[{"row": 4, "bib": 131, "name": "Ned Rider", "category": "Men 4/5", "birthYear": "1850"}]');
    raise exception 'Imported an implausible birth year';
  exception when invalid_parameter_value then
    if sqlerrm is distinct from 'Row 4: the birth year is not a four-digit year' then raise; end if;
  end;
  begin
    perform public.import_event_entries(road_day, '[{"row": 2, "name": "Jo Rider", "category": "Men 4/5"}]');
    raise exception 'Imported a row with no bib';
  exception when invalid_parameter_value then null;
  end;
end
$$;

reset role;

do $$
declare
  road_day uuid := current_setting('fixture.road_day')::uuid;
  wave_a uuid := current_setting('fixture.wave_a')::uuid;
begin
  if (select count(*) from public.entries where event_id = road_day) is distinct from 3
    or exists (select from public.entries where event_id = road_day and bib in (103, 104, 105, 106, 107, 108))
    or (select count(*) from public.riders) is distinct from 3 then
    raise exception 'A failed import must write nothing';
  end if;
  if (select licence_number from public.riders where name = 'Ana Rider') is distinct from 'F100001'
    or (select birth_year from public.riders where name = 'Ben Rider') is distinct from 1985 then
    raise exception 'Licences must be stored trimmed and blank-licence riders refreshed';
  end if;

  -- Bib 101 now has a crossing, so it cannot move to another rider.
  insert into public.crossings (crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms,
    clock_offset_ms, source, state, device_id, operator_id)
  values (gen_random_uuid(), 1, gen_random_uuid(), wave_a, 101, 1901809800000, 1901809800000, 0, 'manual',
    'accepted', gen_random_uuid(), gen_random_uuid());
end
$$;

set local role authenticated;

do $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', current_setting('fixture.organizer'))::text, true);
  begin
    perform public.import_event_entries(current_setting('fixture.road_day')::uuid, '[
      {"row": 2, "bib": 101, "name": "Kim Rider", "category": "Women 1/2/3", "licence": "F300003"}
    ]');
    raise exception 'Moved a bib with crossings to another rider';
  exception when object_not_in_prerequisite_state then null;
  end;
end
$$;

-- Bib 102 has an unassigned crossing in wave A, so it cannot move there from wave B.
reset role;
insert into public.crossings (crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms,
  clock_offset_ms, source, state, device_id, operator_id)
values (gen_random_uuid(), 1, gen_random_uuid(), current_setting('fixture.wave_a')::uuid, 102, 1901809900000,
  1901809900000, 0, 'manual', 'accepted', gen_random_uuid(), gen_random_uuid());
set local role authenticated;
do $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', current_setting('fixture.organizer'))::text, true);
  begin
    perform public.import_event_entries(current_setting('fixture.road_day')::uuid, '[
      {"row": 2, "bib": 102, "name": "Ben Rider", "team": "New Team", "category": "Women 1/2/3"}
    ]');
    raise exception 'Moved a bib into a wave that already has crossings for it';
  exception when object_not_in_prerequisite_state then null;
  end;
end
$$;

-- A rider entered in another event keeps their details when this event imports them.
reset role;
do $$
declare
  other_wave uuid;
  other_category uuid;
  shared uuid;
begin
  insert into public.races (event_id, name, scheduled_start_ms, lap_count)
  select id, 'Other wave', 1901900000000, 20 from public.events where name = 'Fixture Criterium'
  returning id into other_wave;
  insert into public.categories (race_id, name) values (other_wave, 'Open') returning id into other_category;
  insert into public.riders (organization_id, name, licence_number, birth_year)
  values (current_setting('fixture.club')::uuid, 'Shared Rider', 'S500005', 1980) returning id into shared;
  -- Another club's rider with a licence this club also imports.
  insert into public.organizations (name) values ('Other Club');
  insert into public.riders (organization_id, name, licence_number, birth_year)
  select id, 'Other Club Rider', 'X700007', 1970 from public.organizations where name = 'Other Club';
  insert into public.entries (event_id, race_id, category_id, rider_id, bib)
  select event_id, other_wave, other_category, shared, 9 from public.races where id = other_wave;
end
$$;
set local role authenticated;
do $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', current_setting('fixture.organizer'))::text, true);
  perform public.import_event_entries(current_setting('fixture.road_day')::uuid, '[
    {"row": 2, "bib": 120, "name": "Renamed Rider", "category": "Men 4/5", "licence": "s500005", "birthYear": 1999},
    {"row": 3, "bib": 121, "name": "Our Rider", "category": "Men 4/5", "licence": "x700007", "birthYear": 1995}
  ]');
  -- Counts cover entries only, so a differing name reveals nothing about the shared rider.
  if public.import_event_entries(current_setting('fixture.road_day')::uuid, '[
    {"row": 2, "bib": 120, "name": "Renamed Again", "category": "Men 4/5", "licence": "s500005", "birthYear": 1981}
  ]') is distinct from '{"added": 0, "updated": 0, "unchanged": 1}' then
    raise exception 'Counts must not depend on other events'' entries';
  end if;
end
$$;
reset role;
do $$
begin
  if (select (name, birth_year)::text from public.riders where licence_number = 'S500005') is distinct from '("Shared Rider",1980)'
    or not exists (select from public.entries e join public.riders r on r.id = e.rider_id
                   where e.bib = 120 and r.licence_number = 'S500005') then
    raise exception 'Another event''s rider must be entered without changing their details';
  end if;
  -- Licences match only within the club: the other club's rider is untouched and unlinked.
  if (select (name, birth_year)::text from public.riders where licence_number = 'X700007') is distinct from '("Other Club Rider",1970)'
    or (select r.name from public.entries e join public.riders r on r.id = e.rider_id where e.bib = 121) is distinct from 'Our Rider'
    or (select r.organization_id from public.entries e join public.riders r on r.id = e.rider_id where e.bib = 121)
       is distinct from current_setting('fixture.club')::uuid then
    raise exception 'One club''s import must never link to or change another club''s riders';
  end if;
end
$$;

reset role;

do $$
begin
  if (select r.name from public.entries e join public.riders r on r.id = e.rider_id
      where e.event_id = current_setting('fixture.road_day')::uuid and e.bib = 101) is distinct from 'Ana Rider' then
    raise exception 'Bib 101 must stay with its original rider';
  end if;
  if exists (
    select from (values ('anon'), ('service_role')) as roles(role_name)
    where has_function_privilege(role_name, 'public.import_event_entries(uuid, jsonb)', 'execute')
  ) then
    raise exception 'Only signed-in users may call the import';
  end if;
end
$$;

-- A rider without an organization (from before rider scoping) keeps their entry on re-import.
reset role;
do $$
declare
  legacy uuid;
begin
  insert into public.riders (name, licence_number) values ('Legacy Rider', 'Y800008') returning id into legacy;
  insert into public.entries (event_id, race_id, category_id, rider_id, bib)
  select current_setting('fixture.road_day')::uuid, category.race_id, category.id, legacy, 150
  from public.categories as category where category.name = 'Men 4/5';
end
$$;
set local role authenticated;
do $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', current_setting('fixture.organizer'))::text, true);
  if public.import_event_entries(current_setting('fixture.road_day')::uuid, '[
    {"row": 2, "bib": 150, "name": "Legacy Rider", "category": "Men 4/5", "licence": "y800008"}
  ]') is distinct from '{"added": 0, "updated": 0, "unchanged": 1}' then
    raise exception 'Re-importing a rider without an organization must keep the entry unchanged';
  end if;
end
$$;
reset role;
do $$
begin
  if (select count(*) from public.riders where lower(licence_number) = 'y800008') is distinct from 1 then
    raise exception 'Re-importing a kept rider must not create a duplicate rider';
  end if;
end
$$;

-- An unlicensed rider on a timed bib can't be renamed by import.
reset role;
insert into public.crossings (crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms,
  clock_offset_ms, source, state, device_id, operator_id)
select gen_random_uuid(), 1, gen_random_uuid(), race_id, 102, 1901809950000, 1901809950000, 0, 'manual',
  'accepted', gen_random_uuid(), gen_random_uuid()
from public.entries where event_id = current_setting('fixture.road_day')::uuid and bib = 102;
set local role authenticated;
do $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', current_setting('fixture.organizer'))::text, true);
  begin
    perform public.import_event_entries(current_setting('fixture.road_day')::uuid, '[
      {"row": 2, "bib": 102, "name": "Someone Else", "team": "New Team", "category": "Men 4/5"}
    ]');
    raise exception 'Renamed an unlicensed rider on a timed bib';
  exception when object_not_in_prerequisite_state then null;
  end;
end
$$;
reset role;

-- Crossing writes take the shared (wave, bib) lock that bib moves take exclusively.
do $$
begin
  if not exists (select from pg_trigger where tgname = 'crossings_lock_bib' and tgrelid = 'public.crossings'::regclass) then
    raise exception 'Crossing inserts must take the bib lock';
  end if;
end
$$;

rollback;
