create function timing_private.wave_wrap_up_evidence(wave_id uuid)
returns table (discipline text, gun_time_ms bigint, lap_confirmation text, device_evidence jsonb)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    event.discipline,
    (
      select start.gun_ms
      from public.race_starts as start
      where start.race_id = race.id
      order by start.version desc
      limit 1
    ),
    case
      when event.discipline <> 'criterium' then 'missing'
      when exists (
        select from public.race_confirmations as confirmation
        where confirmation.race_id = race.id
          and confirmation.ruling_watermark = timing_private.current_ruling_watermark(race.id)
      ) then 'current'
      when exists (
        select from public.race_confirmations as confirmation
        where confirmation.race_id = race.id
      ) then 'stale'
      else 'missing'
    end,
    coalesce((
      select jsonb_agg(to_jsonb(evidence) order by evidence.device_id)
      from timing_private.device_finish_evidence_status(race.id) as evidence
    ), '[]'::jsonb)
  from public.races as race
  join public.events as event on event.id = race.event_id
  where race.id = wave_id;
$$;

revoke all on function timing_private.wave_wrap_up_evidence(uuid)
  from public, anon, authenticated, service_role;
