-- Registration import for an event's organizer (club design step 6, T18). One call is one
-- transaction: any problem raises with its spreadsheet row and nothing is written. Riders match
-- on licence; entries on (event, bib). A missing licence never matches another rider. A bib that
-- already has crossings is never moved to another rider or wave here.
-- Crossing writes and bib moves coordinate on one (wave, bib) lock, so a move never races a
-- crossing for that bib and never blocks timing elsewhere.
create function public.lock_crossing_bib()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.bib is not null then
    perform pg_advisory_xact_lock_shared(hashtextextended('crossing_bib:' || new.race_id::text || ':' || new.bib::text, 0));
  end if;
  return new;
end;
$$;

revoke all on function public.lock_crossing_bib() from public, anon, authenticated, service_role;

create trigger crossings_lock_bib
before insert on public.crossings
for each row execute function public.lock_crossing_bib();

create function public.import_event_entries(target_event uuid, rows jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  item jsonb;
  row_no integer;
  v_bib integer;
  v_name text;
  v_team text;
  v_category_name text;
  v_licence text;
  v_birth_year smallint;
  v_race uuid;
  v_category uuid;
  v_rider uuid;
  v_organization uuid;
  v_matches integer;
  existing public.entries%rowtype;
  added integer := 0;
  updated integer := 0;
  unchanged integer := 0;
  duplicate text;
begin
  if not exists (
    select from public.event_staff_assignments
    where event_id = target_event and user_id = (select auth.uid()) and role = 'organizer'
  ) then
    raise exception 'Only an organizer of this event can import riders' using errcode = '42501';
  end if;
  if jsonb_typeof(rows) is distinct from 'array' then
    raise exception 'Import rows must be a list' using errcode = '22023';
  end if;

  select organization_id into v_organization from public.events where id = target_event;

  -- Imports for one event run one at a time.
  perform pg_advisory_xact_lock(hashtextextended('import_event_entries:' || target_event::text, 0));

  -- Check again after waiting, and hold the assignment so it can't be revoked mid-import.
  perform from public.event_staff_assignments
  where event_id = target_event and user_id = (select auth.uid()) and role = 'organizer'
  for share;
  if not found then
    raise exception 'Only an organizer of this event can import riders' using errcode = '42501';
  end if;

  -- Check number formats first so each error names its spreadsheet row.
  for item in select value from jsonb_array_elements(rows) loop
    row_no := (item->>'row')::integer;
    if item->>'bib' is not null and (
      item->>'bib' !~ '^[[:space:]]*[0-9]{1,10}[[:space:]]*$'
      or btrim(item->>'bib')::numeric not between 1 and 2147483647
    ) then
      raise exception 'Row %: the bib must be a whole number from 1 to 2147483647', row_no using errcode = '22023';
    end if;
    if item->>'birthYear' is not null
      and (item->>'birthYear' !~ '^[0-9]{4}$' or (item->>'birthYear')::integer not between 1900 and 2100) then
      raise exception 'Row %: the birth year is not a four-digit year', row_no using errcode = '22023';
    end if;
    if btrim(coalesce(item->>'name', '')) = '' then
      raise exception 'Row % has no rider name', row_no using errcode = '22023';
    end if;
  end loop;

  -- A repeated bib or licence in one file would silently overwrite an earlier row.
  -- Compare the same parsed bib and cleaned licence that the writes below use.
  select item_bib::text into duplicate
  from (select (value->>'bib')::integer as item_bib from jsonb_array_elements(rows)) as bibs
  where item_bib is not null group by item_bib having count(*) > 1 limit 1;
  if duplicate is not null then
    raise exception 'Bib % appears more than once in the file', duplicate using errcode = '22023';
  end if;
  select item_licence into duplicate
  from (
    select lower(regexp_replace(coalesce(value->>'licence', ''), '^[[:space:]]+|[[:space:]]+$', '', 'g')) as item_licence
    from jsonb_array_elements(rows)
  ) as licences
  where coalesce(item_licence, '') <> '' group by item_licence having count(*) > 1 limit 1;
  if duplicate is not null then
    raise exception 'A licence number appears more than once in the file' using errcode = '22023';
  end if;

  -- Create riders for new licences first, in licence order, so two imports adding the same new
  -- licences wait on each other in the same order instead of deadlocking.
  insert into public.riders (organization_id, name, licence_number, birth_year)
  select v_organization, btrim(value->>'name'), licence, (value->>'birthYear')::smallint
  from (
    select value, regexp_replace(value->>'licence', '^[[:space:]]+|[[:space:]]+$', '', 'g') as licence
    from jsonb_array_elements(rows)
  ) as licensed
  where coalesce(licence, '') <> ''
    -- Skip a licence already held by the rider on that bib; the row keeps that rider.
    and not exists (
      select from public.entries as entry
      join public.riders as held on held.id = entry.rider_id
      where entry.event_id = target_event
        and entry.bib = (licensed.value->>'bib')::integer
        and lower(held.licence_number) = lower(licensed.licence)
    )
  order by lower(licence)
  on conflict (organization_id, (lower(licence_number)))
    where licence_number is not null and organization_id is not null do nothing;

  -- Then lock every rider this file can touch, in id order, so concurrent imports never deadlock.
  perform from public.riders as rider
  where (rider.organization_id = v_organization and lower(rider.licence_number) in (
      select lower(regexp_replace(value->>'licence', '^[[:space:]]+|[[:space:]]+$', '', 'g'))
      from jsonb_array_elements(rows) where value->>'licence' is not null
    ))
    or rider.id in (
      select entry.rider_id from public.entries as entry
      where entry.event_id = target_event
        and entry.bib in (select (value->>'bib')::integer from jsonb_array_elements(rows) where value->>'bib' is not null)
    )
  order by rider.id
  for update;

  -- Take every (wave, bib) lock a move could need, for each bib already entered: its current wave
  -- and the wave its category names. The import only tries these locks and never waits while
  -- holding others, so it can't deadlock with timing writes; if timing holds one, it stops.
  if exists (
    select from (
    select entry.race_id as wave, entry.bib
    from public.entries as entry
    join jsonb_array_elements(rows) as item on (item.value->>'bib')::integer = entry.bib
    where entry.event_id = target_event
    union
    select category.race_id, entry.bib
    from public.entries as entry
    join jsonb_array_elements(rows) as item on (item.value->>'bib')::integer = entry.bib
    join public.categories as category on lower(category.name) = lower(btrim(item.value->>'category'))
    join public.races as wave on wave.id = category.race_id and wave.event_id = target_event
    where entry.event_id = target_event
    ) as move_locks
    where not pg_try_advisory_xact_lock(hashtextextended('crossing_bib:' || wave::text || ':' || bib::text, 0))
  ) then
    raise exception 'Timing is recording crossings for a bib in this file. Try the import again in a moment.'
      using errcode = '55P03';
  end if;

  for item in select value from jsonb_array_elements(rows) loop
    row_no := (item->>'row')::integer;
    v_bib := (item->>'bib')::integer;
    v_name := btrim(coalesce(item->>'name', ''));
    v_team := nullif(btrim(coalesce(item->>'team', '')), '');
    v_category_name := btrim(coalesce(item->>'category', ''));
    v_licence := nullif(regexp_replace(coalesce(item->>'licence', ''), '^[[:space:]]+|[[:space:]]+$', '', 'g'), '');
    v_birth_year := (item->>'birthYear')::smallint;

    if v_bib is null then
      raise exception 'Row % has no bib. Add bibs to the file; automatic bib assignment is Planned.', row_no using errcode = '22023';
    end if;
    select count(*), min(category.race_id::text)::uuid, min(category.id::text)::uuid
    into v_matches, v_race, v_category
    from public.categories as category
    join public.races as wave on wave.id = category.race_id
    where wave.event_id = target_event and lower(category.name) = lower(v_category_name);
    if v_matches = 0 then
      raise exception 'Row %: category "%" is not set up for this event', row_no, v_category_name using errcode = '22023';
    elsif v_matches > 1 then
      raise exception 'Row %: category "%" is in more than one wave', row_no, v_category_name using errcode = '22023';
    end if;

    select * into existing from public.entries where event_id = target_event and bib = v_bib for update;

    v_rider := null;
    if v_licence is not null and existing.id is not null and exists (
      select from public.riders where id = existing.rider_id and lower(licence_number) = lower(v_licence)
    ) then
      -- Same bib, same licence: keep the rider already on the entry, even one without an
      -- organization, and leave a shared rider's details alone. Comparing licences on a bib in
      -- this event reveals nothing new: the event's organizer manages its entries' licences.
      v_rider := existing.rider_id;
    elsif v_licence is not null then
      -- Already locked above, so another event's import can't add an entry unseen meanwhile.
      -- Licences match only within this event's organization.
      select id into v_rider from public.riders
      where organization_id = v_organization and lower(licence_number) = lower(v_licence);
    elsif existing.id is not null
      and (select licence_number from public.riders where id = existing.rider_id) is null then
      -- Same bib, still no licence: treat it as the same rider and refresh the details, unless the
      -- bib is already timed and the name changes, which needs a logged correction instead.
      v_rider := existing.rider_id;
      if exists (select from public.riders where id = v_rider and lower(btrim(name)) <> lower(v_name))
        and exists (select from public.crossings where race_id = existing.race_id and bib = v_bib) then
        raise exception 'Row %: bib % already has crossings, so the rider''s name can''t change by import. Make a logged correction instead.', row_no, v_bib
          using errcode = '55000';
      end if;
    end if;

    if v_rider is null then
      insert into public.riders (organization_id, name, licence_number, birth_year)
      values (v_organization, v_name, v_licence, v_birth_year)
      returning id into v_rider;
    else
      -- A rider shared with another event keeps their details; this organizer may only edit
      -- riders entered in no other event. Counts cover entries only, so they never reveal a
      -- rider's stored details or whether the rider is entered elsewhere.
      update public.riders
      set name = v_name, birth_year = coalesce(v_birth_year, birth_year)
      where id = v_rider
        and (name, birth_year) is distinct from (v_name, coalesce(v_birth_year, birth_year))
        and not exists (select from public.entries where rider_id = v_rider and event_id <> target_event);
    end if;

    begin
      if existing.id is null then
        -- A new entry may take a bib that timers already recorded as unknown: linking those
        -- crossings to the late registration is the intended "record it anyway" flow, not a move.
        insert into public.entries (event_id, race_id, category_id, rider_id, bib, team)
        values (target_event, v_race, v_category, v_rider, v_bib, v_team);
        added := added + 1;
      elsif (existing.race_id, existing.category_id, existing.rider_id, existing.team)
        is not distinct from (v_race, v_category, v_rider, v_team) then
        unchanged := unchanged + 1;
      else
        -- The source and destination (wave, bib) locks were taken before the loop.
        if (existing.rider_id <> v_rider or existing.race_id <> v_race)
          and exists (select from public.crossings where race_id in (existing.race_id, v_race) and bib = v_bib) then
          raise exception 'Row %: bib % already has crossings. Swap bibs with a logged change instead of re-importing.', row_no, v_bib
            using errcode = '55000';
        end if;
        update public.entries
        set race_id = v_race, category_id = v_category, rider_id = v_rider, team = v_team
        where id = existing.id;
        updated := updated + 1;
      end if;
    exception when unique_violation then
      raise exception 'Row %: this rider is already entered in that wave under another bib', row_no using errcode = '23505';
    end;
  end loop;

  return jsonb_build_object('added', added, 'updated', updated, 'unchanged', unchanged);
end;
$$;

revoke all on function public.import_event_entries(uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.import_event_entries(uuid, jsonb) to authenticated;
