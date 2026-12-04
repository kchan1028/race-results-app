begin;

do $$
declare
  club uuid;
  event uuid;
  wave uuid;
  other_wave uuid;
  first_crossing uuid := gen_random_uuid();
  retry_id uuid := gen_random_uuid();
  device uuid := gen_random_uuid();
  timer uuid := gen_random_uuid();
begin
  insert into public.organizations (name) values ('Fixture Club') returning id into club;
  insert into public.events (organization_id, name, event_date, venue, timezone, discipline)
  values (club, 'Fixture Streets', '2030-04-07', 'Fixture Park', 'America/Los_Angeles', 'criterium')
  returning id into event;
  insert into public.races (event_id, name, scheduled_start_ms, lap_count)
  values (event, 'Fixture wave', 1901808000000, 24) returning id into wave;
  insert into public.races (event_id, name, scheduled_start_ms, lap_count)
  values (event, 'Later wave', 1901811600000, 24) returning id into other_wave;

  insert into public.crossings (
    crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms,
    clock_offset_ms, source, state, device_id, operator_id
  )
  values (first_crossing, 1, retry_id, wave, null, 1901809800000, 1901809800000,
          0, 'manual', 'accepted', device, timer);

  insert into public.crossings (
    crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms,
    clock_offset_ms, source, state, device_id, operator_id, deleted
  ) values
    (first_crossing, 2, gen_random_uuid(), wave, 101, 1901809801000, 1901809800000,
     0, 'manual', 'accepted', device, timer, false),
    (first_crossing, 3, gen_random_uuid(), wave, 101, 1901809802000, null,
     0, 'manual', 'accepted', device, timer, true);

  insert into public.crossings (
    crossing_id, version, client_id, race_id, bib, captured_at_ms,
    clock_offset_ms, source, state, device_id, operator_id,
    insert_before_crossing_id, insert_before_version
  ) values (gen_random_uuid(), 1, gen_random_uuid(), wave, 102, 1901809803000,
            0, 'manual', 'accepted', device, timer, first_crossing, 2);

  insert into public.crossings (
    crossing_id, version, client_id, race_id, captured_at_ms, crossed_at_ms,
    clock_offset_ms, source, state, device_id, operator_id
  ) values (first_crossing, 1, retry_id, wave, 1901809800000, 1901809800000,
            0, 'manual', 'accepted', device, timer)
  on conflict (client_id) do nothing;

  if (select count(*) from public.crossings where crossing_id = first_crossing) <> 3
    or not (select deleted from public.crossings where crossing_id = first_crossing and version = 3)
    or exists (select from public.crossings where client_id = retry_id and bib is not null) then
    raise exception 'Crossing history or retry deduplication failed';
  end if;

  begin
    insert into public.crossings (
      crossing_id, version, client_id, race_id, captured_at_ms, crossed_at_ms,
      clock_offset_ms, source, state, device_id, operator_id
    ) values (first_crossing, 4, gen_random_uuid(), other_wave, 1901809800000, 1901809800000,
              0, 'manual', 'accepted', device, timer);
    raise exception 'Crossing moved to another wave';
  exception when foreign_key_violation then null;
  end;

  begin
    insert into public.crossings (
      crossing_id, version, client_id, race_id, captured_at_ms, crossed_at_ms,
      clock_offset_ms, source, state, device_id, operator_id
    ) values (first_crossing, 5, gen_random_uuid(), wave, 1901809800000, 1901809800000,
              0, 'manual', 'accepted', device, timer);
    raise exception 'Crossing version skipped its predecessor';
  exception when foreign_key_violation then null;
  end;

  begin
    insert into public.crossings (
      crossing_id, version, client_id, race_id, bib, captured_at_ms,
      clock_offset_ms, source, state, device_id, operator_id,
      insert_before_crossing_id, insert_before_version
    ) values (gen_random_uuid(), 1, gen_random_uuid(), other_wave, 102, 1901809803000,
              0, 'manual', 'accepted', device, timer, first_crossing, 2);
    raise exception 'Allowed an anchor in another wave';
  exception when foreign_key_violation then null;
  end;

  begin
    insert into public.crossings (
      crossing_id, version, client_id, race_id, bib, captured_at_ms,
      clock_offset_ms, source, state, device_id, operator_id,
      insert_before_crossing_id, insert_before_version
    ) values (gen_random_uuid(), 1, gen_random_uuid(), wave, 102, 1901809803000,
              0, 'manual', 'accepted', device, timer, first_crossing, 3);
    raise exception 'Allowed an anchor without a measured time';
  exception when foreign_key_violation then null;
  end;

  begin
    update public.crossings set bib = 103 where client_id = retry_id;
    raise exception 'Crossing history was updated';
  exception when object_not_in_prerequisite_state then null;
  end;

  begin
    delete from public.crossings where client_id = retry_id;
    raise exception 'Crossing history was deleted';
  exception when object_not_in_prerequisite_state then null;
  end;

  begin
    truncate public.crossings;
    raise exception 'Crossing history was truncated';
  exception when object_not_in_prerequisite_state then null;
  end;

  if not (select relrowsecurity from pg_class where oid = 'public.crossings'::regclass)
    or exists (
      select from (values ('anon'), ('authenticated'), ('service_role')) as roles(role_name)
      where has_table_privilege(role_name, 'public.crossings',
                                'select,insert,update,delete,truncate,references,trigger')
    ) then
    raise exception 'Crossings must have row-level security and no table-wide API-role grants';
  end if;
end
$$;

rollback;
