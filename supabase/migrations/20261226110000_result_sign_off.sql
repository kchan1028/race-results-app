-- An official signs off a wave's released results, which locks them. Reopening needs a reason.
-- Who signed, reopened and why is read from the change log.
alter table public.races add column official_snapshot_seq integer,
  -- Rises with every sign-off and reopening, so a delayed retry can't undo a newer decision.
  add column sign_off_version integer not null default 0,
  -- Only the released results can be signed. "is true" also refuses a signature with nothing released.
  add constraint races_official_is_released check (
    official_snapshot_seq is null or (official_snapshot_seq = published_snapshot_seq) is true
  );

alter table public.result_changes drop constraint result_changes_action_check,
  add constraint result_changes_action_check check (action in (
    'released', 'withdrawn', 'approved', 'crossing', 'ruling', 'gun_time', 'entry', 'rider', 'signed_off', 'reopened'
  )),
  add constraint result_changes_reopen_reason check (action <> 'reopened' or reason is not null);

-- Refuses a change to a signed wave. The share lock makes a change wait for a sign-off in progress,
-- and a sign-off wait for a change in progress.
create function timing_private.refuse_if_signed_off(wave_ids uuid[])
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  perform from public.races as wave where wave.id = any (wave_ids) order by wave.id for share;
  if exists (
    select from public.races as wave where wave.id = any (wave_ids) and wave.official_snapshot_seq is not null
  ) then
    raise exception 'An official signed off these results. An official must reopen them with a reason first.'
      using errcode = 'P0017';
  end if;
end;
$$;

create function timing_private.lock_signed_results()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if tg_table_name = 'entry_rulings' then
    -- Holding the entry stops it moving to another wave before this ruling is saved.
    perform timing_private.refuse_if_signed_off(array(select race_id from public.entries where id = new.entry_id for share));
  elsif tg_table_name = 'riders' then
    perform timing_private.wait_for_releases(new.id, null);
    perform timing_private.refuse_if_signed_off(array(
      select race_id from public.entries where rider_id = new.id
      union select race_id from timing_private.waves_scoring(new.id, null) where released));
  elsif tg_table_name = 'entries' then
    -- Rewriting the rider unchanged makes a rename at the same time wait or fail, so it can't miss this wave.
    if tg_op = 'INSERT' or (tg_op = 'UPDATE' and (old.rider_id, old.race_id) is distinct from (new.rider_id, new.race_id)) then
      update public.riders set name = name where id = new.rider_id;
    end if;
    if tg_op <> 'INSERT' then perform timing_private.wait_for_releases(null, old.id); end if;
    -- An entry moved to another wave still shows its team in the signed results it was scored in.
    perform timing_private.refuse_if_signed_off(array(
      select old.race_id where tg_op <> 'INSERT'
      union select new.race_id where tg_op <> 'DELETE'
      union select race_id from timing_private.waves_scoring(null, old.id) where released and tg_op <> 'INSERT'));
  else
    perform timing_private.refuse_if_signed_off(array[new.race_id]);
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

-- Inserts are checked after the row is saved, so a repeated request that saves nothing is still accepted.
-- A phone's own late crossings are still saved, so none are lost. They can't change the signed
-- snapshot, and the sign-off screen says that new timing arrived.
create trigger lock_signed_results after insert on public.crossings
for each row when (new.placement_evidence is not null or new.bib_correction_evidence is not null or new.official_removal_reason is not null)
execute function timing_private.lock_signed_results();
create trigger lock_signed_results after insert on public.entry_rulings
for each row execute function timing_private.lock_signed_results();
create trigger lock_signed_results after insert on public.race_starts
for each row execute function timing_private.lock_signed_results();
create trigger lock_signed_results after insert on public.result_snapshots
for each row execute function timing_private.lock_signed_results();
create trigger lock_signed_results after insert on public.entries
for each row execute function timing_private.lock_signed_results();
create trigger lock_signed_results_delete before delete on public.entries
for each row execute function timing_private.lock_signed_results();
create trigger lock_signed_results_update before update on public.entries
for each row when (old is distinct from new) execute function timing_private.lock_signed_results();
-- Hiding a rider stays possible: privacy doesn't wait for an official.
create trigger lock_signed_results before update of name on public.riders
for each row when (old.name is distinct from new.name) execute function timing_private.lock_signed_results();

create function timing_private.lock_signed_release()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'An official signed off these results. An official must reopen them with a reason first.'
    using errcode = 'P0017';
end;
$$;

create trigger lock_signed_release before update of published_snapshot_seq on public.races
for each row when (old.official_snapshot_seq is not null and old.published_snapshot_seq is distinct from new.published_snapshot_seq)
execute function timing_private.lock_signed_release();

-- True when scoring the wave now would use exactly what the snapshot used.
create function timing_private.snapshot_is_current(wave_id uuid, snapshot_seq integer)
returns boolean
language sql stable
set search_path = ''
as $$
  select snapshot.seq = (select max(latest.seq) from public.result_snapshots as latest where latest.race_id = wave_id)
    and snapshot.gun_time_version is not distinct from (inputs.value #>> '{gunTime,version}')::integer
    and snapshot.scoring_context -> 'lapCount' is not distinct from inputs.value -> 'lapCount'
    and snapshot.device_evidence = inputs.value -> 'deviceEvidence'
    and snapshot.scoring_roster = inputs.value -> 'scoringRoster'
    and snapshot.crossings_watermark = coalesce((
      select jsonb_object_agg(crossing ->> 'crossing_id', crossing -> 'version')
      from jsonb_array_elements(inputs.value -> 'crossings') as crossing), '{}'::jsonb)
    and snapshot.rulings_watermark = coalesce((
      select jsonb_object_agg(ruling ->> 'entry_id', ruling -> 'version')
      from jsonb_array_elements(inputs.value -> 'rulings') as ruling), '{}'::jsonb)
  from public.result_snapshots as snapshot
  cross join lateral (select timing_private.wave_freeze_inputs(wave_id) as value) as inputs
  where snapshot.race_id = wave_id and snapshot.seq = snapshot_seq;
$$;

create function timing_private.require_wave_official(wave_id uuid)
returns void
language plpgsql stable security definer
set search_path = ''
as $$
begin
  if not exists (
    select from public.races as wave
    join public.event_staff_assignments as assignment on assignment.event_id = wave.event_id
    where wave.id = wave_id and assignment.user_id = (select auth.uid()) and assignment.role = 'official'
  ) then
    raise exception 'Only an official assigned to this event can sign off its results.' using errcode = '42501';
  end if;
end;
$$;

-- The wave lock can wait behind another request. Locking the role afterwards, until the change is saved,
-- stops an official who was removed during the wait from signing or reopening.
create function timing_private.lock_wave_as_official(wave_id uuid)
returns public.races
language plpgsql security definer
set search_path = ''
as $$
declare
  locked public.races%rowtype;
begin
  -- The other levels keep reading the data as it was before the wait, so they could sign results that just changed.
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'Sign-off needs a read committed transaction.' using errcode = '55000';
  end if;
  perform timing_private.require_wave_official(wave_id);
  select * into locked from public.races where id = wave_id for no key update;
  perform 1 from public.event_staff_assignments as assignment
  where assignment.event_id = locked.event_id and assignment.user_id = (select auth.uid()) and assignment.role = 'official'
  for share;
  if not found then
    raise exception 'Only an official assigned to this event can sign off its results.' using errcode = '42501';
  end if;
  return locked;
end;
$$;

create function public.sign_off_wave(target_wave uuid, release_snapshot integer, expected_version integer)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  wave public.races%rowtype;
begin
  wave := timing_private.lock_wave_as_official(target_wave);
  -- A repeated request after a lost reply changes nothing.
  if wave.official_snapshot_seq = release_snapshot and wave.sign_off_version = expected_version + 1 then return; end if;
  if wave.sign_off_version is distinct from expected_version or wave.official_snapshot_seq is not null then
    raise exception 'The sign-off changed. Refresh the wave.' using errcode = 'P0015';
  end if;
  if wave.published_snapshot_seq is null then
    raise exception 'Release these results before signing them off.' using errcode = '55000';
  end if;
  if wave.published_snapshot_seq is distinct from release_snapshot
    or timing_private.snapshot_is_current(target_wave, release_snapshot) is not true then
    raise exception 'The results changed after they were released. Approve and release them again.' using errcode = 'P0015';
  end if;
  update public.races set official_snapshot_seq = release_snapshot, sign_off_version = sign_off_version + 1 where id = target_wave;
  insert into public.result_changes (race_id, actor_id, action, after)
  values (target_wave, (select auth.uid()), 'signed_off', jsonb_build_object('snapshot', release_snapshot));
end;
$$;

create function public.reopen_wave(target_wave uuid, expected_version integer, reopen_reason text)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  wave public.races%rowtype;
  why text := regexp_replace(reopen_reason, '^\s+|\s+$', '', 'g');
begin
  wave := timing_private.lock_wave_as_official(target_wave);
  if coalesce(length(why), 0) not between 1 and 500 then
    raise exception 'Give a reason of up to 500 characters.' using errcode = '22023';
  end if;
  if wave.official_snapshot_seq is null or wave.sign_off_version is distinct from expected_version then
    raise exception 'The sign-off changed. Refresh the wave.' using errcode = 'P0015';
  end if;
  update public.races set official_snapshot_seq = null, sign_off_version = sign_off_version + 1 where id = target_wave;
  insert into public.result_changes (race_id, actor_id, action, reason, before)
  values (target_wave, (select auth.uid()), 'reopened', why, jsonb_build_object('snapshot', wave.official_snapshot_seq));
end;
$$;

-- What the sign-off screen shows. Staff accounts appear only as "mine" or not, never as an ID or email.
create function public.load_wave_sign_off(target_wave uuid)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
begin
  perform timing_private.require_wave_official(target_wave);
  return (
    select jsonb_build_object(
      'eventName', event.name, 'waveName', wave.name, 'timezone', event.timezone,
      'released', wave.published_snapshot_seq, 'official', wave.official_snapshot_seq,
      'version', wave.sign_off_version,
      'current', coalesce(timing_private.snapshot_is_current(wave.id, wave.published_snapshot_seq), false),
      'categories', coalesce((
        select jsonb_agg(jsonb_build_object('name', roster.name, 'bibs', roster.bibs) order by roster.name, roster.id)
        from (
          select category.id, category.name, jsonb_agg(saved.bib order by saved.bib) as bibs
          from public.result_snapshots as snapshot
          cross join lateral jsonb_to_recordset(snapshot.scoring_roster) as saved(category_id uuid, bib integer)
          join public.categories as category on category.id = saved.category_id
          where snapshot.race_id = wave.id and snapshot.seq = wave.published_snapshot_seq
          group by category.id, category.name
        ) as roster
      ), '[]'::jsonb),
      'changeCount', (select count(*) from public.result_changes as change where change.race_id = wave.id),
      'changes', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', change.id, 'atMs', change.changed_at_ms, 'action', change.action, 'reason', change.reason,
          'mine', coalesce(change.actor_id = (select auth.uid()), false), 'byAccount', change.actor_id is not null,
          'before', change.before, 'after', change.after
        ) order by change.id desc)
        from (select * from public.result_changes as entry where entry.race_id = wave.id order by entry.id desc limit 200) as change
      ), '[]'::jsonb)
    )
    from public.races as wave join public.events as event on event.id = wave.event_id
    where wave.id = target_wave
  );
end;
$$;

revoke all on function timing_private.refuse_if_signed_off(uuid[]), timing_private.lock_signed_results(),
  timing_private.lock_signed_release(), timing_private.snapshot_is_current(uuid, integer),
  timing_private.require_wave_official(uuid), timing_private.lock_wave_as_official(uuid),
  public.sign_off_wave(uuid, integer, integer), public.reopen_wave(uuid, integer, text), public.load_wave_sign_off(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.sign_off_wave(uuid, integer, integer), public.reopen_wave(uuid, integer, text),
  public.load_wave_sign_off(uuid) to authenticated;
