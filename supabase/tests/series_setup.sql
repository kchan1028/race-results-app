begin;

do $$
declare
  club uuid;
  other_club uuid;
  hills uuid;
  streets uuid;
  other_event uuid;
  owner uuid := gen_random_uuid();
  other_owner uuid := gen_random_uuid();
  timer uuid := gen_random_uuid();
  series uuid := gen_random_uuid();
  second_series uuid := gen_random_uuid();
  missing_or_foreign uuid;
  setup record;
  bad record;
begin
  insert into auth.users(id) values (owner), (other_owner), (timer);
  insert into public.organizations(name) values ('Series setup club') returning id into club;
  insert into public.organizations(name) values ('Other setup club') returning id into other_club;
  insert into public.organization_organizers values (club, owner), (other_club, other_owner);
  insert into public.events(organization_id, name, event_date, venue, timezone, discipline)
    values (club, 'Setup hills', '2030-04-06', 'Fixture park', 'UTC', 'road') returning id into hills;
  insert into public.events(organization_id, name, event_date, venue, timezone, discipline)
    values (club, 'Setup streets', '2030-04-07', 'Fixture park', 'UTC', 'criterium') returning id into streets;
  insert into public.events(organization_id, name, event_date, venue, timezone, discipline)
    values (other_club, 'Other hills', '2030-04-06', 'Fixture park', 'UTC', 'road') returning id into other_event;
  insert into public.event_staff_assignments values (hills, timer, 'timer');

  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', timer)::text, true);
  if exists (select from public.list_my_series_setup()) then
    raise exception 'A timer can see series setup';
  end if;
  begin
    perform public.save_series_setup(club, series, 'Timer series', array[20], '{}', '[]', 0);
    raise exception 'A timer saved a series';
  exception when insufficient_privilege then null;
  end;

  perform set_config('request.jwt.claims', json_build_object('sub', owner)::text, true);
  perform public.save_series_setup(club, series, ' Spring series ', array[20, 17, 17], array['most wins', 'best last result'],
    jsonb_build_array(jsonb_build_object('id', hills, 'multiplier', 1), jsonb_build_object('id', streets, 'multiplier', 2)), 0);
  -- A retry after a lost reply still names the old version. It succeeds and changes nothing.
  perform public.save_series_setup(club, series, 'Spring series', array[20, 17, 17], array['most wins', 'best last result'],
    jsonb_build_array(jsonb_build_object('id', streets, 'multiplier', 2), jsonb_build_object('id', hills, 'multiplier', 1)), 0);
  -- An edit replaces the setup and leaves nothing behind.
  perform public.save_series_setup(club, series, 'Summer series', array[10, 5], array['best last result'],
    jsonb_build_array(jsonb_build_object('id', streets, 'multiplier', 3)), 1);
  -- The same retry now comes after a newer edit, so it must not undo that edit.
  begin
    perform public.save_series_setup(club, series, 'Spring series', array[20, 17, 17], array['most wins', 'best last result'],
      jsonb_build_array(jsonb_build_object('id', hills, 'multiplier', 1), jsonb_build_object('id', streets, 'multiplier', 2)), 0);
    raise exception 'A stale retry replaced a newer setup';
  exception when sqlstate 'P0016' then null;
  end;
  select * into strict setup from public.list_my_series_setup();
  if setup.series is distinct from jsonb_build_array(jsonb_build_object(
      'id', series, 'name', 'Summer series', 'version', 2,
      'points', '[{"place": 1, "points": 10}, {"place": 2, "points": 5}]'::jsonb,
      'tie_breaks', '["best last result"]'::jsonb,
      'events', jsonb_build_array(jsonb_build_object('id', streets, 'multiplier', 3))))
    or jsonb_array_length(setup.events) is distinct from 2
    or setup.events #>> '{0,name}' is distinct from 'Setup hills' or setup.events #>> '{0,series_id}' is not null
    or setup.events #>> '{1,series_id}' is distinct from series::text then
    raise exception 'The saved series setup is wrong: %', setup;
  end if;

  -- A refused save changes nothing.
  for bad in select * from (values
    ('a blank name', ' ', array[20], array[]::text[], '[]'::jsonb, '22023'),
    ('a name of only tabs and line breaks', E'\t\r\n', array[20], array[]::text[], '[]', '22023'),
    ('no points', 'Bad', array[]::integer[], array[]::text[], '[]', '22023'),
    ('negative points', 'Bad', array[-1], array[]::text[], '[]', '22023'),
    ('a missing points value', 'Bad', array[20, null], array[]::text[], '[]', '22023'),
    ('an unknown rule', 'Bad', array[20], array['most seconds'], '[]', '23514'),
    ('a zero multiplier', 'Bad', array[20], array[]::text[], jsonb_build_array(jsonb_build_object('id', hills, 'multiplier', 0)), '22023'),
    ('a repeated event', 'Bad', array[20], array[]::text[], jsonb_build_array(jsonb_build_object('id', hills, 'multiplier', 1), jsonb_build_object('id', hills, 'multiplier', 1)), '23505'),
    ('another club''s event', 'Bad', array[20], array[]::text[], jsonb_build_array(jsonb_build_object('id', other_event, 'multiplier', 1)), '23503')
  ) as cases(label, series_name, points, rules, events, code) loop
    begin
      perform public.save_series_setup(club, series, bad.series_name, bad.points, bad.rules, bad.events, 2);
      raise exception 'Saved a series with %', bad.label;
    exception when others then
      if sqlstate <> bad.code then raise; end if;
    end;
  end loop;
  begin
    perform public.save_series_setup(club, second_series, 'Second series', array[20], '{}',
      jsonb_build_array(jsonb_build_object('id', streets, 'multiplier', 1)), 0);
    raise exception 'One event joined two series';
  exception when unique_violation then null;
  end;
  if (select list.series from public.list_my_series_setup() as list) is distinct from setup.series then
    raise exception 'A refused save changed the series';
  end if;

  perform set_config('request.jwt.claims', json_build_object('sub', other_owner)::text, true);
  if (select list.series from public.list_my_series_setup() as list) is distinct from '[]'::jsonb then
    raise exception 'Another club can see this series';
  end if;
  begin
    perform public.save_series_setup(club, series, 'Taken', array[20], '{}', '[]', 2);
    raise exception 'Another club''s organizer saved this series';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.save_series_setup(other_club, series, 'Taken', array[20], '{}', '[]', 2);
    raise exception 'A series moved to another club';
  exception when insufficient_privilege then null;
  end;

  -- Another club's event gets the same refusal whether or not it is already in a series.
  perform public.save_series_setup(other_club, second_series, 'Other series', array[20], '{}',
    jsonb_build_array(jsonb_build_object('id', other_event, 'multiplier', 1)), 0);
  perform set_config('request.jwt.claims', json_build_object('sub', owner)::text, true);
  begin
    perform public.save_series_setup(club, series, 'Taken', array[20], '{}',
      jsonb_build_array(jsonb_build_object('id', other_event, 'multiplier', 1)), 2);
    raise exception 'A series took another club''s event';
  exception when foreign_key_violation then
    if sqlerrm is distinct from 'Choose events from this club.' then raise; end if;
  end;
  -- A missing series and another club's series are refused alike.
  foreach missing_or_foreign in array array[gen_random_uuid(), second_series] loop
    begin
      perform public.save_series_setup(club, missing_or_foreign, 'Taken', array[20], '{}', '[]', 1);
      raise exception 'An edit created or took a series';
    exception when insufficient_privilege then null;
    end;
  end loop;

  -- Points at 1st and 3rd are not the same setup as points at 1st and 2nd.
  reset role;
  update public.series_points set place = 3 where series_id = series and place = 2;
  set local role authenticated;
  begin
    perform public.save_series_setup(club, series, 'Summer series', array[10, 5], array['best last result'],
      jsonb_build_array(jsonb_build_object('id', streets, 'multiplier', 3)), 1);
    raise exception 'A stale save with different places was reported as saved';
  exception when sqlstate 'P0016' then null;
  end;
  reset role;
end;
$$;

rollback;
