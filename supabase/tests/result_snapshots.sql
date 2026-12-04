begin;

do $$
declare
  club uuid;
  event uuid;
  wave uuid;
  later_wave uuid;
  category uuid;
  later_category uuid;
  rider uuid;
  raced_entry uuid;
  official uuid := gen_random_uuid();
  other_confirmation uuid;
  original_roster jsonb;
begin
  insert into public.organizations (name) values ('Fixture Club') returning id into club;
  insert into public.events (organization_id, name, event_date, venue, timezone, discipline)
    values (club, 'Fixture Criterium', '2030-04-07', 'Fixture Park', 'America/Los_Angeles', 'criterium')
    returning id into event;
  insert into public.races (event_id, name, scheduled_start_ms, lap_count)
    values (event, 'First wave', 1000, 3) returning id into wave;
  insert into public.races (event_id, name, scheduled_start_ms, lap_count)
    values (event, 'Later wave', 5000, 3) returning id into later_wave;
  insert into public.categories (race_id, name) values (wave, 'A') returning id into category;
  insert into public.categories (race_id, name) values (later_wave, 'B') returning id into later_category;
  insert into public.riders (name) values ('Fixture Rider') returning id into rider;
  insert into public.entries (event_id, race_id, category_id, rider_id, bib)
    values (event, wave, category, rider, 101) returning id into raced_entry;
  insert into public.entries (event_id, race_id, category_id, rider_id, bib)
    values (event, later_wave, later_category, rider, 201);
  insert into public.race_starts (race_id, version, gun_ms, source, entered_by)
    values (wave, 1, 1100, 'radio', official);
  insert into public.race_confirmations (race_id, observer_name, confirmed_by, ruling_watermark)
    values (later_wave, 'Fixture Observer', official, '{}') returning id into other_confirmation;

  begin
    insert into public.result_snapshots (
      race_id, seq, frozen_by, engine_version, gun_time_version, crossings_watermark,
      rulings_watermark, confirmation_id, created_after_official_load, device_evidence
    ) values (wave, 1, official, 'fixture-engine', 1, '{}', '{}', other_confirmation, false, '[]');
    raise exception 'Allowed a confirmation from a different wave';
  exception when check_violation then null;
  end;

  insert into public.result_snapshots (
    race_id, seq, frozen_by, engine_version, gun_time_version, crossings_watermark,
    rulings_watermark, created_after_official_load, device_evidence, scoring_roster
  ) values (wave, 1, official, 'fixture-engine', 1, '{}', '{}', false, '[]', '{"forged": true}');

  original_roster := jsonb_build_array(jsonb_build_object(
    'entry_id', raced_entry, 'rider_id', rider, 'category_id', category, 'bib', 101
  ));
  update public.entries set bib = 102 where id = raced_entry;

  insert into public.result_snapshots (
    race_id, seq, frozen_by, engine_version, gun_time_version, crossings_watermark,
    rulings_watermark, created_after_official_load, device_evidence
  ) values (wave, 2, official, 'fixture-engine', 1, '{}', '{}', false, '[]');

  if (select scoring_roster from public.result_snapshots where race_id = wave and seq = 1)
      is distinct from original_roster
    or (select scoring_roster from public.result_snapshots where race_id = wave and seq = 2)
      is distinct from jsonb_set(original_roster, '{0,bib}', '102') then
    raise exception 'Each snapshot must preserve its own wave roster';
  end if;

  begin
    update public.result_snapshots set scoring_roster = '[]';
    raise exception 'Allowed updating a snapshot';
  exception when object_not_in_prerequisite_state then null;
  end;
  begin
    delete from public.result_snapshots;
    raise exception 'Allowed deleting a snapshot';
  exception when object_not_in_prerequisite_state then null;
  end;
  begin
    truncate public.result_snapshots cascade;
    raise exception 'Allowed truncating snapshot history';
  exception when object_not_in_prerequisite_state then null;
  end;

  if exists (
    select from (values ('anon'), ('authenticated'), ('service_role')) as roles(role_name)
    where has_table_privilege(role_name, 'public.result_snapshots', 'select,insert,update,delete,truncate')
  ) then
    raise exception 'API roles must not have direct access to snapshots';
  end if;
end
$$;

rollback;
