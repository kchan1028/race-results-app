begin;

do $$
declare
  club uuid;
  crit_event uuid;
  road_event uuid;
  wave uuid;
  road_wave uuid;
  category uuid;
  rider uuid;
  rider_entry uuid;
  actor uuid := gen_random_uuid();
  confirmation uuid;
  start_ms bigint := 1901808000000;
begin
  insert into public.organizations (name) values ('Fixture Club') returning id into club;
  insert into public.events (organization_id, name, event_date, venue, timezone, discipline)
  values (club, 'Fixture Streets', '2030-04-07', 'Fixture Park', 'America/Los_Angeles', 'criterium')
  returning id into crit_event;
  insert into public.events (organization_id, name, event_date, venue, timezone, discipline)
  values (club, 'Fixture Hills', '2030-04-06', 'Fixture Park', 'America/Los_Angeles', 'road')
  returning id into road_event;
  insert into public.races (event_id, name, scheduled_start_ms, lap_count)
  values (crit_event, 'Fixture crit wave', start_ms, 24) returning id into wave;
  insert into public.races (event_id, name, scheduled_start_ms, lap_count)
  values (road_event, 'Fixture road wave', start_ms - 86400000, 3) returning id into road_wave;
  insert into public.categories (race_id, name) values (wave, 'A') returning id into category;
  insert into public.riders (name) values ('Fixture Rider') returning id into rider;
  insert into public.entries (event_id, race_id, category_id, rider_id, bib)
  values (crit_event, wave, category, rider, 137) returning id into rider_entry;

  insert into public.entry_rulings (
    entry_id, version, client_id, kind, laps_down, source, made_by, made_at_ms
  ) values (rider_entry, 1, gen_random_uuid(), 'laps_down', 1, 'judge', actor, start_ms + 1000);

  insert into public.race_confirmations (race_id, observer_name, confirmed_by, ruling_watermark)
  values (wave, 'Fixture Observer', actor, jsonb_build_object(rider_entry::text, 1)) returning id into confirmation;

  if (select ruling_watermark from public.race_confirmations where id = confirmation)
    is distinct from jsonb_build_object(rider_entry::text, 1) then
    raise exception 'Expected the confirmation to preserve the reviewed ruling versions';
  end if;

  insert into public.entry_rulings (entry_id, version, client_id, kind, source, made_by, made_at_ms)
  values (rider_entry, 2, gen_random_uuid(), 'clear', 'judge', actor, start_ms + 2000);

  if timing_private.current_ruling_watermark(wave) is distinct from jsonb_build_object(rider_entry::text, 2)
    or (select ruling_watermark from public.race_confirmations where id = confirmation)
        is distinct from jsonb_build_object(rider_entry::text, 1)
    or timing_private.current_ruling_watermark(road_wave) is distinct from '{}'::jsonb then
    raise exception 'A later ruling must make the recorded confirmation stale only for its own wave';
  end if;

  begin
    insert into public.race_confirmations (race_id, observer_name, confirmed_by, ruling_watermark)
    values (wave, 'Fixture Observer', actor, jsonb_build_object(rider_entry::text, 1));
    raise exception 'Accepted a confirmation of stale rulings';
  exception when check_violation then null;
  end;

  insert into public.race_confirmations (race_id, observer_name, confirmed_by, ruling_watermark, confirmed_at_ms)
  values (wave, 'Fixture Observer', actor, jsonb_build_object(rider_entry::text, 2), 0);
  if not exists (
    select from public.race_confirmations
    where race_id = wave and ruling_watermark = jsonb_build_object(rider_entry::text, 2) and confirmed_at_ms > 0
  ) then
    raise exception 'Expected the updated rulings and a server-stamped confirmation time';
  end if;

  begin
    insert into public.race_confirmations (race_id, observer_name, confirmed_by, ruling_watermark)
    values (road_wave, 'Fixture Observer', actor, '{}');
    raise exception 'Allowed lap exception confirmation for a road wave';
  exception when check_violation then null;
  end;

  begin
    update public.race_confirmations set observer_name = 'Another Observer' where id = confirmation;
    raise exception 'Updated confirmation history';
  exception when object_not_in_prerequisite_state then null;
  end;

  begin
    delete from public.race_confirmations where id = confirmation;
    raise exception 'Deleted confirmation history';
  exception when object_not_in_prerequisite_state then null;
  end;
  if not (select relrowsecurity from pg_class where oid = 'public.race_confirmations'::regclass)
    or exists (
      select from (values ('anon'), ('authenticated'), ('service_role')) as roles(role_name)
      where has_table_privilege(role_name, 'public.race_confirmations',
                                'select,insert,update,delete,truncate,references,trigger')
        or has_function_privilege(role_name, 'timing_private.current_ruling_watermark(uuid)', 'execute')
    ) then
    raise exception 'Race confirmations and their watermark must remain private';
  end if;
end
$$;

rollback;
