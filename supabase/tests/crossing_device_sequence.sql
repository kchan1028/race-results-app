begin;

do $$
declare
  club uuid;
  event uuid;
  wave uuid;
  other_wave uuid;
  phone uuid := gen_random_uuid();
  other_phone uuid := gen_random_uuid();
  actor uuid := gen_random_uuid();
  original uuid := gen_random_uuid();
  start_ms bigint := 1901808000000;
begin
  insert into public.organizations (name) values ('Fixture Club') returning id into club;
  insert into public.events (organization_id, name, event_date, venue, timezone, discipline)
  values (club, 'Fixture Streets', '2030-04-07', 'Fixture Park', 'America/Los_Angeles', 'criterium')
  returning id into event;
  insert into public.races (event_id, name, scheduled_start_ms, lap_count)
  values (event, 'Fixture wave', start_ms, 24) returning id into wave;
  insert into public.races (event_id, name, scheduled_start_ms, lap_count)
  values (event, 'Later wave', start_ms + 3600000, 24) returning id into other_wave;

  insert into public.crossings (
    crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms,
    clock_offset_ms, source, state, device_id, operator_id, device_seq
  ) values
    (original, 1, gen_random_uuid(), wave, 101, start_ms + 1000, start_ms + 1000,
     0, 'manual', 'accepted', phone, actor, 1),
    (gen_random_uuid(), 1, gen_random_uuid(), wave, 102, start_ms + 2000, start_ms + 2000,
     0, 'manual', 'accepted', phone, actor, 3),
    (gen_random_uuid(), 1, gen_random_uuid(), wave, 103, start_ms + 3000, start_ms + 3000,
     0, 'manual', 'accepted', other_phone, actor, 1),
    (gen_random_uuid(), 1, gen_random_uuid(), other_wave, 101, start_ms + 3601000, start_ms + 3601000,
     0, 'manual', 'accepted', phone, actor, 1),
    (original, 2, gen_random_uuid(), wave, 104, start_ms + 4000, start_ms + 1000,
     0, 'manual', 'accepted', phone, actor, null);

  if (select count(*) from public.crossings
      where race_id = wave and device_id = phone and device_seq <= 2) <> 1 then
    raise exception 'Device count must include only its original crossings within the reported prefix';
  end if;

  begin
    insert into public.crossings (
      crossing_id, version, client_id, race_id, captured_at_ms, crossed_at_ms,
      clock_offset_ms, source, state, device_id, operator_id, device_seq
    ) values (gen_random_uuid(), 1, gen_random_uuid(), wave, start_ms + 5000, start_ms + 5000,
              0, 'manual', 'accepted', phone, actor, 1);
    raise exception 'Allowed duplicate sequence within a wave and device';
  exception when unique_violation then null;
  end;

  begin
    insert into public.crossings (
      crossing_id, version, client_id, race_id, captured_at_ms, crossed_at_ms,
      clock_offset_ms, source, state, device_id, operator_id, device_seq
    ) values (original, 3, gen_random_uuid(), wave, start_ms + 6000, start_ms + 1000,
              0, 'manual', 'accepted', phone, actor, 4);
    raise exception 'Allowed a correction to count as an original';
  exception when check_violation then null;
  end;
end
$$;

rollback;
