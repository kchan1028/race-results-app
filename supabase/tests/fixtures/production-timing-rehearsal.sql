\getenv fixture_db_password POSTGRES_PASSWORD
create role fixture_freeze login password :'fixture_db_password';
grant race_freeze_executor to fixture_freeze;

insert into auth.users (id) values
  ('10000000-0000-4000-8000-000000000001'),
  ('10000000-0000-4000-8000-000000000002'),
  ('10000000-0000-4000-8000-000000000003');
insert into public.organizations (id, name) values ('20000000-0000-4000-8000-000000000001', 'Fixture club');
insert into public.events (id, organization_id, name, event_date, venue, timezone, discipline)
values ('20000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001', 'Fixture crit', '2030-04-07', 'Fixture park', 'America/Los_Angeles', 'criterium');
insert into public.races (id, event_id, name, scheduled_start_ms, lap_count)
values ('20000000-0000-4000-8000-000000000003', '20000000-0000-4000-8000-000000000002', 'Fixture wave', 1000, 24);
insert into public.categories (id, race_id, name) values ('20000000-0000-4000-8000-000000000004', '20000000-0000-4000-8000-000000000003', 'A');
insert into public.event_staff_assignments (event_id, user_id, role) values
  ('20000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','official'),
  ('20000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000002','timer'),
  ('20000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000003','starter');
do $$
declare
  bib integer;
  rider uuid;
begin
  for bib in 101..103 loop
    insert into public.riders(name) values ('Fixture rider ' || bib) returning id into rider;
    insert into public.entries (event_id, race_id, category_id, rider_id, bib)
    values ('20000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000003','20000000-0000-4000-8000-000000000004',rider,bib);
  end loop;
end $$;
insert into public.race_confirmations (race_id,observer_name,confirmed_by,ruling_watermark)
values ('20000000-0000-4000-8000-000000000003','Fixture observer','10000000-0000-4000-8000-000000000001','{}');
insert into public.race_devices (race_id,device_id,role,active_from_ms)
values ('20000000-0000-4000-8000-000000000003','20000000-0000-4000-8000-000000000005','primary',1000);
update public.races set preselected_for_shadow = true;
do $$
declare
  bib integer;
  rider uuid;
begin
  for bib in 104..112 loop
    insert into public.riders(name) values ('Fixture rider ' || bib) returning id into rider;
    insert into public.entries (event_id, race_id, category_id, rider_id, bib)
    values ('20000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000003','20000000-0000-4000-8000-000000000004',rider,bib);
  end loop;
end $$;

insert into public.race_device_timers(race_id,device_id,event_id,timer_id)
values ('20000000-0000-4000-8000-000000000003','20000000-0000-4000-8000-000000000005',
        '20000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000002');

-- A second wave with no problems, which its timer's phone gets approved without an official.
insert into public.races (id, event_id, name, scheduled_start_ms, lap_count)
values ('20000000-0000-4000-8000-000000000006', '20000000-0000-4000-8000-000000000002', 'Clean wave', 1000, 24);
insert into public.categories (id, race_id, name) values ('20000000-0000-4000-8000-000000000007', '20000000-0000-4000-8000-000000000006', 'B');
do $$
declare
  bib integer;
  rider uuid;
begin
  for bib in 201..203 loop
    insert into public.riders(name) values ('Fixture rider ' || bib) returning id into rider;
    insert into public.entries (event_id, race_id, category_id, rider_id, bib)
    values ('20000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000006','20000000-0000-4000-8000-000000000007',rider,bib);
  end loop;
end $$;
insert into public.race_devices (race_id,device_id,role,active_from_ms)
values ('20000000-0000-4000-8000-000000000006','20000000-0000-4000-8000-000000000008','primary',1000);
insert into public.race_device_timers(race_id,device_id,event_id,timer_id)
values ('20000000-0000-4000-8000-000000000006','20000000-0000-4000-8000-000000000008',
        '20000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000002');

-- The event counts double in a series. An organizer publishes it and releases both waves.
insert into auth.users (id) values ('10000000-0000-4000-8000-000000000004');
insert into public.organization_organizers (organization_id, user_id)
values ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000004');
insert into public.series (id, organization_id, name)
values ('20000000-0000-4000-8000-000000000009', '20000000-0000-4000-8000-000000000001', 'Fixture series');
insert into public.series_points (series_id, place, points)
values ('20000000-0000-4000-8000-000000000009', 1, 20), ('20000000-0000-4000-8000-000000000009', 2, 17);
insert into public.series_events (event_id, series_id, organization_id, points_multiplier)
values ('20000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000009',
        '20000000-0000-4000-8000-000000000001', 2);
