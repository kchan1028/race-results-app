create function timing_private.record_official_results(
  wave_id uuid,
  snapshot_seq integer,
  official_id uuid,
  load_id uuid,
  normalized_rows jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  next_seq integer;
  saved_rows jsonb;
  previous public.official_result_loads%rowtype;
begin
  if current_setting('transaction_isolation') <> 'serializable' then
    raise exception 'Official loads require a serializable transaction' using errcode = '55000';
  end if;
  if timing_private.replay_frozen_wave(wave_id, snapshot_seq, official_id) is null then
    raise exception 'An assigned official must select an existing snapshot' using errcode = '42501';
  end if;

  update public.races set preselected_for_shadow = preselected_for_shadow where id = wave_id;
  select loaded.* into previous
  from public.official_result_loads as loaded
  where loaded.race_id = wave_id and loaded.request_id = load_id;
  if found then
    if previous.snapshot_seq <> snapshot_seq or previous.loaded_by <> official_id
      or previous.rows is distinct from timing_private.normalize_official_rows(normalized_rows) then
      raise exception 'This request ID belongs to a different official result load' using errcode = '23505';
    end if;
    return jsonb_build_object('seq', previous.seq, 'rows', previous.rows);
  end if;

  select coalesce(max(seq), 0) + 1 into next_seq
  from public.official_result_loads where race_id = wave_id;
  insert into public.official_result_loads(race_id, seq, snapshot_seq, loaded_by, request_id, rows)
  values (wave_id, next_seq, snapshot_seq, official_id, load_id, normalized_rows)
  returning rows into saved_rows;
  return jsonb_build_object('seq', next_seq, 'rows', saved_rows);
end;
$$;

revoke all on function timing_private.record_official_results(uuid, integer, uuid, uuid, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function timing_private.record_official_results(uuid, integer, uuid, uuid, jsonb)
  to race_freeze_executor;
