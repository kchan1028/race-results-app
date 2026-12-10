-- Checks the demo race weekend (supabase/demo/demo-seed.sql) on the clean schema-test database.
-- Not run by scripts/local-demo-data.sh: a local Twilight import would rightly change these counts.
do $$
declare
  club_id constant uuid := md5('demo:club')::uuid;
  summary text;
begin
  select string_agg(format('%s: %s waves, %s entries', event.name, waves, entries), '; ' order by event.event_date)
  into summary
  from public.events as event
  cross join lateral (select count(*) as waves from public.races where event_id = event.id) as wave_count
  cross join lateral (select count(*) as entries from public.entries where event_id = event.id) as entry_count
  where event.organization_id = club_id;

  if summary is distinct from 'Demo Hills Road Race: 12 waves, 418 entries; Demo Streets Criterium: 12 waves, 313 entries; Demo Twilight Criterium: 3 waves, 0 entries' then
    raise exception 'Unexpected demo weekend: %', summary;
  end if;

  if (select count(*) <> 563 or count(distinct name) <> 563 or bool_or(licence_number !~ '^D9[0-9]{5}$')
      from public.riders where organization_id = club_id) then
    raise exception 'Demo riders must be 563 distinct invented names with D9 licence numbers';
  end if;

  if (select count(*) from (
      select rider_id from public.entries as entry join public.events as event on event.id = entry.event_id
      where event.organization_id = club_id group by rider_id having count(distinct event_id) = 2) as both_days) < 100 then
    raise exception 'Most demo riders should race both days of the weekend';
  end if;
end
$$;
