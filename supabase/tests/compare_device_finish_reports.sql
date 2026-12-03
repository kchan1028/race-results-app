begin;

do $$
declare
  club uuid;
  event uuid;
  wave uuid;
  other_wave uuid;
  phone uuid := gen_random_uuid();
  other_phone uuid := gen_random_uuid();
  actor uuid := gen_random_uuid();
  original uuid := gen_random_uuid();
  finish uuid := gen_random_uuid();
  empty_finish uuid := gen_random_uuid();
  paper uuid := gen_random_uuid();
  resume uuid := gen_random_uuid();
  start_ms bigint := 1901808000000;
begin
  insert into public.organizations (name) values ('Fixture Club') returning id into club;
  insert into public.events (organization_id, name, event_date, venue, timezone, discipline)
  values (club, 'Fixture Streets', '2030-04-07', 'Fixture Park', 'America/Los_Angeles', 'criterium')
  returning id into event;
  insert into public.races (event_id, name, scheduled_start_ms, lap_count)
  values (event, 'Fixture wave', start_ms, 24) returning id into wave;
  insert into public.races (event_id, name, scheduled_start_ms, lap_count)
  values (event, 'Later wave', start_ms + 3600000, 24) returning id into other_wave;
  insert into public.race_devices (race_id, device_id, role, active_from_ms, active_to_ms) values
    (wave, phone, 'primary', start_ms, start_ms + 9000),
    (wave, other_phone, 'replacement', start_ms + 9000, null),
    (other_wave, phone, 'primary', start_ms + 3600000, null);

  insert into public.device_wave_events (
    client_id, race_id, device_id, kind, crossing_count, last_seq, captured_at_ms, source, entered_by, received_at
  ) values
    (empty_finish, wave, phone, 'end', 0, 0, start_ms + 500, 'device', actor, '2030-04-07 20:00:01+00'),
    (finish, wave, phone, 'end', 2, 2, start_ms + 5000, 'device', actor, '2030-04-07 20:00:02+00'),
    (paper, wave, phone, 'end', 2, null, start_ms + 6000, 'paper', actor, '2030-04-07 20:00:03+00'),
    (resume, wave, phone, 'resume', null, null, start_ms + 7000, 'device', actor, '2030-04-07 20:00:04+00');

  insert into public.crossings (
    crossing_id, version, client_id, race_id, captured_at_ms, crossed_at_ms,
    clock_offset_ms, source, state, device_id, operator_id, device_seq
  ) values
    (original, 1, gen_random_uuid(), wave, start_ms + 1000, start_ms + 1000,
     0, 'manual', 'accepted', phone, actor, 1),
    (original, 2, gen_random_uuid(), wave, start_ms + 3000, start_ms + 1000,
     0, 'manual', 'accepted', phone, actor, null),
    (gen_random_uuid(), 1, gen_random_uuid(), wave, start_ms + 8000, start_ms + 8000,
     0, 'manual', 'accepted', phone, actor, 3),
    (gen_random_uuid(), 1, gen_random_uuid(), wave, start_ms + 2000, start_ms + 2000,
     0, 'manual', 'accepted', other_phone, actor, 2),
    (gen_random_uuid(), 1, gen_random_uuid(), other_wave, start_ms + 3602000, start_ms + 3602000,
     0, 'manual', 'accepted', phone, actor, 2);

  if not exists (
    select from public.compare_device_finish_report(finish)
    where reported_count = 2 and stored_count = 1 and counts_match = false
  ) then
    raise exception 'Expected one stored original and a mismatch before the missing capture syncs';
  end if;

  insert into public.crossings (
    crossing_id, version, client_id, race_id, captured_at_ms, crossed_at_ms,
    clock_offset_ms, source, state, device_id, operator_id, device_seq
  ) values (gen_random_uuid(), 1, gen_random_uuid(), wave, start_ms + 2000, start_ms + 2000,
            0, 'manual', 'accepted', phone, actor, 2);

  if not exists (
    select from public.compare_device_finish_report(finish)
    where reported_count = 2 and stored_count = 2 and counts_match
  ) or not exists (
    select from public.compare_device_finish_report(empty_finish)
    where reported_count = 0 and stored_count = 0 and counts_match
  ) then
    raise exception 'Expected each report to match only captures through its own last sequence';
  end if;

  if exists (select from public.compare_device_finish_report(paper))
    or exists (select from public.compare_device_finish_report(resume))
    or exists (select from public.compare_device_finish_report(gen_random_uuid())) then
    raise exception 'Expected no comparison for a paper count, resume or unknown report';
  end if;

  if exists (
    select from (values ('anon'), ('authenticated'), ('service_role')) as roles(role_name)
    where has_function_privilege(role_name, 'public.compare_device_finish_report(uuid)', 'execute')
      or has_function_privilege(role_name, 'timing_private.device_finish_evidence_status(uuid)', 'execute')
  ) then
    raise exception 'API roles must not execute the comparison';
  end if;

  if (select status from timing_private.device_finish_evidence_status(wave) where device_id = phone) is distinct from 'resumed'
    or (select status from timing_private.device_finish_evidence_status(wave) where device_id = other_phone)
       is distinct from 'missing'
    or (select status from timing_private.device_finish_evidence_status(other_wave)) is distinct from 'missing' then
    raise exception 'Expected a resumed device and a separate device with missing evidence';
  end if;

  insert into public.device_wave_events (
    client_id, race_id, device_id, kind, crossing_count, last_seq, captured_at_ms, source, entered_by, received_at
  ) values
    (gen_random_uuid(), wave, phone, 'end', 2, 2, start_ms + 4000, 'device', actor, '2030-04-07 20:00:05+00'),
    (gen_random_uuid(), other_wave, phone, 'end', 2, null, start_ms + 3606000, 'paper', actor, '2030-04-07 20:00:05+00');

  if (select status from timing_private.device_finish_evidence_status(wave) where device_id = phone) is distinct from 'matched'
    or (select status from timing_private.device_finish_evidence_status(other_wave)) is distinct from 'count_mismatch' then
    raise exception 'Latest phone receipt should match its prefix while the paper fallback is checked against stored originals';
  end if;

  insert into public.device_wave_events (
    client_id, race_id, device_id, kind, crossing_count, captured_at_ms, source, entered_by, received_at
  ) values
    (gen_random_uuid(), wave, phone, 'end', 3, start_ms + 9000, 'paper', actor, '2030-04-07 20:00:06+00'),
    (gen_random_uuid(), other_wave, phone, 'end', 1, start_ms + 3607000, 'paper', actor, '2030-04-07 20:00:06+00');

  if (select status from timing_private.device_finish_evidence_status(wave) where device_id = phone) is distinct from 'report_conflict'
    or (select status from timing_private.device_finish_evidence_status(other_wave)) is distinct from 'matched' then
    raise exception 'A conflicting paper count must be flagged and a matching fallback can clear missing phone evidence';
  end if;
end
$$;

rollback;
