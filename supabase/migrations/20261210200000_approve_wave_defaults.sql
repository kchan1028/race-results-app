-- Approving a wave in one step: before the freeze, record DNF for each rider the server found with no
-- finish and no ruling, and for a criterium confirm the laps as shown. Runs in the freeze transaction.
create function timing_private.apply_approval_defaults(
  wave_id uuid,
  official_id uuid,
  dnf_entries jsonb,
  confirm_laps boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  item jsonb;
  target uuid;
  next_version integer;
  latest text;
begin
  if current_setting('transaction_isolation') <> 'serializable' then
    raise exception 'Approval writes require a serializable transaction' using errcode = '55000';
  end if;
  if not exists (
    select from public.races as wave
    join public.event_staff_assignments as assignment on assignment.event_id = wave.event_id
    where wave.id = wave_id and assignment.user_id = official_id and assignment.role = 'official'
  ) then
    raise exception 'An assigned official must approve this wave' using errcode = '42501';
  end if;
  if jsonb_typeof(dnf_entries) is distinct from 'array' then
    raise exception 'Provide the riders to record as DNF' using errcode = '22023';
  end if;

  -- Serialize with ruling edits and the snapshot, as the ruling and freeze functions do.
  update public.races set preselected_for_shadow = preselected_for_shadow where id = wave_id;

  for item in select value from jsonb_array_elements(dnf_entries) loop
    target := (item ->> 'entry_id')::uuid;
    next_version := (item ->> 'version')::integer;
    if not exists (select from public.entries where id = target and race_id = wave_id) then
      raise exception 'Select a rider entered in this wave' using errcode = '22023';
    end if;
    -- Only a rider still without a ruling (or with a cleared one) gets the default.
    select kind into latest from public.entry_rulings
    where entry_id = target order by version desc limit 1;
    if coalesce(latest, 'clear') <> 'clear'
      or next_version is distinct from coalesce((select max(version) from public.entry_rulings where entry_id = target), 0) + 1 then
      raise exception 'The rulings changed. Review the wave again' using errcode = 'P0014';
    end if;
    insert into public.entry_rulings (entry_id, version, client_id, kind, source, made_by, made_at_ms)
    values (target, next_version, gen_random_uuid(), 'dnf', 'judge', official_id,
      floor(extract(epoch from clock_timestamp()) * 1000)::bigint);
  end loop;

  if confirm_laps then
    insert into public.race_confirmations (race_id, observer_name, confirmed_by, ruling_watermark)
    values (wave_id, 'Confirmed by approving the results', official_id,
      timing_private.current_ruling_watermark(wave_id));
  end if;
end;
$$;

revoke all on function timing_private.apply_approval_defaults(uuid, uuid, jsonb, boolean)
  from public, anon, authenticated, service_role;
grant execute on function timing_private.apply_approval_defaults(uuid, uuid, jsonb, boolean)
  to race_freeze_executor;
