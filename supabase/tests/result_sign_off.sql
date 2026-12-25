begin;

-- Sign-off runs at read committed. Approvals need serializable, so this saves the snapshot as an approval does.
create function pg_temp.approve(wave uuid, official uuid)
returns integer
language sql
as $$
  select timing_private.write_snapshot(wave, official, 'road-finish-v1', timing_private.freeze_view(wave, official), 'official');
$$;

-- Runs one statement and requires the given error code.
create function pg_temp.refused(statement text, code text, label text)
returns void
language plpgsql
as $$
begin
  begin
    execute statement;
  exception when others then
    if sqlstate = code then return; end if;
    raise exception '% failed with % instead of %: %', label, sqlstate, code, sqlerrm;
  end;
  raise exception '% was allowed', label;
end;
$$;

do $$
declare
  club uuid;
  event uuid;
  wave uuid;
  category uuid;
  rider uuid;
  other_wave uuid;
  other_category uuid;
  moved_rider uuid;
  moved_entry uuid;
  entry uuid;
  crossing uuid := gen_random_uuid();
  phone uuid := gen_random_uuid();
  owner uuid := gen_random_uuid();
  official uuid := gen_random_uuid();
  timer uuid := gen_random_uuid();
  view jsonb;
begin
  insert into auth.users(id) values (owner), (official), (timer);
  insert into public.organizations(name) values ('Sign-off club') returning id into club;
  insert into public.organization_organizers values (club, owner);
  insert into public.events(organization_id, name, event_date, venue, timezone, discipline)
    values (club, 'Sign-off race', '2030-04-06', 'Fixture park', 'UTC', 'road') returning id into event;
  insert into public.event_staff_assignments(event_id, user_id, role) values (event, official, 'official'), (event, timer, 'timer');
  insert into public.races(event_id, name, scheduled_start_ms, lap_count) values (event, 'Signed wave', 0, 1) returning id into wave;
  insert into public.categories(race_id, name) values (wave, 'Fixture A') returning id into category;
  insert into public.riders(organization_id, name) values (club, 'Synthetic rider') returning id into rider;
  insert into public.entries(event_id, race_id, category_id, rider_id, bib) values (event, wave, category, rider, 101) returning id into entry;
  insert into public.races(event_id, name, scheduled_start_ms, lap_count) values (event, 'Other wave', 1000, 1) returning id into other_wave;
  insert into public.categories(race_id, name) values (other_wave, 'Fixture B') returning id into other_category;
  insert into public.riders(organization_id, name) values (club, 'Moving rider') returning id into moved_rider;
  insert into public.entries(event_id, race_id, category_id, rider_id, bib) values (event, wave, category, moved_rider, 102) returning id into moved_entry;
  insert into public.race_devices(race_id, device_id, role, active_from_ms) values (wave, phone, 'primary', 0);
  insert into public.race_starts(race_id, version, gun_ms, source, entered_by) values (wave, 1, 1000, 'radio', official);
  insert into public.crossings(crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms,
      clock_offset_ms, source, state, device_id, operator_id)
    values (crossing, 1, gen_random_uuid(), wave, 101, 5000, 5000, 0, 'manual', 'accepted', phone, timer);
  perform pg_temp.approve(wave, official);

  -- Only the event's official may sign off, reopen or read the sign-off.
  perform set_config('request.jwt.claims', json_build_object('sub', official)::text, true);
  perform pg_temp.refused(format('select public.sign_off_wave(%L, 1, 0)', wave), '55000', 'Signing unreleased results');
  perform set_config('request.jwt.claims', json_build_object('sub', owner)::text, true);
  perform public.set_wave_publication(wave, 1);
  perform pg_temp.refused(format('select public.sign_off_wave(%L, 1, 0)', wave), '42501', 'Signing as the organizer');
  perform set_config('request.jwt.claims', json_build_object('sub', timer)::text, true);
  perform pg_temp.refused(format('select public.sign_off_wave(%L, 1, 0)', wave), '42501', 'Signing as a timer');
  perform pg_temp.refused(format('select public.load_wave_sign_off(%L)', wave), '42501', 'Reading as a timer');

  -- Timing that arrives after the approval must be approved and released before anyone signs.
  perform set_config('request.jwt.claims', json_build_object('sub', official)::text, true);
  if (public.load_wave_sign_off(wave) ->> 'current')::boolean is not true then
    raise exception 'Unchanged released results should be ready to sign';
  end if;
  insert into public.crossings(crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms,
      clock_offset_ms, source, state, device_id, operator_id)
    values (crossing, 2, gen_random_uuid(), wave, 101, 5000, 5100, 0, 'manual', 'accepted', phone, timer);
  perform pg_temp.refused(format('select public.sign_off_wave(%L, 1, 0)', wave), 'P0015', 'Signing outdated results');
  perform pg_temp.approve(wave, official);
  perform pg_temp.refused(format('select public.sign_off_wave(%L, 2, 0)', wave), 'P0015', 'Signing a snapshot nobody released');
  perform pg_temp.refused(format('select public.sign_off_wave(%L, 1, 0)', wave), 'P0015', 'Signing an older release');
  perform set_config('request.jwt.claims', json_build_object('sub', owner)::text, true);
  perform public.set_wave_publication(wave, 2);

  perform set_config('request.jwt.claims', json_build_object('sub', official)::text, true);
  perform public.sign_off_wave(wave, 2, 0);
  perform public.sign_off_wave(wave, 2, 0);
  view := public.load_wave_sign_off(wave);
  if (view ->> 'official')::integer is distinct from 2 or view #>> '{changes,0,action}' is distinct from 'signed_off'
    or view #>> '{changes,0,mine}' is distinct from 'true' or view #>> '{changes,1,action}' is distinct from 'released'
    or view -> 'categories' is distinct from '[{"name": "Fixture A", "bibs": [101, 102]}]'::jsonb
    or view #>> '{changes,1,mine}' is distinct from 'false' or view::text like '%' || owner || '%' then
    raise exception 'The sign-off was recorded wrongly: %', view;
  end if;

  -- A signed pilot result stays provisional in public. After the pilot it reads as official.
  update public.events set published = true where id = event;
  if timing_private.read_public_event(event) #> '{waves,0,official}' is distinct from 'false'::jsonb then
    raise exception 'A pilot result was labelled official';
  end if;
  update public.events set pilot = false where id = event;
  if timing_private.read_public_event(event) #> '{waves,0,official}' is distinct from 'true'::jsonb
    or timing_private.read_public_event(event) #> '{waves,1,official}' is distinct from 'false'::jsonb then
    raise exception 'The official label does not match the sign-off';
  end if;

  -- Everything that could change the signed results is refused.
  perform pg_temp.refused(format('insert into public.entry_rulings(entry_id, version, client_id, kind, source, made_by, made_at_ms)
    values (%L, 1, gen_random_uuid(), ''dnf'', ''judge'', %L, 1)', entry, official), 'P0017', 'A ruling after sign-off');
  perform pg_temp.refused(format('select public.remove_official_crossing(%L, %L, 2, gen_random_uuid(), ''Wrong rider'')', wave, crossing),
    'P0017', 'Removing a crossing after sign-off');
  perform pg_temp.refused(format('insert into public.race_starts(race_id, version, gun_ms, source, entered_by)
    values (%L, 2, 1500, ''radio'', %L)', wave, official), 'P0017', 'A gun time after sign-off');
  perform pg_temp.refused(format('select pg_temp.approve(%L, %L)', wave, official), 'P0017', 'An approval after sign-off');
  perform pg_temp.refused(format('update public.entries set team = ''Changed'' where id = %L', entry), 'P0017', 'A roster change after sign-off');
  perform pg_temp.refused(format('delete from public.entries where id = %L', entry), 'P0017', 'A roster removal after sign-off');
  perform pg_temp.refused(format('update public.riders set name = ''Changed'' where id = %L', rider), 'P0017', 'A name change after sign-off');
  -- A delayed copy of an earlier reopen request can't undo a newer sign-off of the same snapshot.
  perform public.reopen_wave(wave, 1, 'Recheck');
  perform public.sign_off_wave(wave, 2, 2);
  perform pg_temp.refused(format('select public.reopen_wave(%L, 1, ''Recheck'')', wave), 'P0015', 'A delayed reopen request');
  perform set_config('request.jwt.claims', json_build_object('sub', owner)::text, true);
  perform pg_temp.refused(format('select public.set_wave_publication(%L, null)', wave), 'P0017', 'Withdrawing signed results');
  perform pg_temp.refused(format('select public.set_wave_publication(%L, 1)', wave), 'P0017', 'Releasing an older snapshot after sign-off');
  -- An unchanged row in a repeated import is not a change, and a rider can always be hidden.
  update public.entries set team = team where id = entry;
  update public.riders set hide_from_public_results = true where id = rider;
  -- A late phone report is kept and reported. It never changes the signed snapshot.
  insert into public.crossings(crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms,
      clock_offset_ms, source, state, device_id, operator_id)
    values (gen_random_uuid(), 1, gen_random_uuid(), wave, 101, 9000, 9000, 0, 'manual', 'accepted', phone, timer);

  perform set_config('request.jwt.claims', json_build_object('sub', official)::text, true);
  view := public.load_wave_sign_off(wave);
  if (view ->> 'official')::integer is distinct from 2 or (view ->> 'current')::boolean is not false then
    raise exception 'Late timing changed the signed result or was not reported: %', view;
  end if;

  -- Reopening needs a reason, keeps the results released, and unlocks the wave.
  perform pg_temp.refused(format('select public.reopen_wave(%L, 3, E'' \t\n'')', wave), '22023', 'Reopening without a reason');
  perform pg_temp.refused(format('select public.reopen_wave(%L, 2, ''Late protest'')', wave), 'P0015', 'Reopening another sign-off');
  perform public.reopen_wave(wave, 3, ' Late protest ');
  perform pg_temp.refused(format('select public.sign_off_wave(%L, 2, 0)', wave), 'P0015', 'A delayed sign-off request');
  perform pg_temp.refused(format('select public.reopen_wave(%L, 3, ''Late protest'')', wave), 'P0015', 'Reopening twice');
  view := public.load_wave_sign_off(wave);
  if view ->> 'official' is not null or (view ->> 'released')::integer is distinct from 2
    or view #>> '{changes,0,action}' is distinct from 'reopened' or view #>> '{changes,0,reason}' is distinct from 'Late protest' then
    raise exception 'The reopened wave is wrong: %', view;
  end if;
  if timing_private.read_public_event(event) #> '{waves,0,official}' is distinct from 'false'::jsonb then
    raise exception 'A reopened result is still labelled official';
  end if;
  insert into public.entry_rulings(entry_id, version, client_id, kind, source, made_by, made_at_ms)
    values (entry, 1, gen_random_uuid(), 'dq', 'judge', official, 1);
  update public.entries set race_id = other_wave, category_id = other_category where id = moved_entry;
  perform pg_temp.refused(format('select public.sign_off_wave(%L, 2, 4)', wave), 'P0015', 'Signing after a rider moved away');
end;
$$;

rollback;
