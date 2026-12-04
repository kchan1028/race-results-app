begin;

do $$
declare
  club uuid;
  event uuid;
  wave uuid;
  other_wave uuid;
  phone uuid := gen_random_uuid();
  actor uuid := gen_random_uuid();
  end_id uuid := gen_random_uuid();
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
  insert into public.race_devices (race_id, device_id, role, active_from_ms)
  values (wave, phone, 'primary', start_ms);

  insert into public.device_wave_events (
    client_id, race_id, device_id, kind, crossing_count, last_seq, captured_at_ms, source, entered_by
  ) values
    (end_id, wave, phone, 'end', 4, 5, start_ms + 3000, 'device', actor),
    (gen_random_uuid(), wave, phone, 'resume', null, null, start_ms + 4000, 'device', actor),
    (gen_random_uuid(), wave, phone, 'end', 3, null, start_ms + 5000, 'paper', actor),
    (gen_random_uuid(), wave, phone, 'end', 5, 7, start_ms + 6000, 'device', actor);

  insert into public.device_wave_events (
    client_id, race_id, device_id, kind, crossing_count, last_seq, captured_at_ms, source, entered_by
  ) values (end_id, wave, phone, 'end', 4, 5, start_ms + 3000, 'device', actor)
  on conflict (client_id) do nothing;

  if (select count(*) from public.device_wave_events where race_id = wave and device_id = phone) <> 4
    or (select crossing_count from public.device_wave_events where source = 'paper') <> 3 then
    raise exception 'Expected both sources to remain available with no duplicate event';
  end if;

  begin
    insert into public.device_wave_events (
      client_id, race_id, device_id, kind, crossing_count, last_seq, captured_at_ms, source, entered_by
    ) values (gen_random_uuid(), other_wave, phone, 'end', 4, 5, start_ms + 6000, 'device', actor);
    raise exception 'Allowed evidence from a device in another wave';
  exception when foreign_key_violation then null;
  end;

  begin
    insert into public.device_wave_events (
      client_id, race_id, device_id, kind, crossing_count, captured_at_ms, source, entered_by
    ) values (gen_random_uuid(), wave, phone, 'end', 4, start_ms + 6000, 'device', actor);
    raise exception 'Allowed a device count without a sequence watermark';
  exception when check_violation then null;
  end;

  begin
    insert into public.device_wave_events (
      client_id, race_id, device_id, kind, captured_at_ms, source, entered_by
    ) values (gen_random_uuid(), wave, phone, 'resume', start_ms + 6000, 'paper', actor);
    raise exception 'Allowed paper evidence to resume a wave';
  exception when check_violation then null;
  end;

  begin
    update public.device_wave_events set crossing_count = 0 where client_id = end_id;
    raise exception 'Updated device wave history';
  exception when object_not_in_prerequisite_state then null;
  end;

  begin
    delete from public.device_wave_events where client_id = end_id;
    raise exception 'Deleted device wave history';
  exception when object_not_in_prerequisite_state then null;
  end;

  if not (select relrowsecurity from pg_class where oid = 'public.device_wave_events'::regclass)
    or exists (
      select from (values ('anon'), ('authenticated'), ('service_role')) as roles(role_name)
      where has_table_privilege(role_name, 'public.device_wave_events',
                                'select,insert,update,delete,truncate,references,trigger')
    ) then
    raise exception 'Device wave events must have row-level security and no table-wide API-role grants';
  end if;
end
$$;

rollback;
