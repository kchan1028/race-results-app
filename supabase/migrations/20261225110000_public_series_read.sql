-- Everything the server needs to work out a series' public standings. Only released results of public,
-- published events are returned; a series with no such event reads as unknown. A rider hidden from
-- public results keeps their place in the scoring, but their name and team are not returned.
create function timing_private.read_public_series(target_series uuid)
returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', series.id, 'name', series.name, 'club', organization.name,
    'points', coalesce((
      select jsonb_agg(jsonb_build_object('place', award.place, 'points', award.points) order by award.place)
      from public.series_points as award where award.series_id = series.id
    ), '[]'::jsonb),
    'tie_breaks', coalesce((
      select jsonb_agg(tie_break.rule order by tie_break.sort_order)
      from public.series_tie_breaks as tie_break where tie_break.series_id = series.id
    ), '[]'::jsonb),
    'events', visible.events
  )
  from public.series as series
  join public.organizations as organization on organization.id = series.organization_id
  cross join lateral (
    -- Oldest first: the last event decides the "best last result" tie-break.
    select jsonb_agg(jsonb_build_object(
      'id', event.id, 'name', event.name, 'event_date', event.event_date, 'venue', event.venue,
      'discipline', event.discipline, 'points_multiplier', member.points_multiplier,
      'waves', coalesce((
        select jsonb_agg(jsonb_build_object(
          'snapshot', timing_private.frozen_wave_payload(wave.id, wave.published_snapshot_seq),
          'categories', (
            select jsonb_agg(jsonb_build_object('id', category.id, 'name', category.name))
            from public.categories as category where category.race_id = wave.id
          ),
          'riders', coalesce((
            select jsonb_agg(jsonb_build_object(
              'bib', saved.bib, 'rider_id', saved.rider_id,
              'name', case when not rider.hide_from_public_results then rider.name end,
              'team', case when not rider.hide_from_public_results then entry.team end
            ))
            from public.result_snapshots as snapshot
            cross join lateral jsonb_to_recordset(snapshot.scoring_roster) as saved(entry_id uuid, rider_id uuid, bib integer)
            join public.riders as rider on rider.id = saved.rider_id
            left join public.entries as entry on entry.id = saved.entry_id and entry.event_id = event.id
              and entry.rider_id = saved.rider_id
            where snapshot.race_id = wave.id and snapshot.seq = wave.published_snapshot_seq
          ), '[]'::jsonb)
        ) order by wave.scheduled_start_ms, wave.id)
        from public.races as wave where wave.event_id = event.id and wave.published_snapshot_seq is not null
      ), '[]'::jsonb)
    ) order by event.event_date,
      (select min(wave.scheduled_start_ms) from public.races as wave where wave.event_id = event.id), event.id) as events
    from public.series_events as member
    join public.events as event on event.id = member.event_id
    where member.series_id = series.id and event.public_visibility and event.published
  ) as visible
  where series.id = target_series and visible.events is not null;
$$;

revoke all on function timing_private.read_public_series(uuid) from public, anon, authenticated, service_role;
grant execute on function timing_private.read_public_series(uuid) to race_freeze_executor;
