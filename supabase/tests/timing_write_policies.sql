begin;

do $$
declare
  club uuid;
  road_day uuid;
  wave uuid;
  phone uuid := gen_random_uuid();
  other_phone uuid := gen_random_uuid();
  timer uuid := gen_random_uuid();
  other_timer uuid := gen_random_uuid();
  other_crossing uuid := gen_random_uuid();
  cv_crossing uuid := gen_random_uuid();
  other_client uuid := gen_random_uuid();
  earlier_writer_client uuid := gen_random_uuid();
  placed_crossing uuid := gen_random_uuid();
  judged_crossing uuid := gen_random_uuid();
  start_ms bigint := 1901808000000;
begin
  insert into auth.users (id) values (timer), (other_timer);
  insert into public.organizations (name) values ('Fixture Club') returning id into club;
  insert into public.events (organization_id, name, event_date, venue, timezone, discipline)
  values (club, 'Fixture Road Race', '2030-04-06', 'Fixture Park', 'America/Los_Angeles', 'road')
  returning id into road_day;
  insert into public.event_staff_assignments (event_id, user_id, role)
  values (road_day, timer, 'timer'), (road_day, other_timer, 'timer');
  insert into public.races (event_id, name, scheduled_start_ms, lap_count)
  values (road_day, 'Fixture wave', start_ms, 3) returning id into wave;
  insert into public.race_devices (race_id, device_id, role, active_from_ms, active_to_ms) values
    (wave, phone, 'primary', start_ms, start_ms + 5000),
    (wave, other_phone, 'replacement', start_ms + 5000, null);
  insert into public.race_device_timers (race_id, device_id, event_id, timer_id)
  values (wave, phone, road_day, timer), (wave, other_phone, road_day, other_timer);

  insert into public.crossings (crossing_id, version, client_id, race_id, bib, captured_at_ms,
    crossed_at_ms, clock_offset_ms, source, state, device_id, operator_id)
  values (other_crossing, 1, other_client, wave, 104, 6000, 6000, 0, 'manual', 'accepted',
    other_phone, other_timer);

  -- A privileged correction moved this crossing to phone. Its original device still decides.
  insert into public.crossings (crossing_id, version, client_id, race_id, bib, captured_at_ms,
    crossed_at_ms, clock_offset_ms, source, state, device_id, operator_id)
  values (other_crossing, 2, gen_random_uuid(), wave, 104, 6500, 6000, 0, 'manual', 'accepted',
    phone, other_timer);
  insert into public.crossings (crossing_id, version, client_id, race_id, captured_at_ms,
    crossed_at_ms, clock_offset_ms, source, state, device_id, operator_id)
  values (cv_crossing, 1, gen_random_uuid(), wave, 6000, 6000, 0, 'cv', 'proposed',
    phone, timer);

  -- Later versions written by a judge: a placement, and a correction by another account.
  insert into public.crossings (crossing_id, version, client_id, race_id, bib, captured_at_ms,
    crossed_at_ms, clock_offset_ms, source, state, device_id, operator_id) values
    (placed_crossing, 1, gen_random_uuid(), wave, 107, 8000, 8000, 0, 'manual', 'accepted', phone, timer),
    (judged_crossing, 1, gen_random_uuid(), wave, 108, 9000, 9000, 0, 'manual', 'accepted', phone, timer),
    (judged_crossing, 2, earlier_writer_client, wave, 109, 9500, 9000, 0, 'manual', 'accepted', phone, other_timer);
  insert into public.crossings (crossing_id, version, client_id, race_id, bib, captured_at_ms,
    clock_offset_ms, source, state, device_id, operator_id, insert_before_crossing_id,
    insert_before_version)
  values (placed_crossing, 2, gen_random_uuid(), wave, 107, 8500, 0, 'manual', 'accepted', phone,
    timer, other_crossing, 1);
  insert into public.device_wave_events (client_id, race_id, device_id, kind, crossing_count,
    captured_at_ms, source, entered_by)
  values (gen_random_uuid(), wave, phone, 'end', 0, 9000, 'paper', timer);
  insert into public.device_wave_events (client_id, race_id, device_id, kind, crossing_count,
    last_seq, captured_at_ms, source, entered_by)
  values (other_client, wave, other_phone, 'end', 1, 1, 9000, 'device', other_timer);

  perform set_config('fixture.placed_crossing', placed_crossing::text, true);
  perform set_config('fixture.judged_crossing', judged_crossing::text, true);
  perform set_config('fixture.cv_crossing', cv_crossing::text, true);
  perform set_config('fixture.other_client', other_client::text, true);
  perform set_config('fixture.earlier_writer_client', earlier_writer_client::text, true);
  perform set_config('fixture.other_crossing', other_crossing::text, true);
  perform set_config('fixture.wave', wave::text, true);
  perform set_config('fixture.phone', phone::text, true);
  perform set_config('fixture.other_phone', other_phone::text, true);
  perform set_config('fixture.timer', timer::text, true);
  perform set_config('fixture.other_timer', other_timer::text, true);
end
$$;

set local role authenticated;

do $$
declare
  wave uuid := current_setting('fixture.wave')::uuid;
  phone uuid := current_setting('fixture.phone')::uuid;
  other_phone uuid := current_setting('fixture.other_phone')::uuid;
  timer uuid := current_setting('fixture.timer')::uuid;
  other_timer uuid := current_setting('fixture.other_timer')::uuid;
  capture uuid := gen_random_uuid();
  captured_crossing uuid := gen_random_uuid();
  other_crossing uuid := current_setting('fixture.other_crossing')::uuid;
  cv_crossing uuid := current_setting('fixture.cv_crossing')::uuid;
  placed_crossing uuid := current_setting('fixture.placed_crossing')::uuid;
  judged_crossing uuid := current_setting('fixture.judged_crossing')::uuid;
  report uuid := gen_random_uuid();
begin
  perform set_config('request.jwt.claims', '{}', true);
  if exists (select from public.list_my_timing_assignments()) then
    raise exception 'A caller without an account must see no timing assignments';
  end if;

  perform set_config('request.jwt.claims', json_build_object('sub', other_timer)::text, true);
  if (select count(*) from public.list_my_timing_assignments()) <> 1
    or not exists (
      select from public.list_my_timing_assignments() as assignment
      where assignment.race_id = wave and assignment.device_id = other_phone
        and assignment.event_name = 'Fixture Road Race' and assignment.wave_name = 'Fixture wave'
        and assignment.active_from_ms = 1901808005000 and assignment.gun_time_ms is null
    ) then
    raise exception 'The timer must see exactly their current wave and device';
  end if;

  perform set_config('request.jwt.claims', json_build_object('sub', timer)::text, true);
  if exists (select from public.list_my_timing_assignments()) then
    raise exception 'The timer must see neither a closed assignment nor another timer''s assignment';
  end if;

  -- A retry with the same client ID is ignored, as the sender's upsert expects.
  for attempt in 1..2 loop
    insert into public.crossings (crossing_id, version, client_id, race_id, bib, captured_at_ms,
      crossed_at_ms, clock_offset_ms, source, state, device_id, operator_id, device_seq)
    values (captured_crossing, 1, capture, wave, 101, 1000, 1000, 0, 'manual', 'accepted',
      phone, timer, 1)
    on conflict (client_id, race_id, device_id, operator_id) do nothing;
  end loop;

  insert into public.device_wave_events (client_id, race_id, device_id, kind, crossing_count,
    last_seq, captured_at_ms, source, entered_by)
  values (report, wave, phone, 'end', 1, 1, 2000, 'device', timer)
  on conflict (client_id, race_id, device_id, entered_by) do nothing;

  -- A valid write that reuses a client ID stored for another device fails instead of being
  -- skipped, so the sender keeps it queued.
  begin
    insert into public.crossings (crossing_id, version, client_id, race_id, captured_at_ms,
      crossed_at_ms, clock_offset_ms, source, state, device_id, operator_id)
    values (gen_random_uuid(), 1, current_setting('fixture.other_client')::uuid, wave, 1000, 1000,
      0, 'manual', 'accepted', phone, timer)
    on conflict (client_id, race_id, device_id, operator_id) do nothing;
    raise exception 'A reused client ID from another device was acknowledged';
  exception when unique_violation then null;
  end;

  -- The same phone wrote this client ID under another account, as after a rebinding.
  begin
    insert into public.crossings (crossing_id, version, client_id, race_id, captured_at_ms,
      crossed_at_ms, clock_offset_ms, source, state, device_id, operator_id)
    values (gen_random_uuid(), 1, current_setting('fixture.earlier_writer_client')::uuid, wave,
      1000, 1000, 0, 'manual', 'accepted', phone, timer)
    on conflict (client_id, race_id, device_id, operator_id) do nothing;
    raise exception 'A client ID from an earlier writer on the same device was acknowledged';
  exception when unique_violation then null;
  end;

  begin
    insert into public.device_wave_events (client_id, race_id, device_id, kind, crossing_count,
      last_seq, captured_at_ms, source, entered_by)
    values (current_setting('fixture.other_client')::uuid, wave, phone, 'end', 1, 1, 2000,
      'device', timer)
    on conflict (client_id, race_id, device_id, entered_by) do nothing;
    raise exception 'A reused finish report ID from another device was acknowledged';
  exception when unique_violation then null;
  end;

  begin
    insert into public.crossings (crossing_id, version, client_id, race_id, captured_at_ms,
      crossed_at_ms, clock_offset_ms, source, state, device_id, operator_id)
    values (gen_random_uuid(), 1, gen_random_uuid(), wave, 1000, 1000, 0, 'manual', 'accepted',
      phone, other_timer);
    raise exception 'A timer wrote a crossing as another operator';
  exception when insufficient_privilege then null;
  end;

  begin
    insert into public.crossings (crossing_id, version, client_id, race_id, captured_at_ms,
      crossed_at_ms, clock_offset_ms, source, state, device_id, operator_id)
    values (gen_random_uuid(), 1, gen_random_uuid(), wave, 1000, 1000, 0, 'manual', 'accepted',
      other_phone, timer);
    raise exception 'A timer wrote a crossing from a device bound to someone else';
  exception when insufficient_privilege then null;
  end;

  begin
    insert into public.crossings (crossing_id, version, client_id, race_id, captured_at_ms,
      crossed_at_ms, clock_offset_ms, source, state, device_id, operator_id)
    values (gen_random_uuid(), 1, gen_random_uuid(), wave, 1000, 1000, 0, 'cv', 'proposed',
      phone, timer);
    raise exception 'A timer wrote a non-manual crossing';
  exception when insufficient_privilege then null;
  end;

  begin
    insert into public.crossings (crossing_id, version, client_id, race_id, captured_at_ms,
      crossed_at_ms, clock_offset_ms, source, state, device_id, operator_id, received_at)
    values (gen_random_uuid(), 1, gen_random_uuid(), wave, 1000, 1000, 0, 'manual', 'accepted',
      phone, timer, now() - interval '1 day');
    raise exception 'A timer set the server receipt time';
  exception when insufficient_privilege then null;
  end;

  insert into public.crossings (crossing_id, version, client_id, race_id, bib, captured_at_ms,
    crossed_at_ms, clock_offset_ms, source, state, device_id, operator_id)
  values (captured_crossing, 2, gen_random_uuid(), wave, 105, 1500, 1000, 0, 'manual', 'accepted',
    phone, timer);

  begin
    insert into public.crossings (crossing_id, version, client_id, race_id, bib, captured_at_ms,
      crossed_at_ms, clock_offset_ms, source, state, device_id, operator_id, deleted)
    values (other_crossing, 3, gen_random_uuid(), wave, 104, 7000, 6000, 0, 'manual', 'accepted',
      phone, timer, true);
    raise exception 'A timer revised a crossing captured on another device';
  exception when insufficient_privilege then null;
  end;

  begin
    insert into public.crossings (crossing_id, version, client_id, race_id, bib, captured_at_ms,
      crossed_at_ms, clock_offset_ms, source, state, device_id, operator_id)
    values (cv_crossing, 2, gen_random_uuid(), wave, 106, 7000, 6000, 0, 'manual', 'accepted',
      phone, timer);
    raise exception 'A timer revised a CV crossing';
  exception when insufficient_privilege then null;
  end;

  begin
    insert into public.crossings (crossing_id, version, client_id, race_id, bib, captured_at_ms,
      crossed_at_ms, clock_offset_ms, source, state, device_id, operator_id)
    values (placed_crossing, 3, gen_random_uuid(), wave, 107, 9900, 8000, 0, 'manual', 'accepted',
      phone, timer);
    raise exception 'A timer superseded a judge placement';
  exception when insufficient_privilege then null;
  end;

  begin
    insert into public.crossings (crossing_id, version, client_id, race_id, bib, captured_at_ms,
      crossed_at_ms, clock_offset_ms, source, state, device_id, operator_id)
    values (judged_crossing, 3, gen_random_uuid(), wave, 108, 9900, 9000, 0, 'manual', 'accepted',
      phone, timer);
    raise exception 'A timer superseded another account''s correction';
  exception when insufficient_privilege then null;
  end;

  if timing_private.revises_same_device_crossing(wave, other_crossing, 2, other_phone) then
    raise exception 'The revision check answered for a device bound to someone else';
  end if;

  begin
    insert into public.crossings (crossing_id, version, client_id, race_id, bib, captured_at_ms,
      clock_offset_ms, source, state, device_id, operator_id, insert_before_crossing_id,
      insert_before_version)
    values (gen_random_uuid(), 1, gen_random_uuid(), wave, 102, 3000, 0, 'manual', 'accepted',
      phone, timer, captured_crossing, 1);
    raise exception 'A timer recorded a judge placement';
  exception when insufficient_privilege then null;
  end;

  begin
    insert into public.device_wave_events (client_id, race_id, device_id, kind, crossing_count,
      captured_at_ms, source, entered_by)
    values (gen_random_uuid(), wave, phone, 'end', 1, 2000, 'paper', timer);
    raise exception 'A timer entered a paper report through the API';
  exception when insufficient_privilege then null;
  end;

  begin
    insert into public.device_wave_events (client_id, race_id, device_id, kind, crossing_count,
      last_seq, captured_at_ms, source, entered_by)
    values (gen_random_uuid(), wave, other_phone, 'end', 0, 0, 2000, 'device', timer);
    raise exception 'A timer reported for a device bound to someone else';
  exception when insufficient_privilege then null;
  end;

  -- Own manual rows: the capture, its correction, both placed_crossing versions and judged_crossing
  -- version 1. The CV crossing and the paper report are hidden even though they name this timer.
  if (select count(*) from public.crossings) <> 5
    or not exists (select from public.crossings where client_id = capture)
    or (select array_agg(client_id) from public.device_wave_events) is distinct from array[report] then
    raise exception 'A timer should see only the retry keys of its own writes';
  end if;


  begin
    perform bib from public.crossings;
    raise exception 'A timer read crossing columns beyond the retry key';
  exception when insufficient_privilege then null;
  end;

  perform set_config('request.jwt.claims', json_build_object('sub', other_timer)::text, true);
  if (select count(*) from public.crossings) <> 1 or (select count(*) from public.device_wave_events) <> 1 then
    raise exception 'A timer saw another timer''s writes';
  end if;

  perform set_config('request.jwt.claims', '{}', true);
  begin
    insert into public.crossings (crossing_id, version, client_id, race_id, captured_at_ms,
      crossed_at_ms, clock_offset_ms, source, state, device_id, operator_id)
    values (gen_random_uuid(), 1, gen_random_uuid(), wave, 1000, 1000, 0, 'manual', 'accepted',
      phone, timer);
    raise exception 'A session without an account wrote a crossing';
  exception when insufficient_privilege then null;
  end;
end
$$;

reset role;
set local role anon;

do $$
begin
  insert into public.crossings (crossing_id, version, client_id, race_id, captured_at_ms,
    crossed_at_ms, clock_offset_ms, source, state, device_id, operator_id)
  values (gen_random_uuid(), 1, gen_random_uuid(), current_setting('fixture.wave')::uuid, 1000,
    1000, 0, 'manual', 'accepted', current_setting('fixture.phone')::uuid,
    current_setting('fixture.timer')::uuid);
  raise exception 'The anonymous role wrote a crossing';
exception when insufficient_privilege then null;
end
$$;

reset role;

do $$
begin
  if (select count(*) from public.crossings where race_id = current_setting('fixture.wave')::uuid) <> 9
    or (select count(*) from public.device_wave_events
        where race_id = current_setting('fixture.wave')::uuid) <> 3 then
    raise exception 'Only the fixture crossings and the bound timer''s capture, correction and finish report should be stored';
  end if;

  if exists (
    select from (values ('anon'), ('service_role')) as roles(role_name)
    where has_schema_privilege(role_name, 'timing_private', 'usage')
      or has_function_privilege(role_name, 'timing_private.is_bound_timing_operator(uuid, uuid, uuid)', 'execute')
      or has_function_privilege(role_name, 'timing_private.revises_same_device_crossing(uuid, uuid, integer, uuid)', 'execute')
      or has_function_privilege(role_name, 'public.list_my_timing_assignments()', 'execute')
      or has_any_column_privilege(role_name, 'public.crossings', 'insert')
      or has_any_column_privilege(role_name, 'public.device_wave_events', 'insert')
  ) then
    raise exception 'Only signed-in timers may use the operator check and timing inserts';
  end if;
end
$$;

do $$
declare
  wave uuid := current_setting('fixture.wave')::uuid;
  timer uuid := current_setting('fixture.timer')::uuid;
  phone uuid := current_setting('fixture.phone')::uuid;
  first_crossing uuid := gen_random_uuid();
  second_crossing uuid := gen_random_uuid();
begin
  insert into public.crossings (crossing_id, version, client_id, race_id, captured_at_ms,
    crossed_at_ms, clock_offset_ms, source, state, device_id, operator_id)
  values
    (first_crossing, 1, gen_random_uuid(), wave, 1000, 1000, 50, 'manual', 'accepted', phone, timer),
    (second_crossing, 1, gen_random_uuid(), wave, 1500, 1500, 50, 'manual', 'accepted', phone, timer);
  insert into public.race_starts (race_id, version, gun_ms, source, entered_by)
  values (wave, 1, 500, 'radio', timer);
  perform set_config('fixture.first_crossing', first_crossing::text, true);
  perform set_config('fixture.second_crossing', second_crossing::text, true);
  insert into public.crossings (crossing_id, version, client_id, race_id, bib, captured_at_ms,
    crossed_at_ms, clock_offset_ms, source, state, device_id, operator_id, device_seq)
  values
    ('ad010000-0000-4000-8000-000000000001', 1, gen_random_uuid(), wave, 107, 1600, 1600, 50, 'manual', 'accepted', phone, timer, 100),
    ('ad010000-0000-4000-8000-000000000002', 1, gen_random_uuid(), wave, 108, 1700, 1700, 50, 'manual', 'accepted', phone, timer, 101);
end
$$;

set local role authenticated;

do $$
declare
  wave uuid := current_setting('fixture.wave')::uuid;
  timer uuid := current_setting('fixture.timer')::uuid;
  phone uuid := current_setting('fixture.phone')::uuid;
  first_crossing uuid := current_setting('fixture.first_crossing')::uuid;
  second_crossing uuid := current_setting('fixture.second_crossing')::uuid;
  correction uuid := gen_random_uuid();
  payload record;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', timer, 'role', 'authenticated')::text, true);
  insert into public.crossings (crossing_id, version, client_id, race_id, captured_at_ms,
    crossed_at_ms, clock_offset_ms, source, state, device_id, operator_id, unresolved_sprint)
  values (first_crossing, 2, correction, wave, 2049, 1000, 50, 'manual', 'accepted', phone, timer, true);

  insert into public.crossings (crossing_id, version, client_id, race_id, captured_at_ms,
    crossed_at_ms, clock_offset_ms, source, state, device_id, operator_id, unresolved_sprint)
  values (first_crossing, 2, correction, wave, 2049, 1000, 50, 'manual', 'accepted', phone, timer, true)
  on conflict (client_id, race_id, device_id, operator_id) do nothing;

  for payload in
    select * from (values
      (103, 'manual', 'accepted', false, 50, '23514'),
      (null, 'manual', 'accepted', true, 50, '23514'),
      (null, 'manual', 'proposed', false, 50, '23514'),
      (null, 'chip', 'accepted', false, 50, '42501'),
      (null, 'manual', 'accepted', false, null, 'P0010')
    ) as invalid(bib, source, state, deleted, offset_ms, expected_sqlstate)
  loop
    begin
      insert into public.crossings (crossing_id, version, client_id, race_id, bib, captured_at_ms,
        crossed_at_ms, clock_offset_ms, source, state, device_id, operator_id, deleted, unresolved_sprint)
      values (second_crossing, 2, gen_random_uuid(), wave, payload.bib, 2049, 1500, payload.offset_ms,
        payload.source, payload.state, phone, timer, payload.deleted, true);
      raise exception 'An invalid unresolved sprint correction was accepted';
    exception when others then
      if sqlstate <> payload.expected_sqlstate then raise; end if;
    end;
  end loop;
  perform set_config('fixture.sprint_correction', correction::text, true);
end
$$;
do $$
declare
  wave uuid := current_setting('fixture.wave')::uuid;
  timer uuid := current_setting('fixture.timer')::uuid;
  phone uuid := current_setting('fixture.phone')::uuid;
  oldest uuid := 'ad010000-0000-4000-8000-000000000001';
  latest uuid := 'ad010000-0000-4000-8000-000000000002';
  undo_id uuid := gen_random_uuid();
  attempt record;
begin
  for attempt in
    select * from (values (oldest, 107, 1600, 1799), (latest, 108, 1700, 11700),
      (latest, 109, 1700, 1799), (latest, 108, 1699, 1799)) as cases(id, bib, wheel_time, undo_time)
  loop
    begin
      insert into public.crossings (crossing_id, version, client_id, race_id, bib, captured_at_ms,
        crossed_at_ms, clock_offset_ms, source, state, device_id, operator_id, deleted)
      values (attempt.id, 2, gen_random_uuid(), wave, attempt.bib, attempt.undo_time, attempt.wheel_time,
        50, 'manual', 'accepted', phone, timer, true);
      raise exception 'Undo accepted an older, expired or modified crossing';
    exception when sqlstate 'P0011' then null;
    end;
  end loop;

  insert into public.crossings (crossing_id, version, client_id, race_id, bib, captured_at_ms,
    crossed_at_ms, clock_offset_ms, source, state, device_id, operator_id, deleted)
  values (latest, 2, undo_id, wave, 108, 11699, 1700, 50, 'manual', 'accepted', phone, timer, true);
  perform set_config('fixture.undo_id', undo_id::text, true);
end
$$;
reset role;

do $$
begin
  if (select array_agg(deleted order by version) from public.crossings
    where crossing_id = 'ad010000-0000-4000-8000-000000000002') is distinct from array[false, true]
    or (select array_agg(device_seq order by version) from public.crossings
    where crossing_id = 'ad010000-0000-4000-8000-000000000002') is distinct from array[101::bigint, null] then
    raise exception 'Undo must append to the history and leave the original sequence';
  end if;
end
$$;

insert into public.result_snapshots (race_id, seq, frozen_by, frozen_at_ms, engine_version,
  gun_time_version, crossings_watermark, rulings_watermark, created_after_official_load, device_evidence)
values (current_setting('fixture.wave')::uuid, 1, current_setting('fixture.timer')::uuid,
  2000, 'fixture', 1, '{}', '{}', false, '[]');

insert into public.crossings (crossing_id, version, client_id, race_id, bib, captured_at_ms,
  crossed_at_ms, clock_offset_ms, source, state, device_id, operator_id, device_seq)
values ('ad010000-0000-4000-8000-000000000003', 1, gen_random_uuid(), current_setting('fixture.wave')::uuid,
  109, 1900, 1900, 50, 'manual', 'accepted', current_setting('fixture.phone')::uuid,
  current_setting('fixture.timer')::uuid, 102);

set local role authenticated;
insert into public.crossings (crossing_id, version, client_id, race_id, bib, captured_at_ms,
  crossed_at_ms, clock_offset_ms, source, state, device_id, operator_id, deleted)
values ('ad010000-0000-4000-8000-000000000002', 2, current_setting('fixture.undo_id')::uuid,
  current_setting('fixture.wave')::uuid, 108, 11699, 1700, 50, 'manual', 'accepted',
  current_setting('fixture.phone')::uuid, current_setting('fixture.timer')::uuid, true)
on conflict (client_id, race_id, device_id, operator_id) do nothing;

do $$
declare
  capture_time bigint;
begin
  begin
    insert into public.crossings (crossing_id, version, client_id, race_id, bib, captured_at_ms,
      crossed_at_ms, clock_offset_ms, source, state, device_id, operator_id, deleted)
    values ('ad010000-0000-4000-8000-000000000003', 2, gen_random_uuid(),
      current_setting('fixture.wave')::uuid, 109, 1901, 1900, 50, 'manual', 'accepted',
      current_setting('fixture.phone')::uuid, current_setting('fixture.timer')::uuid, true);
    raise exception 'A backdated Undo changed a frozen wave';
  exception when sqlstate 'P0011' then null;
  end;
  foreach capture_time in array array[1500, 2050] loop
    begin
      insert into public.crossings (crossing_id, version, client_id, race_id, captured_at_ms,
        crossed_at_ms, clock_offset_ms, source, state, device_id, operator_id, unresolved_sprint)
      values (current_setting('fixture.second_crossing')::uuid, 2, gen_random_uuid(),
        current_setting('fixture.wave')::uuid, capture_time, 1500, 50, 'manual', 'accepted',
        current_setting('fixture.phone')::uuid, current_setting('fixture.timer')::uuid, true);
      raise exception 'A timer revised a crossing after the freeze';
    exception when sqlstate 'P0010' then null;
    end;
  end loop;
end
$$;
reset role;

insert into public.crossings (crossing_id, version, client_id, race_id, bib, captured_at_ms,
  crossed_at_ms, clock_offset_ms, source, state, device_id, operator_id)
values (current_setting('fixture.first_crossing')::uuid, 3, gen_random_uuid(), current_setting('fixture.wave')::uuid,
  103, 2200, 1000, 50, 'manual', 'accepted', current_setting('fixture.phone')::uuid,
  current_setting('fixture.timer')::uuid);

set local role authenticated;
insert into public.crossings (crossing_id, version, client_id, race_id, captured_at_ms,
  crossed_at_ms, clock_offset_ms, source, state, device_id, operator_id, unresolved_sprint)
values (current_setting('fixture.first_crossing')::uuid, 2, current_setting('fixture.sprint_correction')::uuid,
  current_setting('fixture.wave')::uuid, 2049, 1000, 50, 'manual', 'accepted',
  current_setting('fixture.phone')::uuid, current_setting('fixture.timer')::uuid, true)
on conflict (client_id, race_id, device_id, operator_id) do nothing;

reset role;

insert into public.race_starts (race_id, version, gun_ms, source, entered_by)
values (current_setting('fixture.wave')::uuid, 2, 400, 'radio', current_setting('fixture.timer')::uuid);

set local role authenticated;
do $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', current_setting('fixture.other_timer'))::text, true);
  if (select gun_time_ms from public.list_my_timing_assignments()
    where race_id = current_setting('fixture.wave')::uuid) is distinct from 400::bigint then
    raise exception 'The timer must see the latest gun time for their assigned wave';
  end if;
end
$$;
reset role;
rollback;
