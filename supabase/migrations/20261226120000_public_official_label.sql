-- The first events are a pilot: the paper backup is their official result, so the public page keeps saying
-- Provisional even after an official signs off. Every event is a pilot until the project owner changes it here.
alter table public.events add column pilot boolean not null default true;

-- Unchanged except that each wave says whether its results are official.
create or replace function timing_private.read_public_event(target_event uuid)
returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', event.id, 'name', event.name, 'event_date', event.event_date, 'venue', event.venue,
    'club', organization.name, 'discipline', event.discipline, 'timezone', event.timezone,
    'series', (
      select jsonb_build_object('id', series.id, 'name', series.name)
      from public.series_events as member join public.series as series on series.id = member.series_id
      where member.event_id = event.id
    ),
    'waves', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', wave.id, 'name', wave.name, 'scheduled_start_ms', wave.scheduled_start_ms,
        'has_results', wave.published_snapshot_seq is not null,
        'official', wave.official_snapshot_seq is not null and not event.pilot, 'categories', coalesce((
          select jsonb_agg(jsonb_build_object('id', category.id, 'name', category.name) order by category.name)
          from public.categories as category where category.race_id = wave.id
        ), '[]'::jsonb)
      ) order by wave.scheduled_start_ms, wave.id)
      from public.races as wave where wave.event_id = event.id
    ), '[]'::jsonb)
  )
  from public.events as event
  join public.organizations as organization on organization.id = event.organization_id
  where event.id = target_event and event.public_visibility and event.published;
$$;
