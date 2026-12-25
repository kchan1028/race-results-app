begin;

do $$
declare
  club uuid;
  series uuid;
  early uuid;
  late uuid;
  early_wave uuid;
  late_wave uuid;
  category uuid;
  rider uuid;
  official uuid := gen_random_uuid();
  found jsonb;
begin
  insert into auth.users(id) values (official);
  insert into public.organizations(name) values ('Synthetic series club') returning id into club;
  insert into public.events(organization_id, name, event_date, venue, timezone, discipline)
    values (club, 'Late race', '2030-05-06', 'Fixture park', 'UTC', 'road') returning id into late;
  insert into public.events(organization_id, name, event_date, venue, timezone, discipline)
    values (club, 'Early race', '2030-04-06', 'Fixture park', 'UTC', 'road') returning id into early;
  insert into public.races(event_id, name, scheduled_start_ms, lap_count) values (early, 'Early wave', 0, 3) returning id into early_wave;
  insert into public.races(event_id, name, scheduled_start_ms, lap_count) values (late, 'Late wave', 0, 3) returning id into late_wave;
  insert into public.categories(race_id, name) values (early_wave, 'Fixture A') returning id into category;
  insert into public.riders(organization_id, name, licence_number, birth_year)
    values (club, 'Synthetic rider', 'PRIVATE-FIXTURE', 1990) returning id into rider;
  insert into public.entries(event_id, race_id, category_id, rider_id, bib, team)
    values (early, early_wave, category, rider, 101, 'Fixture team');
  insert into public.race_starts(race_id, version, gun_ms, source, entered_by)
    values (early_wave, 1, 1100, 'radio', official);
  insert into public.result_snapshots(
    race_id, seq, frozen_by, engine_version, gun_time_version,
    crossings_watermark, rulings_watermark, created_after_official_load, device_evidence, scoring_context
  ) values (early_wave, 1, official, 'road-finish-v1', 1, '{}', '{}', false, '[]', '{"devices":[]}');
  insert into public.series(organization_id, name) values (club, 'Synthetic series') returning id into series;
  insert into public.series_points values (series, 2, 17), (series, 1, 20);
  insert into public.series_tie_breaks values (series, 2, 'best last result'), (series, 1, 'most wins');
  insert into public.series_events values (late, series, club, 2), (early, series, club, 1);

  if has_function_privilege('anon', 'timing_private.read_public_series(uuid)', 'execute')
    or has_function_privilege('authenticated', 'timing_private.read_public_series(uuid)', 'execute')
    or has_function_privilege('service_role', 'timing_private.read_public_series(uuid)', 'execute') then
    raise exception 'Only the server may read a series';
  end if;

  if timing_private.read_public_series(series) is not null then
    raise exception 'A series with only draft events was returned';
  end if;

  update public.events set published = true where id in (early, late);
  set local role race_freeze_executor;
  found := timing_private.read_public_series(series);
  reset role;
  if found ->> 'club' is distinct from 'Synthetic series club'
      or found -> 'points' is distinct from '[{"place": 1, "points": 20}, {"place": 2, "points": 17}]'::jsonb
      or found -> 'tie_breaks' is distinct from '["most wins", "best last result"]'::jsonb
      or found #>> '{events,0,name}' is distinct from 'Early race'
      or found #>> '{events,1,points_multiplier}' is distinct from '2'
      or found #> '{events,0,waves}' is distinct from '[]'::jsonb then
    raise exception 'The series rules or event order are wrong, or an unreleased result was returned: %', found;
  end if;

  if timing_private.read_public_event(early) -> 'series' is distinct from
      jsonb_build_object('id', series, 'name', 'Synthetic series') then
    raise exception 'The public event does not name its series';
  end if;

  update public.races set published_snapshot_seq = 1 where id = early_wave;
  found := timing_private.read_public_series(series);
  if found #> '{events,0,waves,0,snapshot}' is distinct from timing_private.frozen_wave_payload(early_wave, 1)
      or found #>> '{events,0,waves,0,categories,0,name}' is distinct from 'Fixture A'
      or found #> '{events,0,waves,0,riders}' is distinct from jsonb_build_array(jsonb_build_object(
        'bib', 101, 'rider_id', rider, 'name', 'Synthetic rider', 'team', 'Fixture team'))
      or found::text like '%PRIVATE-FIXTURE%' then
    raise exception 'The released result is wrong or exposes private rider data: %', found;
  end if;

  update public.riders set hide_from_public_results = true where id = rider;
  found := timing_private.read_public_series(series);
  if found #> '{events,0,waves,0,riders}' is distinct from jsonb_build_array(jsonb_build_object(
      'bib', 101, 'rider_id', rider, 'name', null, 'team', null)) then
    raise exception 'A hidden rider was named or dropped from the scoring: %', found;
  end if;

  update public.events set public_visibility = false where id = early;
  found := timing_private.read_public_series(series);
  if jsonb_array_length(found -> 'events') <> 1 or found #>> '{events,0,name}' is distinct from 'Late race' then
    raise exception 'A private event counted toward the public series: %', found;
  end if;
  update public.events set published = false where id = late;
  if timing_private.read_public_series(series) is not null
      or timing_private.read_public_series(gen_random_uuid()) is not null then
    raise exception 'A series without a public event must read like an unknown one';
  end if;
end;
$$;

rollback;
