begin;

-- Requires exactly one logged change of this kind whose account and values match.
create function pg_temp.expect_logged(wave uuid, kind text, actor uuid, before_part jsonb, after_part jsonb)
returns void
language plpgsql
as $$
begin
  if (select count(*) from public.result_changes as change where change.race_id = wave and change.action = kind
      and change.actor_id is not distinct from actor
      and case when before_part is null then change.before is null else change.before @> before_part end
      and case when after_part is null then change.after is null else change.after @> after_part end) is distinct from 1::bigint then
    raise exception 'The % change was not logged correctly: %', kind, (
      select jsonb_agg(change) from public.result_changes as change where change.race_id = wave and change.action = kind);
  end if;
end;
$$;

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
  mover uuid;
  moved_entry uuid;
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
  insert into public.entries(event_id, race_id, category_id, rider_id, bib) values (event, wave, category, rider, 101) returning id into entry;
  insert into public.riders(organization_id, name) values (club, 'Moving rider') returning id into mover;
  insert into public.entries(event_id, race_id, category_id, rider_id, bib) values (event, wave, category, mover, 102) returning id into moved_entry;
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
  perform pg_temp.expect_logged(wave, 'released', owner, null, '{"snapshot": 1}');

  -- One change of each kind, with its account and its values before and after.
  insert into public.crossings(crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms,
      clock_offset_ms, source, state, device_id, operator_id, deleted, official_removal_reason)
    values (crossing, 2, gen_random_uuid(), wave, 101, 5000, 5000, 0, 'manual', 'accepted', phone, official, true, 'Wrong rider');
  perform pg_temp.expect_logged(wave, 'crossing', official, '{"deleted": false}', '{"deleted": true, "bib": 101}');
  assert exists (select from public.result_changes where race_id = wave and reason = 'Wrong rider'), 'The reason was not logged';

  insert into public.entry_rulings(entry_id, version, client_id, kind, source, made_by, made_at_ms)
    values (entry, 1, gen_random_uuid(), 'dnf', 'judge', official, 6000), (entry, 2, gen_random_uuid(), 'dq', 'judge', official, 7000);
  perform pg_temp.expect_logged(wave, 'ruling', official, '{"kind": "dnf"}', jsonb_build_object('entry', entry, 'kind', 'dq', 'bib', 101));

  insert into public.race_starts(race_id, version, gun_ms, source, entered_by) values (wave, 2, 1500, 'radio', official);
  perform pg_temp.expect_logged(wave, 'gun_time', official, '{"gun_ms": 1000}', '{"gun_ms": 1500}');

  insert into public.result_snapshots(race_id, seq, frozen_by, engine_version, gun_time_version,
      crossings_watermark, rulings_watermark, created_after_official_load, device_evidence, scoring_context)
    values (wave, 2, official, 'road-finish-v1', 2, '{}', '{}', false, '[]', '{"devices":[]}');
  perform pg_temp.expect_logged(wave, 'approved', official, '{"snapshot": 1}', '{"snapshot": 2}');

  update public.riders set name = 'Corrected rider', licence_number = 'OTHER-FIXTURE' where id = rider;
  update public.riders set birth_year = 1991 where id = rider;
  perform pg_temp.expect_logged(wave, 'rider', owner, '{"name": "Synthetic rider"}', '{"name": "Corrected rider"}');

  perform public.set_wave_publication(wave, null);
  perform pg_temp.expect_logged(wave, 'withdrawn', owner, '{"snapshot": 1}', null);

  -- The log continues after a withdrawal. A team change counts, and an update that changes nothing does not.
  update public.entries set team = 'Fixture team' where id = entry;
  update public.entries set team = 'Fixture team' where id = entry;
  perform pg_temp.expect_logged(wave, 'entry', owner, '{"team": null}', '{"team": "Fixture team"}');
  if exists (select from public.result_changes where race_id = quiet_wave) then
    raise exception 'A wave that was never released has a change log';
  end if;
  -- A rider who moved wave and changed bib can still appear in the withdrawn results if they are released again.
  update public.entries set bib = 104 where id = moved_entry;
  insert into public.result_snapshots(race_id, seq, frozen_by, engine_version, gun_time_version,
      crossings_watermark, rulings_watermark, created_after_official_load, device_evidence)
    values (wave, 3, official, 'road-finish-v1', 2, '{}', '{}', false, '[]');
  update public.entries set race_id = quiet_wave, category_id = quiet_category where id = moved_entry;
  update public.entries set team = 'Moved team', bib = 103 where id = moved_entry;
  update public.riders set hide_from_public_results = true where id = mover;
  perform pg_temp.expect_logged(wave, 'entry', owner, '{"bib": 104, "team": null}', '{"team": "Moved team"}');
  perform pg_temp.expect_logged(wave, 'rider', owner, '{"bib": 102, "hidden": false}', '{"hidden": true}');
  if exists (select from public.result_changes where concat(before, after) like '%-FIXTURE%' or concat(before, after) like '%birth%') then
    raise exception 'Private rider data reached the change log';
  end if;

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
  if has_table_privilege('authenticated', 'public.result_changes', 'select')
    or has_table_privilege('service_role', 'public.result_changes', 'insert') then
    raise exception 'The change log is not protected';
  end if;
end;
$$;

rollback;
