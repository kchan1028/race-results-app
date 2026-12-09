begin;

do $$
declare
  club uuid;
  event uuid;
  wave uuid;
  phone uuid := gen_random_uuid();
  official uuid := gen_random_uuid();
  timer uuid := gen_random_uuid();
  first_capture uuid := gen_random_uuid();
  report uuid := gen_random_uuid();
begin
  insert into auth.users (id) values (official), (timer);
  insert into public.organizations (name) values ('Fixture club') returning id into club;
  insert into public.events (organization_id, name, event_date, venue, timezone, discipline)
    values (club, 'Fixture event', '2030-04-07', 'Park', 'UTC', 'criterium') returning id into event;
  insert into public.races (event_id, name, scheduled_start_ms, lap_count)
    values (event, 'Fixture wave', 1000, 3) returning id into wave;
  insert into public.event_staff_assignments (event_id, user_id, role)
    values (event, official, 'official'), (event, timer, 'timer');
  insert into public.race_devices (race_id, device_id, role, active_from_ms) values (wave, phone, 'primary', 1000);
  insert into public.race_starts (race_id, version, gun_ms, source, entered_by) values (wave, 1, 1000, 'radio', official);
  insert into public.crossings (
    client_id, crossing_id, version, race_id, captured_at_ms, crossed_at_ms, clock_offset_ms,
    source, state, device_id, operator_id, device_seq
  ) values
    (gen_random_uuid(), first_capture, 1, wave, 2000, 2000, 0, 'manual', 'accepted', phone, timer, 1),
    (gen_random_uuid(), gen_random_uuid(), 1, wave, 3000, 3000, 0, 'manual', 'accepted', phone, timer, 2);
  insert into public.result_snapshots (
    race_id, seq, frozen_by, frozen_at_ms, engine_version, gun_time_version, crossings_watermark,
    rulings_watermark, device_evidence
  ) values (wave, 1, official, 2500, 'fixture-engine', 1, jsonb_build_object(first_capture, 1), '{}',
    jsonb_build_array(jsonb_build_object('device_id', phone, 'status', 'missing')));

  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', timer)::text, true);
  begin
    perform public.record_paper_finish_count(wave, phone, 2, report);
    raise exception 'A timer filed a paper count';
  exception when insufficient_privilege then null;
  end;
  perform set_config('request.jwt.claims', json_build_object('sub', official)::text, true);
  perform public.record_paper_finish_count(wave, phone, 2, report);
  perform public.record_paper_finish_count(wave, phone, 2, report);
  begin
    perform public.record_paper_finish_count(wave, phone, 1, report);
    raise exception 'An altered retry overwrote an earlier report';
  exception when unique_violation then null;
  end;

  reset role;
  if (select count(*) from public.device_wave_events where race_id = wave) <> 1
    or (select status from timing_private.device_finish_evidence_status(wave)) is distinct from 'matched'
    or timing_private.replay_frozen_wave(wave, 1, official) #>> '{deviceEvidence,0,status}' is distinct from 'count_mismatch' then
    raise exception 'The replay treated a late capture as part of the snapshot';
  end if;

  set local role authenticated;
  perform public.record_paper_finish_count(wave, phone, 1, gen_random_uuid());
  reset role;
  if timing_private.replay_frozen_wave(wave, 1, official) #>> '{deviceEvidence,0,status}' is distinct from 'matched'
    or (select device_evidence #>> '{0,status}' from public.result_snapshots where race_id = wave) is distinct from 'missing' then
    raise exception 'Matching evidence did not verify the original snapshot without changing it';
  end if;
  insert into public.device_wave_events (client_id, race_id, device_id, kind, crossing_count, last_seq,
    captured_at_ms, source, entered_by)
    values (gen_random_uuid(), wave, phone, 'end', 2, 2, 3000, 'device', timer);
  if timing_private.replay_frozen_wave(wave, 1, official) #>> '{deviceEvidence,0,status}' is distinct from 'report_conflict' then
    raise exception 'Conflicting phone evidence did not block verification';
  end if;
end;
$$;

rollback;
