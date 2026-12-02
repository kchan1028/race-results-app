begin;

do $$
declare
  club uuid;
  event uuid;
  wave uuid;
  other_wave uuid;
  primary_phone uuid := gen_random_uuid();
  replacement_phone uuid := gen_random_uuid();
  start_ms bigint := 1901808000000;
  swap_ms bigint := start_ms + 600000;
begin
  insert into public.organizations (name) values ('Fixture Club') returning id into club;
  insert into public.events (organization_id, name, event_date, venue, timezone, discipline)
  values (club, 'Fixture Streets', '2030-04-07', 'Fixture Park', 'America/Los_Angeles', 'criterium')
  returning id into event;
  insert into public.races (event_id, name, scheduled_start_ms, lap_count)
  values (event, 'Fixture wave', start_ms, 24) returning id into wave;
  insert into public.races (event_id, name, scheduled_start_ms, lap_count)
  values (event, 'Later wave', start_ms + 3600000, 24) returning id into other_wave;

  insert into public.race_devices (race_id, device_id, role, active_from_ms)
  values (wave, primary_phone, 'primary', start_ms),
         (other_wave, primary_phone, 'primary', start_ms);

  begin
    insert into public.race_devices (race_id, device_id, role, active_from_ms)
    values (wave, replacement_phone, 'replacement', swap_ms);
    raise exception 'Allowed a replacement to overlap an active phone';
  exception when exclusion_violation then null;
  end;

  begin
    perform public.replace_race_device(wave, primary_phone, primary_phone, swap_ms);
    raise exception 'Allowed the active registration to be inserted again';
  exception when unique_violation then null;
  end;

  if (select active_to_ms from public.race_devices
      where race_id = wave and device_id = primary_phone) is not null then
    raise exception 'An unsuccessful handoff must leave the original phone active';
  end if;

  begin
    perform public.replace_race_device(wave, primary_phone, replacement_phone, null);
    raise exception 'Allowed a missing handoff time';
  exception when not_null_violation then null;
  end;

  perform public.replace_race_device(wave, primary_phone, replacement_phone, swap_ms);

  begin
    perform public.replace_race_device(wave, primary_phone, gen_random_uuid(), swap_ms + 1);
    raise exception 'Allowed a handoff from a stale registration';
  exception when object_not_in_prerequisite_state then null;
  end;

  if (select device_id from public.race_devices where race_id = wave
      and int8range(active_from_ms, active_to_ms, '[)') @> (swap_ms - 1))
      is distinct from primary_phone
    or (select device_id from public.race_devices where race_id = wave
        and int8range(active_from_ms, active_to_ms, '[)') @> swap_ms)
      is distinct from replacement_phone then
    raise exception 'Expected a clean handoff at the replacement time';
  end if;

  begin
    update public.race_devices set active_to_ms = swap_ms + 1
    where race_id = wave and device_id = primary_phone;
    raise exception 'Allowed an edit that overlaps the replacement window';
  exception when exclusion_violation then null;
  end;

  if not (select relrowsecurity from pg_class where oid = 'public.race_devices'::regclass)
    or exists (
      select from (values ('anon'), ('authenticated'), ('service_role')) as roles(role_name)
      where has_table_privilege(role_name, 'public.race_devices',
                                'select,insert,update,delete,truncate,references,trigger')
        or has_function_privilege(role_name, 'public.replace_race_device(uuid,uuid,uuid,bigint)', 'execute')
    ) then
    raise exception 'Race devices must have row-level security and no API-role grants';
  end if;
end
$$;

rollback;
