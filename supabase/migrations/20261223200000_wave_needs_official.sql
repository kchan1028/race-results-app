-- A wave with a problem when the server checks it, after a phone ended it, waits for an official.
-- The mark is on the wave, so another phone that ends later can't approve it halfway through the
-- official's corrections.
alter table public.races add column needs_official boolean not null default false;

-- True while at least one phone's latest own report ends the wave. A wave every phone has reopened is
-- still being timed.
create function timing_private.ended_by_phone(wave_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select from public.race_devices as device
    cross join lateral (
      select report.kind from public.device_wave_events as report
      where report.race_id = device.race_id and report.device_id = device.device_id and report.source = 'device'
      order by report.received_at desc, report.client_id desc
      limit 1
    ) as latest
    where device.race_id = wave_id and latest.kind = 'end'
  );
$$;

revoke all on function timing_private.ended_by_phone(uuid) from public, anon, authenticated, service_role;

-- An official may already be working on a wave that ended before this mark existed.
update public.races as wave set needs_official = true
where timing_private.ended_by_phone(wave.id)
  and not exists (select from public.result_snapshots as snapshot where snapshot.race_id = wave.id);

create function timing_private.hold_for_official(wave_id uuid, actor_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if timing_private.automatic_freeze_view(wave_id, actor_id) is null then
    raise exception 'A timer or official assigned to the event must end this wave' using errcode = '42501';
  end if;
  -- A request sent while the wave is still being timed can't take it out of automatic approval.
  update public.races set needs_official = true
  where id = wave_id and not needs_official and timing_private.ended_by_phone(wave_id);
end;
$$;

revoke all on function timing_private.hold_for_official(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function timing_private.hold_for_official(uuid, uuid) to race_freeze_executor;

-- An official who changes a wave after a phone ended it is working on it, even if that phone's own
-- request to approve it failed. An organizer's rider import counts too: nobody has checked the wave
-- with its new roster. Changes saved before the wave ends don't count.
-- A phone's own report never marks the wave here, even if it doesn't match: until the server checks
-- the wave, a timer can still reopen it and end it again.
create function timing_private.hold_after_official_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  changed_waves uuid[];
begin
  if tg_table_name = 'entry_rulings' then
    select array[race_id] into changed_waves from public.entries where id = new.entry_id;
  elsif tg_table_name = 'entries' and tg_op = 'UPDATE' then
    changed_waves := array[old.race_id, new.race_id];
  else
    changed_waves := array[new.race_id];
  end if;
  update public.races set needs_official = true
  where id = any (changed_waves) and not needs_official and timing_private.ended_by_phone(id);
  return null;
end;
$$;

revoke all on function timing_private.hold_after_official_change() from public, anon, authenticated, service_role;

create trigger hold_after_official_change after insert on public.crossings
for each row when (new.placement_evidence is not null or new.bib_correction_evidence is not null or new.official_removal_reason is not null)
execute function timing_private.hold_after_official_change();
create trigger hold_after_official_change after insert on public.entry_rulings
for each row when (new.source <> 'approval') execute function timing_private.hold_after_official_change();
create trigger hold_after_official_change after insert on public.race_starts
for each row when (new.version > 1 or new.source = 'radio') execute function timing_private.hold_after_official_change();
create trigger hold_after_official_change after insert on public.device_wave_events
for each row when (new.source = 'paper') execute function timing_private.hold_after_official_change();
create trigger hold_after_official_change after insert on public.entries
for each row execute function timing_private.hold_after_official_change();
create trigger hold_after_official_roster_change after update on public.entries
for each row when ((old.race_id, old.category_id, old.rider_id, old.bib) is distinct from (new.race_id, new.category_id, new.rider_id, new.bib))
execute function timing_private.hold_after_official_change();
create trigger hold_after_official_change after update of approved_by on public.race_devices
for each row when (old.approved_by is null and new.approved_by is not null)
execute function timing_private.hold_after_official_change();

-- The two functions below are unchanged except that they report and enforce the mark.
create or replace function timing_private.automatic_freeze_view(wave_id uuid, actor_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select timing_private.wave_freeze_inputs(wave_id)
    || jsonb_build_object('head', coalesce((
      select max(snapshot.seq) from public.result_snapshots as snapshot where snapshot.race_id = wave_id
    ), 0), 'needsOfficial', (select needs_official from public.races where id = wave_id))
  where exists (
    select from public.races as wave
    join public.event_staff_assignments as assignment on assignment.event_id = wave.event_id
    where wave.id = wave_id and assignment.user_id = actor_id and assignment.role in ('timer', 'official')
  );
$$;

create or replace function timing_private.append_automatic_freeze(
  wave_id uuid,
  actor_id uuid,
  engine text,
  defaults jsonb,
  confirm_laps boolean
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  inputs jsonb;
begin
  if current_setting('transaction_isolation') <> 'serializable' then
    raise exception 'Snapshot writes require a serializable transaction' using errcode = '55000';
  end if;
  if timing_private.automatic_freeze_view(wave_id, actor_id) is null then
    raise exception 'A timer or official assigned to the event must end this wave' using errcode = '42501';
  end if;
  if exists (select from public.result_snapshots where race_id = wave_id) then
    raise exception 'This wave is already approved' using errcode = 'P0015';
  end if;
  if (select needs_official from public.races where id = wave_id) then
    raise exception 'This wave waits for an official' using errcode = 'P0015';
  end if;
  perform timing_private.write_approval_defaults(wave_id, actor_id, defaults, confirm_laps);
  -- Read again so the snapshot records the rulings and confirmation just written.
  inputs := timing_private.automatic_freeze_view(wave_id, actor_id);
  return timing_private.write_snapshot(wave_id, actor_id, engine, inputs, 'automatic');
end;
$$;
