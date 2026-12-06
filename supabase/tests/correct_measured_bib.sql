begin;

do $$
declare
  club uuid;
  event_id uuid;
  wave uuid;
  category uuid;
  rider uuid;
  device uuid := gen_random_uuid();
  official uuid := gen_random_uuid();
  timer uuid := gen_random_uuid();
  crossing uuid := gen_random_uuid();
  write_id uuid := gen_random_uuid();
begin
  insert into auth.users (id) values (official), (timer);
  insert into public.organizations (name) values ('Fixture club') returning id into club;
  insert into public.events (organization_id, name, event_date, venue, timezone, discipline)
    values (club, 'Fixture crit', '2030-04-07', 'Fixture park', 'America/Los_Angeles', 'criterium')
    returning id into event_id;
  insert into public.races (event_id, name, scheduled_start_ms, lap_count)
    values (event_id, 'Fixture wave', 1000, 3) returning id into wave;
  insert into public.categories (race_id, name) values (wave, 'A') returning id into category;
  insert into public.riders (name) values ('Fixture rider') returning id into rider;
  insert into public.entries (event_id, race_id, category_id, rider_id, bib)
    values (event_id, wave, category, rider, 101);
  insert into public.event_staff_assignments (event_id, user_id, role)
    values (event_id, official, 'official'), (event_id, timer, 'timer');
  insert into public.crossings (
    crossing_id, version, client_id, race_id, captured_at_ms, crossed_at_ms, clock_offset_ms, source,
    state, device_id, operator_id, device_seq, unresolved_sprint
  ) values
    (crossing, 1, gen_random_uuid(), wave, 2100, 2000, 100, 'manual', 'accepted', device, timer, 1, false),
    (crossing, 2, gen_random_uuid(), wave, 2100, 2000, 100, 'manual', 'accepted', device, timer, null, true);

  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', timer)::text, true);
  begin
    perform public.correct_measured_bib(wave, crossing, 2, 101, write_id, 'video');
    raise exception 'A timer saved an official bib correction';
  exception when insufficient_privilege then null;
  end;
  perform set_config('request.jwt.claims', json_build_object('sub', official)::text, true);
  begin
    perform public.correct_measured_bib(wave, crossing, 2, 999, write_id, 'video');
    raise exception 'An official used a bib outside the wave';
  exception when invalid_parameter_value then null;
  end;
  if public.correct_measured_bib(wave, crossing, 2, 101, write_id, 'video') is distinct from write_id then
    raise exception 'The correction did not return its write ID';
  end if;
  if public.correct_measured_bib(wave, crossing, 2, 101, write_id, 'video') is distinct from write_id then
    raise exception 'An identical retry failed';
  end if;
  begin
    perform public.correct_measured_bib(wave, crossing, 2, 101, write_id, 'judge');
    raise exception 'An official changed the evidence on retry';
  exception when unique_violation then null;
  end;
  begin
    perform public.correct_measured_bib(wave, crossing, 2, 101, gen_random_uuid(), 'video');
    raise exception 'A stale edit replaced the correction';
  exception when sqlstate 'P0015' then null;
  end;

  reset role;
  if not exists (select from public.crossings where crossing_id = crossing and version = 1
    and bib is null and operator_id = timer and device_seq = 1 and not unresolved_sprint) then
    raise exception 'The first capture no longer matches what the timer saved';
  end if;
  if not exists (select from public.crossings where crossing_id = crossing and version = 3
    and crossed_at_ms = 2000 and captured_at_ms = 2100 and clock_offset_ms = 100
    and device_id = device and device_seq is null and bib = 101 and not unresolved_sprint
    and operator_id = official and bib_correction_evidence = 'video') then
    raise exception 'The correction must preserve the measured time and original device';
  end if;
end
$$;

rollback;
