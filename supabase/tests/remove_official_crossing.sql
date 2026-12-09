begin;

do $$
declare
  club uuid;
  event uuid;
  wave uuid;
  phone uuid := gen_random_uuid();
  official uuid := gen_random_uuid();
  timer uuid := gen_random_uuid();
  capture uuid := gen_random_uuid();
  placement uuid := gen_random_uuid();
  removal uuid := gen_random_uuid();
begin
  insert into auth.users (id) values (official), (timer);
  insert into public.organizations (name) values ('Fixture club') returning id into club;
  insert into public.events (organization_id, name, event_date, venue, timezone, discipline)
    values (club, 'Fixture event', '2030-04-07', 'Fixture park', 'UTC', 'criterium') returning id into event;
  insert into public.races (event_id, name, scheduled_start_ms, lap_count)
    values (event, 'Fixture wave', 1000, 3) returning id into wave;
  insert into public.event_staff_assignments (event_id, user_id, role) values (event, official, 'official'), (event, timer, 'timer');
  insert into public.race_devices (race_id, device_id, role, active_from_ms) values (wave, phone, 'primary', 1000);
  insert into public.race_starts (race_id, version, gun_ms, source, entered_by) values (wave, 1, 1000, 'radio', official);
  insert into public.crossings (
    crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms, clock_offset_ms,
    source, state, device_id, operator_id, device_seq
  ) values (capture, 1, gen_random_uuid(), wave, 101, 2000, 2000, 0, 'manual', 'accepted', phone, timer, 1);
  insert into public.crossings (
    crossing_id, version, client_id, race_id, bib, captured_at_ms, clock_offset_ms, source, state,
    device_id, operator_id, insert_before_crossing_id, insert_before_version, placement_evidence
  ) values (placement, 1, placement, wave, 102, 2050, 0, 'manual', 'accepted', phone, official, capture, 1, 'video');
  insert into public.result_snapshots (
    race_id, seq, frozen_by, engine_version, gun_time_version, crossings_watermark, rulings_watermark, device_evidence
  ) values (wave, 1, official, 'fixture-engine', 1, jsonb_build_object(capture, 1, placement, 1), '{}', '[]');

  if has_column_privilege('authenticated', 'public.crossings', 'official_removal_reason', 'INSERT') then
    raise exception 'An API user can write an official removal directly';
  end if;
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', timer)::text, true);
  begin
    perform public.remove_official_crossing(wave, capture, 1, removal, 'False capture');
    raise exception 'A timer removed a crossing as an official';
  exception when insufficient_privilege then null;
  end;
  perform set_config('request.jwt.claims', json_build_object('sub', official)::text, true);
  begin
    perform public.remove_official_crossing(wave, capture, 1, removal, 'False capture');
    raise exception 'An active placement lost its anchor';
  exception when invalid_parameter_value then null;
  end;
  perform public.remove_official_crossing(wave, placement, 1, gen_random_uuid(), 'Video placement withdrawn');
  perform public.remove_official_crossing(wave, capture, 1, removal, 'False capture');
  perform public.remove_official_crossing(wave, capture, 1, removal, 'False capture');
  begin
    perform public.remove_official_crossing(wave, capture, 1, gen_random_uuid(), 'Stale copy');
    raise exception 'A stale removal is not a retry';
  exception when sqlstate 'P0015' then null;
  end;

  reset role;
  if (select count(*) from public.crossings where race_id = wave and device_seq is not null) <> 1
    or (select count(*) from public.crossings where race_id = wave and deleted) <> 2
    or not exists (select from public.crossings where client_id = removal and version = 2
      and official_removal_reason = 'False capture' and operator_id = official)
    or jsonb_array_length(timing_private.replay_frozen_wave(wave, 1, official) -> 'crossings') is distinct from 2
    or exists (select from jsonb_array_elements(timing_private.replay_frozen_wave(wave, 1, official) -> 'crossings') as saved
      where (saved.value ->> 'deleted')::boolean) then
    raise exception 'Removal changed frozen captures or device totals';
  end if;
end;
$$;
rollback;
