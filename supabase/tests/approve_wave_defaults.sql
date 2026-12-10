begin isolation level serializable;

do $$
declare
  club uuid;
  crit_event uuid;
  wave uuid;
  category uuid;
  official uuid := gen_random_uuid();
  outsider uuid := gen_random_uuid();
  finished_entry uuid;
  missing_entry uuid;
  ruled_entry uuid;
  cleared_entry uuid;
  rider uuid;
  bib_no integer;
begin
  -- Only the freeze executor may call it.
  if exists (
    select from unnest(array['anon', 'authenticated', 'service_role']) as role_name
    where has_function_privilege(role_name, 'timing_private.apply_approval_defaults(uuid,uuid,jsonb,boolean)', 'execute')
  ) or not has_function_privilege('race_freeze_executor', 'timing_private.apply_approval_defaults(uuid,uuid,jsonb,boolean)', 'execute') then
    raise exception 'Only the freeze executor may apply approval defaults';
  end if;

  insert into auth.users (id) values (official), (outsider);
  insert into public.organizations (name) values ('Fixture Club') returning id into club;
  insert into public.events (organization_id, name, event_date, venue, timezone, discipline)
  values (club, 'Fixture Streets', '2030-04-07', 'Fixture Park', 'America/Los_Angeles', 'criterium')
  returning id into crit_event;
  insert into public.event_staff_assignments (event_id, user_id, role) values (crit_event, official, 'official');
  insert into public.races (event_id, name, scheduled_start_ms, lap_count)
  values (crit_event, 'Fixture crit wave', 1901808000000, 24) returning id into wave;
  insert into public.categories (race_id, name) values (wave, 'A') returning id into category;
  for bib_no in 101..104 loop
    insert into public.riders (name) values ('Fixture Rider ' || bib_no) returning id into rider;
    insert into public.entries (event_id, race_id, category_id, rider_id, bib)
    values (crit_event, wave, category, rider, bib_no);
  end loop;
  select id into finished_entry from public.entries where race_id = wave and bib = 101;
  select id into missing_entry from public.entries where race_id = wave and bib = 102;
  select id into ruled_entry from public.entries where race_id = wave and bib = 103;
  select id into cleared_entry from public.entries where race_id = wave and bib = 104;

  insert into public.entry_rulings (entry_id, version, client_id, kind, source, made_by, made_at_ms)
  values (ruled_entry, 1, gen_random_uuid(), 'dns', 'judge', official, 1),
    (cleared_entry, 1, gen_random_uuid(), 'dq', 'judge', official, 1),
    (cleared_entry, 2, gen_random_uuid(), 'clear', 'judge', official, 2);

  begin
    perform timing_private.apply_approval_defaults(wave, outsider, '[]'::jsonb, false);
    raise exception 'An unassigned account applied approval defaults';
  exception when insufficient_privilege then null;
  end;

  begin
    perform timing_private.apply_approval_defaults(wave, official,
      jsonb_build_array(jsonb_build_object('entry_id', ruled_entry, 'version', 2, 'kind', 'dnf')), false);
    raise exception 'A rider with a ruling was given the DNF default';
  exception when sqlstate 'P0014' then null;
  end;

  perform timing_private.apply_approval_defaults(wave, official, jsonb_build_array(
    jsonb_build_object('entry_id', missing_entry, 'version', 1, 'kind', 'dnf'),
    jsonb_build_object('entry_id', cleared_entry, 'version', 3, 'kind', 'dnf')
  ), true);

  if (select string_agg(entry.bib || ':' || ruling.version || ':' || ruling.kind || ':' || ruling.source, ',' order by entry.bib, ruling.version)
      from public.entry_rulings as ruling join public.entries as entry on entry.id = ruling.entry_id
      where ruling.made_by = official and ruling.kind = 'dnf') is distinct from '102:1:dnf:approval,104:3:dnf:approval' then
    raise exception 'Expected DNF for the unruled and cleared riders only';
  end if;
  if exists (select from public.entry_rulings where entry_id = finished_entry) then
    raise exception 'A rider who was not listed got a ruling';
  end if;
  if (select count(*) from public.race_confirmations
      where race_id = wave and confirmed_by = official
        and ruling_watermark = timing_private.current_ruling_watermark(wave)) <> 1 then
    raise exception 'Expected the laps confirmed against the rulings including the new DNFs';
  end if;

  -- Nobody else can write the approval source, even inside the same transaction afterwards.
  begin
    insert into public.entry_rulings (entry_id, version, client_id, kind, source, made_by, made_at_ms)
    values (finished_entry, 1, gen_random_uuid(), 'dnf', 'approval', official, 1);
    raise exception 'A direct write recorded an approval ruling';
  exception when insufficient_privilege then null;
  end;

  -- A later approval clears its own DNF, but never an official's, and never a rider with no ruling.
  begin
    perform timing_private.apply_approval_defaults(wave, official,
      jsonb_build_array(jsonb_build_object('entry_id', finished_entry, 'version', 1, 'kind', 'clear')), false);
    raise exception 'Approval cleared a rider with no ruling';
  exception when sqlstate 'P0014' then null;
  end;
  begin
    perform timing_private.apply_approval_defaults(wave, official,
      jsonb_build_array(jsonb_build_object('entry_id', ruled_entry, 'version', 2, 'kind', 'clear')), false);
    raise exception 'Approval cleared an official''s ruling';
  exception when sqlstate 'P0014' then null;
  end;
  perform timing_private.apply_approval_defaults(wave, official,
    jsonb_build_array(jsonb_build_object('entry_id', missing_entry, 'version', 2, 'kind', 'clear')), false);
  if (select kind || ':' || source from public.entry_rulings where entry_id = missing_entry and version = 2)
      is distinct from 'clear:approval' then
    raise exception 'Expected the approval DNF to be cleared by approval';
  end if;
end
$$;

rollback;
