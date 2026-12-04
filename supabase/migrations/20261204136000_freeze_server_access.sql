create role race_freeze_executor nologin;

alter table public.result_snapshots
  add column scoring_context jsonb not null default '{}'::jsonb
    check (jsonb_typeof(scoring_context) = 'object');

create function timing_private.freeze_view(wave_id uuid, official_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select timing_private.read_freeze_inputs(wave_id, official_id)
    || jsonb_build_object('head', coalesce((
      select max(snapshot.seq)
      from public.result_snapshots as snapshot
      where snapshot.race_id = wave_id
    ), 0));
$$;

create function timing_private.append_freeze(wave_id uuid, official_id uuid, engine text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  inputs jsonb;
  next_seq integer;
begin
  if current_setting('transaction_isolation') <> 'serializable' then
    raise exception 'Snapshot writes require a serializable transaction' using errcode = '55000';
  end if;

  inputs := timing_private.freeze_view(wave_id, official_id);
  if inputs is null then
    raise exception 'An assigned official must freeze this wave' using errcode = '42501';
  end if;

  -- Updating the wave serializes the snapshot and load transactions in both directions.
  update public.races set preselected_for_shadow = preselected_for_shadow where id = wave_id;

  next_seq := (inputs ->> 'head')::integer + 1;
  insert into public.result_snapshots (
    race_id, seq, frozen_by, engine_version, gun_time_version, crossings_watermark,
    rulings_watermark, confirmation_id, created_after_official_load, device_evidence,
    scoring_context
  ) values (
    wave_id, next_seq, official_id, engine, (inputs #>> '{gunTime,version}')::integer,
    coalesce((
      select jsonb_object_agg(crossing ->> 'crossing_id', crossing -> 'version')
      from jsonb_array_elements(inputs -> 'crossings') as crossing
    ), '{}'::jsonb),
    coalesce((
      select jsonb_object_agg(ruling ->> 'entry_id', ruling -> 'version')
      from jsonb_array_elements(inputs -> 'rulings') as ruling
    ), '{}'::jsonb),
    (inputs ->> 'confirmationId')::uuid,
    exists (select from public.official_result_loads as loaded where loaded.race_id = wave_id),
    inputs -> 'deviceEvidence',
    jsonb_build_object('lapCount', inputs -> 'lapCount', 'devices', inputs -> 'devices',
      'preselected', (select preselected_for_shadow from public.races where id = wave_id))
  );
  return next_seq;
end;
$$;

revoke all on function timing_private.freeze_view(uuid, uuid), timing_private.append_freeze(uuid, uuid, text)
  from public, anon, authenticated, service_role;
grant usage on schema timing_private to race_freeze_executor;
grant execute on function timing_private.freeze_view(uuid, uuid), timing_private.append_freeze(uuid, uuid, text)
  to race_freeze_executor;
