-- Approving a wave in one step. Before the freeze, the server records DNF for each rider the results
-- engine leaves without a result and with no ruling, and for a criterium confirms the laps as shown.
-- These DNFs carry the source 'approval', so a later approval re-checks them: if the rider now has a
-- result, it appends a 'clear'. An official's own rulings are never changed.

alter table public.entry_rulings drop constraint entry_rulings_source_check;
alter table public.entry_rulings add constraint entry_rulings_source_check
  check (source = any (array['timer', 'video', 'judge', 'approval']));

-- Only the approval function writes the 'approval' source; it sets this flag for its transaction.
create function timing_private.guard_approval_ruling()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.source = 'approval' and current_setting('timing_private.approval_write', true) is distinct from 'on' then
    raise exception 'Only approving a wave records an approval ruling' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger entry_rulings_guard_approval
before insert on public.entry_rulings
for each row execute function timing_private.guard_approval_ruling();

create function timing_private.apply_approval_defaults(
  wave_id uuid,
  official_id uuid,
  defaults jsonb,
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
  next_kind text;
  next_version integer;
  latest public.entry_rulings%rowtype;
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
  if jsonb_typeof(defaults) is distinct from 'array' then
    raise exception 'Provide the approval rulings as a list' using errcode = '22023';
  end if;

  -- Serialize with ruling edits and the snapshot, as the ruling and freeze functions do.
  update public.races set preselected_for_shadow = preselected_for_shadow where id = wave_id;
  perform set_config('timing_private.approval_write', 'on', true);

  for item in select value from jsonb_array_elements(defaults) loop
    target := (item ->> 'entry_id')::uuid;
    next_kind := item ->> 'kind';
    next_version := (item ->> 'version')::integer;
    if not exists (select from public.entries where id = target and race_id = wave_id) then
      raise exception 'Select a rider entered in this wave' using errcode = '22023';
    end if;
    latest := null;
    select * into latest from public.entry_rulings where entry_id = target order by version desc limit 1;
    -- A DNF goes only to a rider with no ruling or a cleared one; a clear only undoes an approval DNF.
    -- With no earlier ruling the fields are null, so the allowed transitions must be true, not just not false.
    if next_version is distinct from coalesce(latest.version, 0) + 1
      or (
        (next_kind = 'dnf' and coalesce(latest.kind, 'clear') = 'clear')
        or (next_kind = 'clear' and latest.kind = 'dnf' and latest.source = 'approval')
      ) is not true then
      raise exception 'The rulings changed. Review the wave again' using errcode = 'P0014';
    end if;
    insert into public.entry_rulings (entry_id, version, client_id, kind, source, made_by, made_at_ms)
    values (target, next_version, gen_random_uuid(), next_kind, 'approval', official_id,
      floor(extract(epoch from clock_timestamp()) * 1000)::bigint);
  end loop;

  perform set_config('timing_private.approval_write', 'off', true);

  if confirm_laps then
    insert into public.race_confirmations (race_id, observer_name, confirmed_by, ruling_watermark)
    values (wave_id, 'Confirmed by approving the results', official_id,
      timing_private.current_ruling_watermark(wave_id));
  end if;
end;
$$;

revoke all on function timing_private.guard_approval_ruling() from public, anon, authenticated, service_role;
revoke all on function timing_private.apply_approval_defaults(uuid, uuid, jsonb, boolean)
  from public, anon, authenticated, service_role;
grant execute on function timing_private.apply_approval_defaults(uuid, uuid, jsonb, boolean)
  to race_freeze_executor;
