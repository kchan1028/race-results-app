-- Counts the saves, so a save based on an older setup is refused instead of undoing a newer one.
alter table public.series add column setup_version integer not null default 1;

-- Lets a club's organizers set up a series. Saving replaces the whole setup in one transaction, so
-- the standings never see half of a change.
create function public.list_my_series_setup()
returns table (organization_id uuid, organization_name text, series jsonb, events jsonb)
language sql stable security definer
set search_path = ''
as $$
  select club.id, club.name,
    coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', series.id, 'name', series.name, 'version', series.setup_version,
        'points', coalesce((select jsonb_agg(jsonb_build_object('place', award.place, 'points', award.points) order by award.place)
          from public.series_points as award where award.series_id = series.id), '[]'::jsonb),
        'tie_breaks', coalesce((select jsonb_agg(tie_break.rule order by tie_break.sort_order)
          from public.series_tie_breaks as tie_break where tie_break.series_id = series.id), '[]'::jsonb),
        'events', coalesce((select jsonb_agg(jsonb_build_object('id', member.event_id, 'multiplier', member.points_multiplier))
          from public.series_events as member where member.series_id = series.id), '[]'::jsonb)
      ) order by series.name, series.id)
      from public.series as series where series.organization_id = club.id
    ), '[]'::jsonb),
    coalesce((
      select jsonb_agg(jsonb_build_object('id', event.id, 'name', event.name, 'event_date', event.event_date,
        'series_id', member.series_id) order by event.event_date, event.id)
      from public.events as event left join public.series_events as member on member.event_id = event.id
      where event.organization_id = club.id
    ), '[]'::jsonb)
  from public.organization_organizers as membership
  join public.organizations as club on club.id = membership.organization_id
  where membership.user_id = (select auth.uid())
  order by club.name, club.id;
$$;

-- place_points lists the points for 1st, 2nd, 3rd place and so on. expected_version is the version the
-- organizer started from, or 0 for a new series.
create function public.save_series_setup(
  target_organization uuid, target_series uuid, series_name text,
  place_points integer[], tie_break_rules text[], member_events jsonb,
  expected_version integer
)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  stored public.series%rowtype;
  trimmed_name text := btrim(series_name, E' \t\r\n');
begin
  perform from public.organization_organizers as membership
  where membership.organization_id = target_organization and membership.user_id = (select auth.uid())
  for key share;
  if not found then
    raise exception 'You must be assigned to organize events for this club.' using errcode = '42501';
  end if;
  if target_series is null or nullif(trimmed_name, '') is null then
    raise exception 'Enter a name for the series.' using errcode = '22023';
  end if;
  if coalesce(cardinality(place_points), 0) not between 1 and 200 or array_ndims(place_points) <> 1
    or array_position(place_points, null) is not null or exists (select from unnest(place_points) as award(points) where award.points not between 0 and 10000) then
    raise exception 'List the points for each place, from 0 to 10,000, for up to 200 places.' using errcode = '22023';
  end if;
  if jsonb_typeof(member_events) is distinct from 'array' or exists (
    select from jsonb_array_elements(member_events) as item(value)
    where item.value ->> 'id' is null or coalesce(item.value ->> 'multiplier', '') !~ '^([1-9]|10)$'
  ) then
    raise exception 'Each event needs a multiplier from 1 to 10.' using errcode = '22023';
  end if;

  -- Checked before the save, so the reply never tells whether another club's event is already in a series.
  if exists (
    select from jsonb_array_elements(member_events) as item(value)
    where not exists (select from public.events as event
      where event.id = (item.value ->> 'id')::uuid and event.organization_id = target_organization)
  ) then
    raise exception 'Choose events from this club.' using errcode = '23503';
  end if;

  -- One save at a time per club, so two series swapping events cannot block each other.
  perform pg_advisory_xact_lock(hashtextextended('save_series_setup:' || target_organization::text, 0));
  select existing.* into stored from public.series as existing where existing.id = target_series;
  -- An edit of a missing series gets the same refusal as an edit of another club's series.
  if stored.organization_id <> target_organization or (stored.id is null and expected_version is distinct from 0) then
    raise exception 'You must be assigned to organize events for this club.' using errcode = '42501';
  end if;
  if coalesce(stored.setup_version, 0) is distinct from expected_version then
    -- A retry whose first reply was lost finds its own setup already saved.
    if stored.name = trimmed_name
      and array(select award.place || ':' || award.points
          from unnest(place_points) with ordinality as award(points, place) order by award.place)
        = array(select award.place || ':' || award.points
          from public.series_points as award where award.series_id = target_series order by award.place)
      and array(select tie_break.rule from unnest(tie_break_rules) with ordinality as tie_break(rule, sort_order)
          order by tie_break.sort_order)
        = array(select tie_break.rule from public.series_tie_breaks as tie_break
          where tie_break.series_id = target_series order by tie_break.sort_order)
      and array(select (item.value ->> 'id')::uuid::text || ':' || (item.value ->> 'multiplier')
          from jsonb_array_elements(member_events) as item(value) order by 1)
        = array(select member.event_id::text || ':' || member.points_multiplier
          from public.series_events as member where member.series_id = target_series order by 1) then
      return;
    end if;
    raise exception 'This series changed. Reload it before saving.' using errcode = 'P0016';
  end if;
  insert into public.series (id, organization_id, name) values (target_series, target_organization, trimmed_name)
  on conflict (id) do update set name = excluded.name, setup_version = series.setup_version + 1
  where series.organization_id = target_organization and series.setup_version = expected_version;
  -- Another club took this id after the check above.
  if not found then
    raise exception 'You must be assigned to organize events for this club.' using errcode = '42501';
  end if;

  delete from public.series_points where series_id = target_series;
  insert into public.series_points (series_id, place, points)
  select target_series, award.place, award.points from unnest(place_points) with ordinality as award(points, place);

  -- The table's own checks refuse an unknown or repeated rule.
  delete from public.series_tie_breaks where series_id = target_series;
  insert into public.series_tie_breaks (series_id, sort_order, rule)
  select target_series, tie_break.sort_order, tie_break.rule
  from unnest(tie_break_rules) with ordinality as tie_break(rule, sort_order);

  delete from public.series_events where series_id = target_series;
  begin
    insert into public.series_events (series_id, event_id, organization_id, points_multiplier)
    select target_series, (item.value ->> 'id')::uuid, target_organization, (item.value ->> 'multiplier')::integer
    from jsonb_array_elements(member_events) as item(value)
    order by item.value ->> 'id';
  exception
    when unique_violation then
      raise exception 'An event can belong to only one series, once.' using errcode = '23505';
  end;
end;
$$;

revoke all on function public.list_my_series_setup(),
  public.save_series_setup(uuid, uuid, text, integer[], text[], jsonb, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.list_my_series_setup(),
  public.save_series_setup(uuid, uuid, text, integer[], text[], jsonb, integer)
  to authenticated;
