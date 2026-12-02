-- Synthetic event days for local development and rehearsal.
do $$
declare
  club_id constant uuid := '503d0000-0000-4000-8000-000000000001';
  hills_id constant uuid := '503d0000-0000-4000-8000-000000000002';
  streets_id constant uuid := '503d0000-0000-4000-8000-000000000003';
  hills_wave_id constant uuid := '503d0000-0000-4000-8000-000000000004';
  streets_wave_id constant uuid := '503d0000-0000-4000-8000-000000000005';
begin
  insert into public.organizations (id, name)
  values (club_id, 'Fixture Club')
  on conflict (id) do nothing;

  insert into public.events (id, organization_id, name, event_date, venue, timezone, discipline)
  values
    (hills_id, club_id, 'Fixture Hills', '2030-04-06', 'Fixture Park', 'America/Los_Angeles', 'road'),
    (streets_id, club_id, 'Fixture Streets', '2030-04-07', 'Fixture Park', 'America/Los_Angeles', 'criterium')
  on conflict (id) do nothing;

  insert into public.races (id, event_id, name, scheduled_start_ms, lap_count)
  values
    (hills_wave_id, hills_id, 'Road wave', 1901721600000, 3),
    (streets_wave_id, streets_id, 'Criterium wave', 1901808000000, 24)
  on conflict (id) do nothing;

  insert into public.categories (race_id, name)
  values (hills_wave_id, 'A'), (hills_wave_id, 'B'), (streets_wave_id, 'A')
  on conflict (race_id, name) do nothing;
end
$$;
