-- Once a wave's results have been released, every later change to them is logged with who made it and
-- what it was before and after. Triggers write the log, so no path that changes a result can skip it.
create table public.result_changes (
  id bigint generated always as identity primary key,
  race_id uuid not null references public.races (id),
  changed_at_ms bigint not null default floor(extract(epoch from clock_timestamp()) * 1000)::bigint,
  -- Empty when the change came from a database script instead of a signed-in account.
  actor_id uuid,
  action text not null check (action in (
    'released', 'withdrawn', 'approved', 'crossing', 'ruling', 'gun_time', 'entry', 'rider'
  )),
  reason text check (btrim(reason) <> ''),
  before jsonb,
  after jsonb
);
create index result_changes_race_idx on public.result_changes (race_id, id);

create function timing_private.reject_result_change_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'The result change log is append-only' using errcode = '55000';
end;
$$;

create trigger result_changes_append_only
before update or delete or truncate on public.result_changes
for each statement execute function timing_private.reject_result_change_mutation();

alter table public.result_changes enable row level security;
revoke all on public.result_changes from public, anon, authenticated, service_role;

-- Waves released before this log existed start their history here. A wave released and withdrawn before
-- now can't be found, because a withdrawal used to leave no trace, so its log starts at its next release
-- instead of claiming a release nobody recorded. The app has only run locally with made-up races.
insert into public.result_changes (race_id, action, after)
select wave.id, 'released', jsonb_build_object('snapshot', wave.published_snapshot_seq)
from public.races as wave where wave.published_snapshot_seq is not null;

create function timing_private.log_result_release()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  insert into public.result_changes (race_id, actor_id, action, before, after)
  values (
    new.id, (select auth.uid()), case when new.published_snapshot_seq is null then 'withdrawn' else 'released' end,
    case when old.published_snapshot_seq is not null then jsonb_build_object('snapshot', old.published_snapshot_seq) end,
    case when new.published_snapshot_seq is not null then jsonb_build_object('snapshot', new.published_snapshot_seq) end
  );
  return null;
end;
$$;

create trigger log_result_release after update of published_snapshot_seq on public.races
for each row when (old.published_snapshot_seq is distinct from new.published_snapshot_seq)
execute function timing_private.log_result_release();

-- Withdrawing a result does not stop the log: people have already seen it.
create function timing_private.log_released_change(
  wave_id uuid, actor uuid, change text, before_value jsonb, after_value jsonb, change_reason text default null
)
returns void
language plpgsql
set search_path = ''
as $$
begin
  -- Wait for a release in progress, so a change saved at the same moment is not missed. A release that
  -- starts later waits for this change instead.
  perform from public.races as wave where wave.id = wave_id for share;
  if exists (
    select from public.result_changes as earlier where earlier.race_id = wave_id and earlier.action = 'released'
  ) then
    insert into public.result_changes (race_id, actor_id, action, reason, before, after)
    values (wave_id, actor, change, change_reason, before_value, after_value);
  end if;
end;
$$;

create function timing_private.log_crossing_change()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  previous public.crossings%rowtype;
begin
  select * into previous from public.crossings as crossing
  where crossing.crossing_id = new.crossing_id and crossing.version = new.version - 1;
  perform timing_private.log_released_change(
    new.race_id, new.operator_id, 'crossing',
    case when previous.version is not null then timing_private.crossing_summary(previous) end,
    timing_private.crossing_summary(new), new.official_removal_reason
  );
  return null;
end;
$$;

create function timing_private.crossing_summary(crossing public.crossings)
returns jsonb
language sql immutable
set search_path = ''
as $$
  select jsonb_build_object(
    'crossing', crossing.crossing_id, 'version', crossing.version, 'bib', crossing.bib,
    'crossed_at_ms', crossing.crossed_at_ms, 'state', crossing.state, 'deleted', crossing.deleted,
    'unresolved_sprint', crossing.unresolved_sprint, 'placed_before', crossing.insert_before_crossing_id
  );
$$;

create trigger log_result_change after insert on public.crossings
for each row execute function timing_private.log_crossing_change();

create function timing_private.log_ruling_change()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  perform timing_private.log_released_change(
    entry.race_id, new.made_by, 'ruling',
    (select timing_private.ruling_summary(previous, entry.bib) from public.entry_rulings as previous
      where previous.entry_id = new.entry_id and previous.version = new.version - 1),
    timing_private.ruling_summary(new, entry.bib)
  ) from public.entries as entry where entry.id = new.entry_id;
  return null;
end;
$$;

create function timing_private.ruling_summary(ruling public.entry_rulings, bib integer)
returns jsonb
language sql immutable
set search_path = ''
as $$
  select jsonb_build_object(
    'bib', bib, 'version', ruling.version, 'kind', ruling.kind, 'laps_down', ruling.laps_down,
    'pull_lap', ruling.pull_lap, 'pull_order', ruling.pull_order, 'free_lap_reason', ruling.free_lap_reason,
    'source', ruling.source
  );
$$;

create trigger log_result_change after insert on public.entry_rulings
for each row execute function timing_private.log_ruling_change();

create function timing_private.log_gun_time_change()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  perform timing_private.log_released_change(
    new.race_id, new.entered_by, 'gun_time',
    (select jsonb_build_object('gun_ms', previous.gun_ms, 'source', previous.source) from public.race_starts as previous
      where previous.race_id = new.race_id and previous.version = new.version - 1),
    jsonb_build_object('gun_ms', new.gun_ms, 'source', new.source)
  );
  return null;
end;
$$;

create trigger log_result_change after insert on public.race_starts
for each row execute function timing_private.log_gun_time_change();

create function timing_private.log_approval_change()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  perform timing_private.log_released_change(
    new.race_id, new.frozen_by, 'approved',
    (select jsonb_build_object('snapshot', max(previous.seq)) from public.result_snapshots as previous
      where previous.race_id = new.race_id and previous.seq < new.seq),
    jsonb_build_object('snapshot', new.seq, 'approval', new.approval)
  );
  return null;
end;
$$;

create trigger log_result_change after insert on public.result_snapshots
for each row execute function timing_private.log_approval_change();

create function timing_private.log_entry_change()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  before_value jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) - 'event_id' end;
  after_value jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) - 'event_id' end;
begin
  if before_value is not distinct from after_value then return null; end if;
  -- A rider moved between waves changes both.
  if tg_op <> 'INSERT' then
    perform timing_private.log_released_change(old.race_id, (select auth.uid()), 'entry', before_value, after_value);
  end if;
  if tg_op = 'INSERT' or (tg_op = 'UPDATE' and new.race_id <> old.race_id) then
    perform timing_private.log_released_change(new.race_id, (select auth.uid()), 'entry', before_value, after_value);
  end if;
  return null;
end;
$$;

create trigger log_result_change after insert or update or delete on public.entries
for each row execute function timing_private.log_entry_change();

-- Released pages show the rider's current name. The licence number and birth year never reach this log.
create function timing_private.log_rider_change()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  perform timing_private.log_released_change(
    entry.race_id, (select auth.uid()), 'rider',
    jsonb_build_object('bib', entry.bib, 'name', old.name, 'hidden', old.hide_from_public_results),
    jsonb_build_object('bib', entry.bib, 'name', new.name, 'hidden', new.hide_from_public_results)
  ) from public.entries as entry where entry.rider_id = new.id;
  return null;
end;
$$;

create trigger log_result_change after update of name, hide_from_public_results on public.riders
for each row when ((old.name, old.hide_from_public_results) is distinct from (new.name, new.hide_from_public_results))
execute function timing_private.log_rider_change();

revoke all on function timing_private.reject_result_change_mutation(), timing_private.log_result_release(),
  timing_private.log_released_change(uuid, uuid, text, jsonb, jsonb, text),
  timing_private.log_crossing_change(), timing_private.crossing_summary(public.crossings),
  timing_private.log_ruling_change(), timing_private.ruling_summary(public.entry_rulings, integer),
  timing_private.log_gun_time_change(), timing_private.log_approval_change(),
  timing_private.log_entry_change(), timing_private.log_rider_change()
  from public, anon, authenticated, service_role;
