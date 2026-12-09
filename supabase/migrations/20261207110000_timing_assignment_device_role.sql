-- Tell the timer which open assignment is a replacement, so the approved phone
-- can record new crossings and the previous phone only syncs its queue.
drop function public.list_my_timing_assignments();
create function public.list_my_timing_assignments()
returns table (
  race_id uuid,
  device_id uuid,
  event_name text,
  wave_name text,
  active_from_ms bigint,
  gun_time_ms bigint,
  role text
)
language sql
stable
security definer
set search_path = ''
as $$
  select binding.race_id, binding.device_id, event.name, wave.name,
    device.active_from_ms, start.gun_ms, device.role
  from public.race_device_timers as binding
  join public.race_devices as device using (race_id, device_id)
  join public.races as wave on wave.id = binding.race_id
  join public.events as event on event.id = binding.event_id
  left join lateral (
    select gun_ms
    from public.race_starts
    where race_id = binding.race_id
    order by version desc
    limit 1
  ) as start on true
  where binding.timer_id = (select auth.uid())
    and device.active_to_ms is null
  order by event.event_date, wave.scheduled_start_ms, binding.race_id;
$$;

revoke all on function public.list_my_timing_assignments()
  from public, anon, authenticated, service_role;
grant execute on function public.list_my_timing_assignments() to authenticated;
