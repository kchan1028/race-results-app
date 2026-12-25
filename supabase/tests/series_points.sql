begin;

do $$
declare
  club uuid;
  other_club uuid;
  fixture_series uuid;
  hills uuid;
  streets uuid;
  other_event uuid;
  stored_multiplier integer;
begin
  insert into public.organizations (name) values ('Fixture Club') returning id into club;
  insert into public.organizations (name) values ('Other Club') returning id into other_club;
  insert into public.events (organization_id, name, event_date, venue, timezone, discipline)
    values (club, 'Fixture Hills', '2030-04-06', 'Fixture Park', 'America/Los_Angeles', 'road')
    returning id into hills;
  insert into public.events (organization_id, name, event_date, venue, timezone, discipline)
    values (club, 'Fixture Streets', '2030-04-07', 'Fixture Park', 'America/Los_Angeles', 'criterium')
    returning id into streets;
  insert into public.events (organization_id, name, event_date, venue, timezone, discipline)
    values (other_club, 'Other Hills', '2030-04-06', 'Other Park', 'America/Los_Angeles', 'road')
    returning id into other_event;

  insert into public.series (organization_id, name)
    values (club, 'Fixture Series') returning id into fixture_series;
  insert into public.series_points (series_id, place, points)
    values (fixture_series, 1, 20), (fixture_series, 2, 17), (fixture_series, 3, 1), (fixture_series, 4, 1);
  insert into public.series_tie_breaks (series_id, sort_order, rule)
    values (fixture_series, 1, 'most wins'), (fixture_series, 2, 'best last result');
  insert into public.series_events (series_id, event_id, organization_id, points_multiplier)
    values (fixture_series, hills, club, 2);
  insert into public.series_events (series_id, event_id, organization_id)
    values (fixture_series, streets, club)
    returning points_multiplier into stored_multiplier;
  if stored_multiplier <> 1 then
    raise exception 'Default multiplier was %', stored_multiplier;
  end if;

  begin
    insert into public.series (organization_id, name) values (club, '   ');
    raise exception 'Allowed a blank series name';
  exception when check_violation then null;
  end;

  begin
    insert into public.series_points (series_id, place, points) values (fixture_series, 1, 15);
    raise exception 'Allowed a repeated place';
  exception when unique_violation then null;
  end;

  begin
    insert into public.series_points (series_id, place, points) values (fixture_series, 5, -1);
    raise exception 'Allowed negative points';
  exception when check_violation then null;
  end;

  begin
    insert into public.series_tie_breaks (series_id, sort_order, rule) values (fixture_series, 3, '   ');
    raise exception 'Allowed a blank tie-break';
  exception when check_violation then null;
  end;

  begin
    insert into public.series_tie_breaks (series_id, sort_order, rule) values (fixture_series, 3, 'most seconds');
    raise exception 'Allowed a tie-break the standings can''t apply';
  exception when check_violation then null;
  end;

  begin
    insert into public.series_tie_breaks (series_id, sort_order, rule) values (fixture_series, 3, 'most wins');
    raise exception 'Allowed a repeated tie-break';
  exception when unique_violation then null;
  end;

  begin
    insert into public.series_events (series_id, event_id, organization_id)
      values (fixture_series, other_event, club);
    raise exception 'Allowed another club''s event';
  exception when foreign_key_violation then null;
  end;

  begin
    update public.series_events set points_multiplier = 0 where event_id = hills;
    raise exception 'Allowed a zero multiplier';
  exception when check_violation then null;
  end;

  begin
    insert into public.series (organization_id, name) values (club, 'Second Series') returning id into fixture_series;
    insert into public.series_events (series_id, event_id, organization_id)
      values (fixture_series, hills, club);
    raise exception 'Allowed one event in two series';
  exception when unique_violation then null;
  end;

  begin
    delete from public.series where name = 'Fixture Series';
    raise exception 'Deleted a series that still has points';
  exception when foreign_key_violation then null;
  end;
end
$$;

do $$
declare
  series_table regclass;
  api_role text;
begin
  foreach series_table in array array[
    'public.series'::regclass, 'public.series_points'::regclass,
    'public.series_tie_breaks'::regclass, 'public.series_events'::regclass
  ] loop
    if not (select relrowsecurity from pg_class where oid = series_table) then
      raise exception 'Missing row-level security for %', series_table;
    end if;

    foreach api_role in array array['anon', 'authenticated', 'service_role'] loop
      if has_table_privilege(api_role, series_table, 'select,insert,update,delete,truncate,references,trigger') then
        raise exception 'Unexpected access for % on %', api_role, series_table;
      end if;
    end loop;
  end loop;
end
$$;

rollback;
