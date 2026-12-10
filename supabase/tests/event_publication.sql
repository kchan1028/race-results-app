begin;

do $$
declare
  club uuid;
  event uuid;
  other_event uuid;
  wave uuid;
  category uuid;
  rider uuid;
  owner uuid := gen_random_uuid();
  timer uuid := gen_random_uuid();
  public_result jsonb;
begin
  insert into auth.users(id) values (owner), (timer);
  insert into public.organizations(name) values ('Synthetic publication club') returning id into club;
  insert into public.organization_organizers values (club, owner);
  insert into public.events(organization_id, name, event_date, venue, timezone, discipline)
    values (club, 'Synthetic ridge race', '2030-04-06', 'Fixture park', 'UTC', 'road') returning id into event;
  insert into public.events(organization_id, name, event_date, venue, timezone, discipline)
    values (club, 'Synthetic other race', '2030-04-06', 'Fixture park', 'UTC', 'road') returning id into other_event;
  insert into public.event_staff_assignments values (event, timer, 'timer');
  insert into public.races(event_id, name, scheduled_start_ms, lap_count)
    values (event, 'Fixture wave', 0, 3) returning id into wave;
  insert into public.categories(race_id, name) values (wave, 'Fixture A') returning id into category;
  insert into public.riders(organization_id, name, licence_number, birth_year)
    values (club, 'Synthetic rider', 'PRIVATE-FIXTURE', 1990) returning id into rider;
  insert into public.entries(event_id, race_id, category_id, rider_id, bib)
    values (event, wave, category, rider, 101);
  insert into public.race_starts(race_id, version, gun_ms, source, entered_by)
    values (wave, 1, 1100, 'radio', owner);
  insert into public.result_snapshots(
    race_id, seq, frozen_by, engine_version, gun_time_version,
    crossings_watermark, rulings_watermark, created_after_official_load, device_evidence, scoring_context
  ) values (wave, 1, owner, 'road-finish-v1', 1, '{}', '{}', false, '[]', '{"devices":[]}');

  if not (select public_visibility and not published from public.events where id = event)
      or timing_private.read_public_event(event) is not null then
    raise exception 'New events must default to Public and remain hidden as drafts';
  end if;
  if has_function_privilege('anon', 'timing_private.read_public_result(uuid,uuid)', 'execute')
    or has_function_privilege('authenticated', 'timing_private.frozen_wave_payload(uuid,integer)', 'execute')
    or has_function_privilege('race_freeze_executor', 'timing_private.frozen_wave_payload(uuid,integer)', 'execute') then
    raise exception 'Private snapshot data must require its checked server function';
  end if;

  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', timer)::text, true);
  if exists (select from public.list_my_event_publication()) then
    raise exception 'A timer cannot manage event publication';
  end if;
  begin
    perform public.set_event_publication(event, true, true);
    raise exception 'A timer published an event';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.set_wave_publication(wave, 1);
    raise exception 'A timer published a result';
  exception when insufficient_privilege then null;
  end;

  perform set_config('request.jwt.claims', json_build_object('sub', owner)::text, true);
  perform public.set_event_publication(event, true, true);
  begin
    perform public.set_wave_publication(wave, 2);
    raise exception 'A wave released a snapshot that does not exist';
  exception when foreign_key_violation then null;
  end;
  reset role;
  set local role race_freeze_executor;
  if (select count(*) from timing_private.list_public_events('fixture park', 2030, 'road', 0)) <> 1
      or (select count(*) from timing_private.list_public_events('SYNTHETIC PUBLICATION CLUB', 2030, 'road', 0)) <> 1
      or exists (select from timing_private.list_public_events('ridge', 2029, 'road', 0))
      or exists (select from timing_private.list_public_events('ridge', 2030, 'criterium', 0))
      or timing_private.read_public_event(event) ->> 'name' is distinct from 'Synthetic ridge race'
      or timing_private.read_public_result(event, wave) is not null then
    raise exception 'A publicly listed event exposed an unreleased result';
  end if;
  reset role;

  set local role authenticated;
  perform public.set_wave_publication(wave, 1);
  reset role;
  set local role race_freeze_executor;
  public_result := timing_private.read_public_result(event, wave);
  if public_result #>> '{roster,0,name}' is distinct from 'Synthetic rider'
      or public_result::text like '%PRIVATE-FIXTURE%'
      or timing_private.read_public_result(other_event, wave) is not null then
    raise exception 'Result roster projection or event isolation failed';
  end if;
  reset role;

  update public.riders set hide_from_public_results = true where id = rider;
  if timing_private.read_public_result(event, wave) -> 'roster' is distinct from '[]'::jsonb then
    raise exception 'A rider excluded from public results was returned';
  end if;
  set local role authenticated;
  perform public.set_event_publication(event, false, true);
  reset role;
  set local role race_freeze_executor;
  if timing_private.read_public_event(event) is not null
      or timing_private.read_public_result(event, wave) is not null
      or exists (select from timing_private.list_public_events('synthetic ridge race', null, null, 0)) then
    raise exception 'A private event or its results remained visible';
  end if;
  reset role;
end;
$$;

rollback;
