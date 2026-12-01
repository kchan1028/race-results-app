begin;

do $$
declare
  club uuid;
  event uuid;
  wave uuid;
  category uuid;
  rider_one uuid;
  rider_two uuid;
  entry_one uuid;
  entry_two uuid;
  official uuid := gen_random_uuid();
  retry_id uuid := gen_random_uuid();
  ruling_time bigint := 1901809800000;
begin
  insert into public.organizations (name) values ('Fixture Club') returning id into club;
  insert into public.events (organization_id, name, event_date, venue, timezone, discipline)
  values (club, 'Fixture Streets', '2030-04-07', 'Fixture Park', 'America/Los_Angeles', 'criterium')
  returning id into event;
  insert into public.races (event_id, name, scheduled_start_ms, lap_count)
  values (event, 'Fixture wave', 1901808000000, 24) returning id into wave;
  insert into public.categories (race_id, name) values (wave, 'A') returning id into category;
  insert into public.riders (name) values ('Fixture Rider 1') returning id into rider_one;
  insert into public.riders (name) values ('Fixture Rider 2') returning id into rider_two;
  insert into public.entries (event_id, race_id, category_id, rider_id, bib)
  values (event, wave, category, rider_one, 138) returning id into entry_one;
  insert into public.entries (event_id, race_id, category_id, rider_id, bib)
  values (event, wave, category, rider_two, 139) returning id into entry_two;

  insert into public.entry_rulings
    (entry_id, version, client_id, kind, pull_lap, pull_order, source, made_by, made_at_ms)
  values
    (entry_one, 1, retry_id, 'pulled', 20, 2, 'judge', official, ruling_time),
    (entry_two, 1, gen_random_uuid(), 'pulled', 20, 1, 'video', official, ruling_time);

  insert into public.entry_rulings
    (entry_id, version, client_id, kind, pull_lap, pull_order, source, made_by, made_at_ms)
  values (entry_one, 1, retry_id, 'pulled', 20, 2, 'judge', official, ruling_time)
  on conflict (client_id) do nothing;

  if (select array_agg(entry_id order by pull_order)
      from public.entry_rulings where pull_lap = 20) is distinct from array[entry_two, entry_one] then
    raise exception 'Expected two distinct pulls on the same lap in pull order';
  end if;

  insert into public.entry_rulings (entry_id, version, client_id, kind, source, made_by, made_at_ms)
  values
    (entry_one, 2, gen_random_uuid(), 'dns', 'timer', official, ruling_time + 1),
    (entry_one, 3, gen_random_uuid(), 'clear', 'judge', official, ruling_time + 2);
  if (select array_agg(kind order by version)
      from public.entry_rulings where entry_id = entry_one)
      is distinct from array['pulled', 'dns', 'clear'] then
    raise exception 'Correction and clearing must preserve prior rulings';
  end if;

  begin
    insert into public.entry_rulings (entry_id, version, client_id, kind, source, made_by, made_at_ms)
    values (entry_two, 2, gen_random_uuid(), 'pulled', 'judge', official, ruling_time);
    raise exception 'Allowed a pull without lap and order';
  exception when check_violation then null;
  end;

  begin
    insert into public.entry_rulings (entry_id, version, client_id, kind, source, made_by, made_at_ms)
    values (entry_two, 2, gen_random_uuid(), 'free_lap', 'judge', official, ruling_time);
    raise exception 'Allowed a free lap without a reason';
  exception when check_violation then null;
  end;

  begin
    insert into public.entry_rulings (entry_id, version, client_id, kind, source, made_by, made_at_ms)
    values (entry_two, 3, gen_random_uuid(), 'dnf', 'judge', official, ruling_time);
    raise exception 'Skipped a ruling version';
  exception when foreign_key_violation then null;
  end;

  begin
    update public.entry_rulings set made_at_ms = ruling_time where client_id = retry_id;
    raise exception 'Updated ruling history';
  exception when object_not_in_prerequisite_state then null;
  end;

  begin
    delete from public.entry_rulings;
    raise exception 'Deleted ruling history';
  exception when object_not_in_prerequisite_state then null;
  end;

  begin
    truncate public.entry_rulings;
    raise exception 'Truncated ruling history';
  exception when object_not_in_prerequisite_state then null;
  end;

  if not (select relrowsecurity from pg_class where oid = 'public.entry_rulings'::regclass)
    or exists (
      select from (values ('anon'), ('authenticated'), ('service_role')) as roles(role_name)
      where has_table_privilege(role_name, 'public.entry_rulings',
                                'select,insert,update,delete,truncate,references,trigger')
    ) then
    raise exception 'Entry rulings must have row-level security and no API-role grants';
  end if;
end
$$;

rollback;
