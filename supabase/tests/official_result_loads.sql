begin;

do $$
declare
  club uuid;
  event uuid;
  wave uuid;
  category uuid;
  rider uuid;
  official uuid := gen_random_uuid();
begin
  insert into public.organizations (name) values ('Fixture Club') returning id into club;
  insert into public.events (organization_id, name, event_date, venue, timezone, discipline)
    values (club, 'Fixture Criterium', '2030-04-07', 'Fixture Park', 'America/Los_Angeles', 'criterium')
    returning id into event;
  insert into public.races (event_id, name, scheduled_start_ms, lap_count)
    values (event, 'Fixture wave', 1000, 3) returning id into wave;
  insert into public.categories (race_id, name) values (wave, 'A') returning id into category;
  insert into public.riders (name) values ('Fixture rider') returning id into rider;
  insert into public.entries (event_id, race_id, category_id, rider_id, bib)
    values (event, wave, category, rider, 101);
  insert into public.race_starts (race_id, version, gun_ms, source, entered_by)
    values (wave, 1, 1100, 'radio', official);

  begin
    insert into public.official_result_loads (race_id, seq, snapshot_seq, loaded_by, rows)
      values (wave, 1, 1, official, '[{"bib":101,"status":"OK","place":1}]');
    raise exception 'Allowed official results before a freeze';
  exception when check_violation then null;
  end;

  insert into public.result_snapshots (
    race_id, seq, frozen_by, engine_version, gun_time_version, crossings_watermark,
    rulings_watermark, created_after_official_load, device_evidence
  ) values
    (wave, 1, official, 'fixture-engine', 1, '{}', '{}', true, '[]');

  update public.entries set bib = 202 where race_id = wave;
  begin
    insert into public.official_result_loads (race_id, seq, snapshot_seq, loaded_by, rows)
      values (wave, 1, 1, official, '[{"bib":202,"status":"OK"},{"bib":202,"status":"OK"}]');
    raise exception 'Allowed a live-only bib into the frozen roster comparison';
  exception when check_violation then null;
  end;

  begin
    insert into public.official_result_loads (race_id, seq, snapshot_seq, loaded_by, rows)
      values (wave, 1, 1, official, '[{"bib":101,"status":"OK"},{"bib":101,"status":"OK"}]');
    raise exception 'Allowed duplicate official rows';
  exception when check_violation then null;
  end;

  insert into public.official_result_loads (race_id, seq, snapshot_seq, loaded_by, rows)
    values (wave, 1, 1, official, '[{"bib":101,"status":"OK","place":1,"name":"Fixture rider"}]');
  if not exists (
    select from public.official_result_loads
    where race_id = wave and seq = 1 and rows @> '[{"bib":101,"status":"OK","place":1}]'
      and not (rows -> 0 ? 'name')
  ) then
    raise exception 'Expected normalized results matched to the frozen roster';
  end if;

  insert into public.result_snapshots (
    race_id, seq, frozen_by, engine_version, gun_time_version, crossings_watermark,
    rulings_watermark, created_after_official_load, device_evidence
  ) values (wave, 2, official, 'fixture-engine', 1, '{}', '{}', false, '[]');
  if not (select created_after_official_load from public.result_snapshots where race_id = wave and seq = 2) then
    raise exception 'The database must mark a snapshot made after official results were loaded';
  end if;
  begin
    insert into public.official_result_loads (race_id, seq, snapshot_seq, loaded_by, rows)
      values (wave, 2, 2, official, '[{"bib":202,"status":"OK","place":1}]');
    raise exception 'Allowed an import against a snapshot created after official load';
  exception when check_violation then null;
  end;

  begin
    delete from public.official_result_loads;
    raise exception 'Allowed removal of an official result load';
  exception when object_not_in_prerequisite_state then null;
  end;
end
$$;

rollback;
