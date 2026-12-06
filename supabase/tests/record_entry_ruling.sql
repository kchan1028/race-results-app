begin;

do $$
declare
  club uuid;
  event uuid;
  other_event uuid;
  wave uuid;
  other_wave uuid;
  category uuid;
  other_category uuid;
  rider uuid;
  rider_two uuid;
  target_entry uuid;
  other_entry uuid;
  official uuid := gen_random_uuid();
  timer uuid := gen_random_uuid();
  write_id uuid := gen_random_uuid();
begin
  insert into auth.users (id) values (official), (timer);
  insert into public.organizations (name) values ('Fixture club') returning id into club;
  insert into public.events (organization_id, name, event_date, venue, timezone, discipline)
    values (club, 'Fixture event', '2030-04-07', 'Fixture park', 'America/Los_Angeles', 'criterium') returning id into event;
  insert into public.races (event_id, name, scheduled_start_ms, lap_count)
    values (event, 'First wave', 1901808000000, 24) returning id into wave;
  insert into public.events (organization_id, name, event_date, venue, timezone, discipline)
    values (club, 'Other event', '2030-04-08', 'Fixture loop', 'America/Los_Angeles', 'road') returning id into other_event;
  insert into public.races (event_id, name, scheduled_start_ms, lap_count)
    values (other_event, 'Second wave', 1901809000000, 24) returning id into other_wave;
  insert into public.categories (race_id, name) values (wave, 'A') returning id into category;
  insert into public.categories (race_id, name) values (other_wave, 'B') returning id into other_category;
  insert into public.riders (name) values ('Fixture rider') returning id into rider;
  insert into public.riders (name) values ('Other fixture rider') returning id into rider_two;
  insert into public.entries (event_id, race_id, category_id, rider_id, bib)
    values (event, wave, category, rider, 101) returning id into target_entry;
  insert into public.entries (event_id, race_id, category_id, rider_id, bib)
    values (other_event, other_wave, other_category, rider_two, 102) returning id into other_entry;
  insert into public.event_staff_assignments (event_id, user_id, role)
    values (event, official, 'official'), (event, timer, 'timer');

  if exists (select from (values ('anon'), ('service_role')) as roles(role_name)
    where has_function_privilege(role_name, 'public.list_my_review_waves()', 'execute')
      or has_function_privilege(role_name, 'public.list_wave_entry_rulings(uuid)', 'execute')
      or has_function_privilege(role_name,
        'public.record_entry_ruling(uuid,uuid,uuid,integer,text,text,integer,integer,integer,text)', 'execute')) then
    raise exception 'The ruling API must only grant execution to authenticated accounts';
  end if;

  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', timer)::text, true);
  if exists (select from public.list_my_review_waves()) then
    raise exception 'A timer can see official review waves';
  end if;
  if exists (select from public.list_wave_entry_rulings(wave)) then
    raise exception 'A finish timer can read official ruling details';
  end if;
  begin
    perform public.record_entry_ruling(wave, target_entry, write_id, 0, 'dns', 'judge');
    raise exception 'A finish timer can record a ruling';
  exception when insufficient_privilege then null;
  end;

  perform set_config('request.jwt.claims', json_build_object('sub', official)::text, true);
  if (select array_agg(race_id) from public.list_my_review_waves()) is distinct from array[wave] then
    raise exception 'The official received review waves outside their event';
  end if;
  if not exists (select from public.list_wave_entry_rulings(wave)
    where entry_id = target_entry and bib = 101 and version = 0 and kind is null) then
    raise exception 'The assigned official cannot see an entry without a ruling';
  end if;
  if exists (select from public.list_wave_entry_rulings(other_wave)) then
    raise exception 'An official can see rulings outside their event';
  end if;
  begin
    perform public.record_entry_ruling(other_wave, other_entry, write_id, 0, 'dns', 'judge');
    raise exception 'An official can record a ruling outside their event';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.record_entry_ruling(wave, other_entry, write_id, 0, 'dns', 'judge');
    raise exception 'An official wrote a ruling for an entry in the wrong wave';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.record_entry_ruling(wave, target_entry, write_id, 0, 'laps_down', 'judge', 24);
    raise exception 'An impossible lap count was accepted';
  exception when invalid_parameter_value then null;
  end;

  if public.record_entry_ruling(wave, target_entry, write_id, 0, 'laps_down', 'video', 2) is distinct from 1 then
    raise exception 'Expected the first ruling';
  end if;
  reset role;
  insert into public.race_starts (race_id, version, gun_ms, source, entered_by)
    values (wave, 1, 1901808000000, 'radio', official);
  insert into public.race_confirmations (race_id, observer_name, confirmed_by, ruling_watermark)
    values (wave, 'Fixture observer', official, jsonb_build_object(target_entry, 1));
  insert into public.result_snapshots (race_id, seq, frozen_by, engine_version, gun_time_version,
    crossings_watermark, rulings_watermark, created_after_official_load, device_evidence)
    values (wave, 1, official, 'fixture', 1, '{}', jsonb_build_object(target_entry, 1), false, '[]');

  set local role authenticated;
  if public.record_entry_ruling(wave, target_entry, gen_random_uuid(), 1, 'clear', 'judge') is distinct from 2 then
    raise exception 'A correction must append';
  end if;
  if public.record_entry_ruling(wave, target_entry, write_id, 0, 'laps_down', 'video', 2) is distinct from 1 then
    raise exception 'A retry must return its old version';
  end if;
  begin
    perform public.record_entry_ruling(wave, target_entry, write_id, 0, 'laps_down', 'video', 3);
    raise exception 'An official reused a write ID for a different ruling';
  exception when unique_violation then null;
  end;
  if not exists (select from public.list_wave_entry_rulings(wave)
    where entry_id = target_entry and version = 2 and kind = 'clear' and source = 'judge' and laps_down is null) then
    raise exception 'The assigned official did not see the latest ruling';
  end if;
  begin
    perform public.record_entry_ruling(wave, target_entry, gen_random_uuid(), 1, 'dns', 'judge');
    raise exception 'A stale edit changed a newer ruling';
  exception when sqlstate 'P0013' then null;
  end;

  reset role;
  if (select lap_confirmation from timing_private.wave_wrap_up_evidence(wave)) is distinct from 'stale' then
    raise exception 'A correction did not make the previous lap confirmation stale';
  end if;
  if (select rulings_watermark from public.result_snapshots where race_id = wave and seq = 1)
    is distinct from jsonb_build_object(target_entry, 1) then
    raise exception 'The correction changed a frozen snapshot';
  end if;
  begin
    update public.entries set rider_id = rider_two where id = target_entry;
    raise exception 'Roster reassignment carried a ruling to another rider';
  exception when object_not_in_prerequisite_state then null;
  end;
end
$$;

rollback;
