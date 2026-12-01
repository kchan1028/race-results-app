do $$
declare
  seeded_waves integer;
  seeded_categories integer;
  club_id constant uuid := '503d0000-0000-4000-8000-000000000001';
begin
  select count(*) into seeded_waves
  from public.races as race
  join public.events as event on event.id = race.event_id
  where event.organization_id = club_id
    and (event.event_date, event.discipline, race.lap_count) in
      (('2030-04-06'::date, 'road', 3), ('2030-04-07'::date, 'criterium', 24));

  select count(*) into seeded_categories
  from public.categories as category
  join public.races as race on race.id = category.race_id
  join public.events as event on event.id = race.event_id
  where event.organization_id = club_id;

  if seeded_waves <> 2 or seeded_categories <> 3 then
    raise exception 'Synthetic seed must create two separate event days with three scoring categories';
  end if;

  if exists (
    select from public.entries as entry
    join public.events as event on event.id = entry.event_id
    where event.organization_id = club_id
  ) then
    raise exception 'The event seed must leave the start list empty';
  end if;
end
$$;
