begin;

do $$
declare
  club uuid;
  event_id uuid;
  race uuid;
  category uuid;
  rider uuid;
  device uuid := gen_random_uuid();
  official uuid := gen_random_uuid();
  timer uuid := gen_random_uuid();
  anchor uuid := gen_random_uuid();
begin
  insert into auth.users (id) values (official), (timer);
  insert into public.organizations (name) values ('Fixture Club') returning id into club;
  insert into public.events (organization_id, name, event_date, venue, timezone, discipline)
  values (club, 'Fixture Criterium', '2030-04-07', 'Fixture Park', 'America/Los_Angeles', 'criterium')
  returning id into event_id;
  insert into public.event_staff_assignments (event_id, user_id, role)
    values (event_id, official, 'official'), (event_id, timer, 'timer');
  insert into public.races (event_id, name, scheduled_start_ms, lap_count)
    values (event_id, 'Fixture wave', 1000, 3) returning id into race;
  insert into public.categories (race_id, name) values (race, 'Fixture category') returning id into category;
  insert into public.riders (name) values ('Fixture rider') returning id into rider;
  insert into public.entries (event_id, race_id, category_id, rider_id, bib)
    values (event_id, race, category, rider, 102);
  insert into public.crossings (
    crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms,
    clock_offset_ms, source, state, device_id, operator_id
  ) values (anchor, 1, gen_random_uuid(), race, 103, 2000, 2000, 0, 'manual', 'accepted', device, timer);

  perform set_config('fixture.place_wave', race::text, true);
  perform set_config('fixture.place_anchor', anchor::text, true);
  perform set_config('fixture.place_official', official::text, true);
  perform set_config('fixture.place_timer', timer::text, true);
  perform set_config('fixture.place_write', gen_random_uuid()::text, true);
end
$$;

set local role authenticated;

do $$
declare
  wave uuid := current_setting('fixture.place_wave')::uuid;
  anchor uuid := current_setting('fixture.place_anchor')::uuid;
  write_id uuid := current_setting('fixture.place_write')::uuid;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', current_setting('fixture.place_timer'))::text, true);
  begin
    perform public.record_unmeasured_place(wave, write_id, 102, anchor, 1, 'video');
    raise exception 'A timer recorded an official placement';
  exception when insufficient_privilege then null;
  end;

  perform set_config('request.jwt.claims', json_build_object('sub', current_setting('fixture.place_official'))::text, true);
  begin
    perform public.record_unmeasured_place(wave, write_id, 102, anchor, 2, 'video');
    raise exception 'An invalid anchor version was accepted';
  exception when invalid_parameter_value then null;
  end;

  if public.record_unmeasured_place(wave, write_id, 102, anchor, 1, 'video') <> write_id
    or public.record_unmeasured_place(wave, write_id, 102, anchor, 1, 'video') <> write_id then
    raise exception 'The placement and retry must return the same ID';
  end if;
  begin
    perform public.record_unmeasured_place(wave, write_id, 102, anchor, 1, 'judge');
    raise exception 'A retry with different evidence was accepted';
  exception when unique_violation then null;
  end;
end
$$;

reset role;

do $$
begin
  if not exists (
    select from public.crossings
    where crossing_id = current_setting('fixture.place_write')::uuid
      and bib = 102 and crossed_at_ms is null and device_seq is null and placement_evidence = 'video'
      and operator_id = current_setting('fixture.place_official')::uuid
      and insert_before_crossing_id = current_setting('fixture.place_anchor')::uuid
      and insert_before_version = 1
  ) then
    raise exception 'Expected an unmeasured placement with evidence and a measured anchor';
  end if;
end
$$;

rollback;
