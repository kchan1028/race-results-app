begin;

do $$
declare
  club uuid;
  event uuid;
  wave uuid;
  other_wave uuid;
  official uuid := gen_random_uuid();
  scheduled_ms bigint := 1901808000000;
begin
  insert into public.organizations (name) values ('Fixture Club') returning id into club;
  insert into public.events (organization_id, name, event_date, venue, timezone, discipline)
  values (club, 'Fixture Hills', '2030-04-07', 'Fixture Park', 'America/Los_Angeles', 'road')
  returning id into event;
  insert into public.races (event_id, name, scheduled_start_ms, distance_meters)
  values (event, 'First wave', scheduled_ms, 70000) returning id into wave;
  insert into public.races (event_id, name, scheduled_start_ms, distance_meters)
  values (event, 'Second wave', scheduled_ms + 300000, 70000) returning id into other_wave;

  insert into public.race_starts (race_id, version, gun_ms, source, entered_by)
  values (wave, 1, scheduled_ms + 1000, 'starter_phone', official),
         (wave, 2, scheduled_ms + 1200, 'radio', official);

  if (select array_agg(gun_ms order by version) from public.race_starts where race_id = wave)
    is distinct from array[scheduled_ms + 1000, scheduled_ms + 1200] then
    raise exception 'Gun time correction must preserve both versions';
  end if;

  begin
    insert into public.race_starts (race_id, version, gun_ms, source, entered_by)
    values (other_wave, 2, scheduled_ms + 300100, 'starter_phone', official);
    raise exception 'Allowed a start version with a predecessor in another wave';
  exception when foreign_key_violation then null;
  end;

  begin
    insert into public.race_starts (race_id, version, gun_ms, source, entered_by)
    values (other_wave, 1, scheduled_ms + 300100, 'scheduled', official);
    raise exception 'Allowed the schedule as evidence of an actual start';
  exception when check_violation then null;
  end;

  begin
    update public.race_starts set gun_ms = scheduled_ms where race_id = wave and version = 1;
    raise exception 'Updated race start history';
  exception when object_not_in_prerequisite_state then null;
  end;

  begin
    delete from public.race_starts where race_id = wave;
    raise exception 'Deleted race start history';
  exception when object_not_in_prerequisite_state then null;
  end;

  begin
    -- Include the referencing table so the append-only trigger is exercised.
    truncate public.race_starts, public.result_snapshots;
    raise exception 'Truncated race start history';
  exception when object_not_in_prerequisite_state then null;
  end;

  if not (select relrowsecurity from pg_class where oid = 'public.race_starts'::regclass)
    or exists (
      select from (values ('anon'), ('authenticated'), ('service_role')) as roles(role_name)
      where has_table_privilege(role_name, 'public.race_starts',
                               'select,insert,update,delete,truncate,references,trigger')
    ) then
    raise exception 'Race starts must have row-level security and no API-role grants';
  end if;
end
$$;

rollback;
