-- Demo race weekend for local demos and manual testing. Load it with scripts/local-demo-data.sh.
-- The shape (waves, categories and field sizes) follows a real two-day club omnium, but every
-- rider, team, licence number and birth year is invented. Never put real rider data in this file.
-- IDs are derived from fixed keys, so running it again changes nothing.

create temp table demo_events (event_key text primary key, name text, event_date date, venue text, discipline text);
insert into demo_events values
  ('hills', 'Demo Hills Road Race', '2030-04-13', 'Demo Ridge Loop', 'road'),
  ('streets', 'Demo Streets Criterium', '2030-04-14', 'Demo Civic Center', 'criterium'),
  -- Waves and categories only: its start list is left for the import screen (twilight-import.csv).
  ('twilight', 'Demo Twilight Criterium', '2030-05-02', 'Demo Harbor Park', 'criterium');

-- One row per category in a wave. field_size is how many riders start that category.
create temp table demo_waves (
  event_key text, wave_no int, wave_name text, start_time time, lap_count int, category text, field_size int,
  primary key (event_key, category)
);
insert into demo_waves values
  ('hills', 1, 'Novice', '07:30', 3, 'Novice', 63),
  ('hills', 1, 'Novice', '07:30', 3, 'Collegiate 5', 14),
  ('hills', 2, 'Masters 3/4', '08:00', 4, 'Masters 35+ 3/4', 33),
  ('hills', 2, 'Masters 3/4', '08:00', 4, 'Masters 50+ 3/4', 11),
  ('hills', 3, 'Women 3/4/5', '08:05', 3, 'Women Cat 3', 6),
  ('hills', 3, 'Women 3/4/5', '08:05', 3, 'Women Cat 4/Novice', 22),
  ('hills', 3, 'Women 3/4/5', '08:05', 3, 'Women 40+', 2),
  ('hills', 3, 'Women 3/4/5', '08:05', 3, 'Women 60+', 2),
  ('hills', 3, 'Women 3/4/5', '08:05', 3, 'Collegiate Women 4/5', 4),
  ('hills', 4, 'Cat 4', '09:30', 4, 'Cat 4', 39),
  ('hills', 4, 'Cat 4', '09:30', 4, 'Collegiate 4', 10),
  ('hills', 5, 'Masters 60+/65+', '09:35', 3, 'Masters 60+', 13),
  ('hills', 5, 'Masters 60+/65+', '09:35', 3, 'Masters 65+', 25),
  ('hills', 6, 'Juniors 15-18', '11:00', 3, 'Junior Boys 17-18', 5),
  ('hills', 6, 'Juniors 15-18', '11:00', 3, 'Junior Boys 15-16', 8),
  ('hills', 6, 'Juniors 15-18', '11:00', 3, 'Junior Girls 17-18', 3),
  ('hills', 6, 'Juniors 15-18', '11:00', 3, 'Junior Girls 15-16', 4),
  ('hills', 7, 'Juniors 14 and under', '11:05', 1, 'Junior Girls 13-14', 1),
  ('hills', 7, 'Juniors 14 and under', '11:05', 1, 'Junior Boys 13-14', 5),
  ('hills', 7, 'Juniors 14 and under', '11:05', 1, 'Junior Boys 11-12', 5),
  ('hills', 7, 'Juniors 14 and under', '11:05', 1, 'Junior Boys 10 & Under', 3),
  ('hills', 8, 'Masters 50+ 1/2/3', '12:30', 5, 'Masters 50+ 1/2/3', 28),
  ('hills', 9, 'Masters 35+ 1/2/3', '12:35', 5, 'Masters 35+ 1/2/3', 19),
  ('hills', 10, 'Women Pro/1/2/3', '13:00', 5, 'Women Pro/1/2/3', 12),
  ('hills', 11, 'Cat 3', '14:30', 5, 'Cat 3', 37),
  ('hills', 11, 'Cat 3', '14:30', 5, 'Collegiate 3', 2),
  ('hills', 12, 'Pro/1/2', '15:00', 7, 'Pro/1/2', 39),
  ('hills', 12, 'Pro/1/2', '15:00', 7, 'Collegiate 1/2', 3),
  ('streets', 1, 'Novice', '08:00', 18, 'Novice', 16),
  ('streets', 1, 'Novice', '08:00', 18, 'Collegiate 5', 9),
  ('streets', 2, 'Women 3/4/5', '08:45', 22, 'Women Cat 3', 7),
  ('streets', 2, 'Women 3/4/5', '08:45', 22, 'Women Cat 4/Novice', 25),
  ('streets', 3, 'Juniors 14 and under', '09:30', 10, 'Junior Boys 13-14', 3),
  ('streets', 3, 'Juniors 14 and under', '09:30', 10, 'Junior Boys 11-12', 3),
  ('streets', 3, 'Juniors 14 and under', '09:30', 10, 'Junior Boys 10 & Under', 3),
  ('streets', 4, 'Juniors 15-18', '10:00', 20, 'Junior Boys 17-18', 2),
  ('streets', 4, 'Juniors 15-18', '10:00', 20, 'Junior Boys 15-16', 12),
  ('streets', 4, 'Juniors 15-18', '10:00', 20, 'Junior Girls 17-18', 4),
  ('streets', 4, 'Juniors 15-18', '10:00', 20, 'Junior Girls 15-16', 4),
  ('streets', 5, 'Masters 3/4', '10:45', 25, 'Masters 35+ 3/4', 23),
  ('streets', 5, 'Masters 3/4', '10:45', 25, 'Masters 50+ 3/4', 7),
  ('streets', 6, 'Cat 4', '11:30', 25, 'Cat 4', 32),
  ('streets', 6, 'Cat 4', '11:30', 25, 'Collegiate 4', 3),
  ('streets', 7, 'Masters 50+ 1/2/3', '12:15', 28, 'Masters 50+ 1/2/3', 21),
  ('streets', 8, 'Masters 60+/65+', '13:00', 22, 'Masters 60+', 4),
  ('streets', 8, 'Masters 60+/65+', '13:00', 22, 'Masters 65+', 10),
  ('streets', 8, 'Masters 60+/65+', '13:00', 22, 'Women 60+', 2),
  ('streets', 9, 'Cat 3', '13:45', 30, 'Cat 3', 36),
  ('streets', 9, 'Cat 3', '13:45', 30, 'Collegiate 3', 1),
  ('streets', 10, 'Masters 35+ 1/2/3', '14:30', 30, 'Masters 35+ 1/2/3', 22),
  ('streets', 11, 'Women Pro/1/2/3', '15:15', 30, 'Women Pro/1/2/3', 11),
  ('streets', 12, 'Pro/1/2', '16:00', 40, 'Pro/1/2', 47),
  ('streets', 12, 'Pro/1/2', '16:00', 40, 'Collegiate 1/2', 6),
  ('twilight', 1, 'Cat 3/4', '17:30', 25, 'Cat 3', 0),
  ('twilight', 1, 'Cat 3/4', '17:30', 25, 'Cat 4', 0),
  ('twilight', 2, 'Women Open', '18:15', 25, 'Women Open', 0),
  ('twilight', 3, 'Pro/1/2', '19:00', 35, 'Pro/1/2', 0);

-- Who races each category, as a birth-year range for an event in 2030.
create temp table demo_categories (category text primary key, sort_order int, women boolean, college boolean, born_from int, born_to int);
insert into demo_categories values
  ('Pro/1/2', 1, false, false, 1988, 2008),
  ('Collegiate 1/2', 2, false, true, 2006, 2011),
  ('Cat 3', 3, false, false, 1975, 2010),
  ('Collegiate 3', 4, false, true, 2006, 2011),
  ('Cat 4', 5, false, false, 1975, 2010),
  ('Collegiate 4', 6, false, true, 2006, 2011),
  ('Novice', 7, false, false, 1970, 2010),
  ('Collegiate 5', 8, false, true, 2006, 2011),
  ('Masters 35+ 1/2/3', 9, false, false, 1975, 1995),
  ('Masters 35+ 3/4', 10, false, false, 1975, 1995),
  ('Masters 50+ 1/2/3', 11, false, false, 1966, 1980),
  ('Masters 50+ 3/4', 12, false, false, 1966, 1980),
  ('Masters 60+', 13, false, false, 1966, 1970),
  ('Masters 65+', 14, false, false, 1950, 1965),
  ('Women Pro/1/2/3', 15, true, false, 1985, 2008),
  ('Women Cat 3', 16, true, false, 1975, 2010),
  ('Women Cat 4/Novice', 17, true, false, 1970, 2010),
  ('Women 40+', 18, true, false, 1970, 1990),
  ('Women 60+', 19, true, false, 1955, 1970),
  ('Collegiate Women 4/5', 20, true, true, 2006, 2011),
  ('Junior Boys 17-18', 21, false, false, 2012, 2013),
  ('Junior Boys 15-16', 22, false, false, 2014, 2015),
  ('Junior Girls 17-18', 23, true, false, 2012, 2013),
  ('Junior Girls 15-16', 24, true, false, 2014, 2015),
  ('Junior Girls 13-14', 25, true, false, 2016, 2017),
  ('Junior Boys 13-14', 26, false, false, 2016, 2017),
  ('Junior Boys 11-12', 27, false, false, 2018, 2019),
  ('Junior Boys 10 & Under', 28, false, false, 2020, 2021),
  ('Women Open', 29, true, false, 1970, 2010);

-- Each category has a pool a quarter larger than its bigger day. Saturday takes the start of the
-- pool and Sunday the end, so most riders race both days and some race only one.
create temp table demo_pools as
select category, sort_order, women, college, born_from, born_to,
  ceil(max(field_size) * 1.25)::int as pool_size
from demo_categories join demo_waves using (category)
where event_key <> 'twilight'
group by category, sort_order, women, college, born_from, born_to;

create temp table demo_riders as
with offsets as (
  select demo_pools.*, sum(pool_size) over (order by sort_order) - pool_size as riders_before
  from demo_pools
),
numbered as (
  select pool.*, position, riders_before + position as rider_no
  from offsets as pool, generate_series(1, pool.pool_size) as position
),
-- 37 shares no factor with 2400 (40 first names x 60 surnames), so every rider gets a different name.
spread as (select numbered.*, rider_no * 37 % 2400 as pick from numbered)
select category, position,
  md5('demo:rider:' || rider_no)::uuid as rider_id,
  (case when women
    then (array['Ada','Bea','Cleo','Dina','Edie','Fern','Gwen','Hana','Iris','Juno','Kit','Lena','Mae','Nell','Opal','Pia','Quinn','Rosa','Sage','Tess','Uma','Vera','Wren','Xena','Yara','Zoe','Alma','Bree','Cora','Della','Esme','Faye','Greta','Hope','Ines','Jade','Kaia','Lula','Mira','Noor'])[pick % 40 + 1]
    else (array['Abe','Bram','Cal','Dev','Eli','Finn','Gus','Hal','Ike','Jax','Kai','Leo','Milo','Ned','Otto','Pax','Rafe','Sol','Teo','Ugo','Vik','Wes','Xan','Yuri','Zed','Ari','Bo','Cy','Dex','Ezra','Flynn','Gil','Hugo','Ivo','Jules','Knox','Lars','Moss','Nico','Oren'])[pick % 40 + 1]
  end) || ' ' ||
  (array['Ashgrove','Birchley','Calder','Dunmore','Elwood','Fairhaven','Glenrock','Hartwell','Ivybridge','Juniper','Kestrel','Larkspur','Marlowe','Northcote','Oakhurst','Pemberly','Quillen','Rookwood','Stonebrook','Thistle','Underhill','Valemont','Westcott','Yarrow','Alderly','Brackenridge','Coldwater','Deepdale','Emberton','Foxhollow','Greywell','Hollins','Inverley','Jessamy','Kingsmere','Lowther','Moorfield','Netherby','Orchardson','Pennick','Quarrington','Redfern','Saltwood','Tamsworth','Upfield','Verrall','Whitlow','Yewdale','Ambersley','Brookhurst','Crestwell','Darnley','Eastleigh','Fenwick','Gorsedale','Hazelmere','Ironside','Kenmore','Lindqvist','Merriweather'])[pick / 40 + 1] as name,
  'D' || (900000 + rider_no) as licence,
  (born_to - pick % (born_to - born_from + 1))::smallint as birth_year,
  case
    when college then (array['Demo State University','Example Tech Cycling','Fixture College'])[pick % 3 + 1]
    when pick % 6 = 0 then null
    else (array['Fogline Racing','Switchback Social','Cattail Cycling','Granite Spoke','Paper Lantern Velo','Echo Ridge Racing','Saltmarsh Wheelers','Lindenhill CC','Copperleaf p/b Demo Coffee','Night Owl Velo','Driftwood Racing','Bluejay Devo','Sundial Cycling','Quarry Road Club','Harbor Light Juniors'])[pick / 7 % 15 + 1]
  end as team
from spread;

insert into public.organizations (id, name)
values (md5('demo:club')::uuid, 'Demo Cycling Club')
on conflict (id) do nothing;

insert into public.events (id, organization_id, name, event_date, venue, timezone, discipline)
select md5('demo:event:' || event_key)::uuid, md5('demo:club')::uuid, name, event_date, venue, 'America/Los_Angeles', discipline
from demo_events
on conflict (id) do nothing;

insert into public.races (id, event_id, name, scheduled_start_ms, lap_count)
select distinct md5('demo:wave:' || wave.event_key || ':' || wave_no)::uuid, md5('demo:event:' || wave.event_key)::uuid, wave_name,
  (extract(epoch from (event.event_date + start_time) at time zone 'America/Los_Angeles') * 1000)::bigint, lap_count
from demo_waves as wave join demo_events as event using (event_key)
on conflict (id) do nothing;

insert into public.categories (id, race_id, name)
select md5('demo:category:' || event_key || ':' || category)::uuid, md5('demo:wave:' || event_key || ':' || wave_no)::uuid, category
from demo_waves
on conflict (race_id, name) do nothing;

insert into public.riders (id, name, organization_id, licence_number, birth_year)
select rider_id, name, md5('demo:club')::uuid, licence, birth_year
from demo_riders
on conflict (id) do nothing;

-- Bibs are the wave number times 100 plus the rider's place on the wave's start list.
-- demo_entries is the seed's exact start list; the timing below uses it too.
create temp table demo_entries as
select md5('demo:event:' || wave.event_key)::uuid as event_id, md5('demo:wave:' || wave.event_key || ':' || wave.wave_no)::uuid as race_id,
  md5('demo:category:' || wave.event_key || ':' || wave.category)::uuid as category_id, rider.rider_id,
  wave.wave_no * 100 + row_number() over (partition by wave.event_key, wave.wave_no order by pool.sort_order, rider.position) as bib,
  rider.team
from demo_waves as wave
join demo_pools as pool using (category)
join demo_riders as rider using (category)
where (wave.event_key = 'hills' and rider.position <= wave.field_size)
   or (wave.event_key = 'streets' and rider.position > pool.pool_size - wave.field_size);

insert into public.entries (event_id, race_id, category_id, rider_id, bib, team)
select event_id, race_id, category_id, rider_id, bib, team from demo_entries
on conflict do nothing;

-- The weekend has been raced: each Hills and Streets wave has a timing device, a gun time and an
-- accepted finish crossing for each finisher, so Wave review shows a finish order. About one rider
-- in twelve has no crossing (a DNF to rule on). Twilight stays untimed for a live timing demo.
-- Only the seed's own waves and entries are timed, and only a wave with no gun time and no crossings
-- when the load starts, so a rerun never touches a wave someone has started or timed by hand.
-- A wave keeps the device it already has (scripts/local-staff.sh may have added one first).
-- Hold off timing writes until this load commits (it runs as one transaction), so no gun time or
-- crossing can land between the check below and the inserts after it.
lock table public.race_starts, public.crossings in share row exclusive mode;
create temp table demo_untimed as
select wave.id from public.races as wave
where wave.id in (select md5('demo:wave:' || event_key || ':' || wave_no)::uuid from demo_waves where event_key <> 'twilight')
  and not exists (select from public.race_starts where race_id = wave.id)
  and not exists (select from public.crossings where race_id = wave.id);

insert into public.race_devices (race_id, device_id, role, active_from_ms)
select wave.id, md5('demo:device:' || wave.id)::uuid, 'primary', 0
from public.races as wave
where wave.id in (select id from demo_untimed)
on conflict do nothing;

insert into public.race_starts (race_id, version, gun_ms, source, entered_by)
select wave.id, 1, wave.scheduled_start_ms + 60000, 'starter_phone', md5('demo:starter')::uuid
from public.races as wave
where wave.id in (select id from demo_untimed)
on conflict do nothing;

-- Road waves string out over minutes; criterium waves finish in a bunch sprint.
insert into public.crossings (crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms,
  clock_offset_ms, source, state, device_id, operator_id, device_seq)
select md5('demo:crossing:' || race_id || ':' || bib)::uuid, 1, md5('demo:crossing-client:' || race_id || ':' || bib)::uuid,
  race_id, bib, finish_ms, finish_ms, 0, 'manual', 'accepted', device_id, md5('demo:timer')::uuid, place
from (
  select finisher.*, finisher.gun_ms + finisher.lap_count * case when finisher.road then 1500000 else 120000 end
    + case when finisher.road then (power(place, 1.6) * 1200)::bigint else place * 300 end + finisher.jitter as finish_ms
  from (
    select entry.race_id, entry.bib, start.gun_ms, wave.lap_count, device.device_id,
      wave.event_id = md5('demo:event:hills')::uuid as road,
      ('x' || substr(md5('demo:jitter:' || entry.race_id || ':' || entry.rider_id), 1, 4))::bit(16)::int % 200 as jitter,
      row_number() over (partition by entry.race_id order by md5('demo:finish:' || entry.race_id || ':' || entry.rider_id)) as place
    from public.entries as entry
    join public.races as wave on wave.id = entry.race_id
    -- Only a gun time this seed wrote, never one staff recorded meanwhile.
    join public.race_starts as start on start.race_id = wave.id and start.version = 1
      and start.entered_by = md5('demo:starter')::uuid
    join public.race_devices as device on device.race_id = wave.id and device.role = 'primary'
    where wave.id in (select id from demo_untimed)
      -- Only the seed's own entries, exactly as seeded.
      and exists (select from demo_entries as seeded
        where (seeded.race_id, seeded.rider_id, seeded.category_id, seeded.bib)
          = (entry.race_id, entry.rider_id, entry.category_id, entry.bib))
      and ('x' || substr(md5('demo:dnf:' || entry.race_id || ':' || entry.rider_id), 1, 4))::bit(16)::int % 12 <> 0
  ) as finisher
) as timed
on conflict do nothing;

drop table demo_events, demo_waves, demo_categories, demo_pools, demo_riders, demo_entries, demo_untimed;
