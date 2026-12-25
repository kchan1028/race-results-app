begin;

do $$
declare
  club uuid;
  event uuid;
  wave uuid;
  quiet_wave uuid;
  category uuid;
  quiet_category uuid;
  rider uuid;
  entry uuid;
  crossing uuid := gen_random_uuid();
  phone uuid := gen_random_uuid();
  owner uuid := gen_random_uuid();
  official uuid := gen_random_uuid();
  logged integer;
  found public.result_changes%rowtype;
begin
  insert into auth.users(id) values (owner), (official);
  insert into public.organizations(name) values ('Change log club') returning id into club;
  insert into public.organization_organizers values (club, owner);
  insert into public.events(organization_id, name, event_date, venue, timezone, discipline)
    values (club, 'Change log race', '2030-04-06', 'Fixture park', 'UTC', 'road') returning id into event;
  insert into public.races(event_id, name, scheduled_start_ms, lap_count) values (event, 'Logged wave', 0, 3) returning id into wave;
  insert into public.races(event_id, name, scheduled_start_ms, lap_count) values (event, 'Quiet wave', 0, 3) returning id into quiet_wave;
  insert into public.categories(race_id, name) values (wave, 'Fixture A') returning id into category;
  insert into public.categories(race_id, name) values (quiet_wave, 'Fixture B') returning id into quiet_category;
  insert into public.riders(organization_id, name, licence_number, birth_year)
    values (club, 'Synthetic rider', 'PRIVATE-FIXTURE', 1990) returning id into rider;
  insert into public.entries(event_id, race_id, category_id, rider_id, bib)
    values (event, wave, category, rider, 101) returning id into entry;
  insert into public.race_starts(race_id, version, gun_ms, source, entered_by) values (wave, 1, 1000, 'radio', official);
  insert into public.crossings(crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms,
      clock_offset_ms, source, state, device_id, operator_id)
    values (crossing, 1, gen_random_uuid(), wave, 101, 5000, 5000, 0, 'manual', 'accepted', phone, official);
  insert into public.result_snapshots(race_id, seq, frozen_by, engine_version, gun_time_version,
      crossings_watermark, rulings_watermark, created_after_official_load, device_evidence, scoring_context)
    values (wave, 1, official, 'road-finish-v1', 1, '{}', '{}', false, '[]', '{"devices":[]}');
  if exists (select from public.result_changes where race_id = wave) then
    raise exception 'A change before the first release was logged';
  end if;

  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', owner)::text, true);
  perform public.set_wave_publication(wave, 1);
  -- Saving the same release again changes nothing.
  perform public.set_wave_publication(wave, 1);
  reset role;
  select * into strict found from public.result_changes where race_id = wave;
  if found.action is distinct from 'released' or found.actor_id is distinct from owner
      or found.before is not null or found.after is distinct from '{"snapshot": 1}'::jsonb then
    raise exception 'The release was not logged: %', found;
  end if;

  -- One change of each kind, with its account and its values before and after.
  insert into public.crossings(crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms,
      clock_offset_ms, source, state, device_id, operator_id, deleted, official_removal_reason)
    values (crossing, 2, gen_random_uuid(), wave, 101, 5000, 5000, 0, 'manual', 'accepted', phone, official, true, 'Wrong rider');
  select * into strict found from public.result_changes where race_id = wave and action = 'crossing';
  if found.actor_id is distinct from official or found.reason is distinct from 'Wrong rider'
      or found.before ->> 'deleted' is distinct from 'false' or found.after ->> 'deleted' is distinct from 'true'
      or found.after ->> 'bib' is distinct from '101' then
    raise exception 'The removed crossing was logged wrongly: %', found;
  end if;

  insert into public.entry_rulings(entry_id, version, client_id, kind, source, made_by, made_at_ms)
    values (entry, 1, gen_random_uuid(), 'dnf', 'judge', official, 6000), (entry, 2, gen_random_uuid(), 'dq', 'judge', official, 7000);
  select * into strict found from public.result_changes where race_id = wave and action = 'ruling' and after ->> 'version' = '2';
  if found.actor_id is distinct from official or found.before ->> 'kind' is distinct from 'dnf'
      or found.after ->> 'kind' is distinct from 'dq' or found.after ->> 'bib' is distinct from '101' then
    raise exception 'The ruling was logged wrongly: %', found;
  end if;

  insert into public.race_starts(race_id, version, gun_ms, source, entered_by) values (wave, 2, 1500, 'radio', official);
  select * into strict found from public.result_changes where race_id = wave and action = 'gun_time';
  if found.before ->> 'gun_ms' is distinct from '1000' or found.after ->> 'gun_ms' is distinct from '1500' then
    raise exception 'The gun time was logged wrongly: %', found;
  end if;

  insert into public.result_snapshots(race_id, seq, frozen_by, engine_version, gun_time_version,
      crossings_watermark, rulings_watermark, created_after_official_load, device_evidence, scoring_context)
    values (wave, 2, official, 'road-finish-v1', 2, '{}', '{}', false, '[]', '{"devices":[]}');
  select * into strict found from public.result_changes where race_id = wave and action = 'approved';
  if found.actor_id is distinct from official or found.before ->> 'snapshot' is distinct from '1'
      or found.after ->> 'snapshot' is distinct from '2' then
    raise exception 'The new approval was logged wrongly: %', found;
  end if;

  update public.riders set name = 'Corrected rider', licence_number = 'OTHER-FIXTURE' where id = rider;
  update public.riders set birth_year = 1991 where id = rider;
  select * into strict found from public.result_changes where race_id = wave and action = 'rider';
  if found.before ->> 'name' is distinct from 'Synthetic rider' or found.after ->> 'name' is distinct from 'Corrected rider' then
    raise exception 'The rider name was logged wrongly: %', found;
  end if;

  set local role authenticated;
  perform public.set_wave_publication(wave, null);
  reset role;
  select * into strict found from public.result_changes where race_id = wave and action = 'withdrawn';
  if found.actor_id is distinct from owner or found.before is distinct from '{"snapshot": 1}'::jsonb or found.after is not null then
    raise exception 'The withdrawal was logged wrongly: %', found;
  end if;

  -- The log continues after a withdrawal. A team change counts, and an update that changes nothing does not.
  update public.entries set team = 'Fixture team' where id = entry;
  update public.entries set team = 'Fixture team' where id = entry;
  select * into strict found from public.result_changes where race_id = wave and action = 'entry';
  if found.before ->> 'team' is not null or found.after ->> 'team' is distinct from 'Fixture team' then
    raise exception 'The entry was logged wrongly: %', found;
  end if;
  if exists (select from public.result_changes where race_id = quiet_wave) then
    raise exception 'A wave that was never released has a change log';
  end if;
  if exists (select from public.result_changes where concat(before, after) like '%-FIXTURE%' or concat(before, after) like '%birth%') then
    raise exception 'Private rider data reached the change log';
  end if;

  select count(*) into logged from public.result_changes where race_id = wave;
  begin
    update public.result_changes set reason = 'Edited' where race_id = wave;
    raise exception 'The change log was edited';
  exception when object_not_in_prerequisite_state then null;
  end;
  begin
    delete from public.result_changes where race_id = wave;
    raise exception 'The change log was deleted';
  exception when object_not_in_prerequisite_state then null;
  end;
  if (select count(*) from public.result_changes where race_id = wave) is distinct from logged
    or has_table_privilege('authenticated', 'public.result_changes', 'select')
    or has_table_privilege('service_role', 'public.result_changes', 'insert') then
    raise exception 'The change log is not protected';
  end if;
end;
$$;

rollback;
