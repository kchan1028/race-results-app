-- Waves an assigned official can still switch to a replacement phone.
create function public.list_my_open_device_handoffs()
returns table (
  race_id uuid,
  event_name text,
  event_date date,
  wave_name text,
  device_id uuid
)
language sql
stable
security definer
set search_path = ''
as $$
  select wave.id, event.name, event.event_date, wave.name, device.device_id
  from public.event_staff_assignments as assignment
  join public.events as event on event.id = assignment.event_id
  join public.races as wave on wave.event_id = event.id
  join public.race_devices as device
    on device.race_id = wave.id and device.active_to_ms is null
  join public.race_device_timers as binding
    on binding.race_id = device.race_id and binding.device_id = device.device_id
  where assignment.user_id = (select auth.uid())
    and assignment.role = 'official'
    and not exists (select from public.result_snapshots where race_id = wave.id)
  order by event.event_date, wave.scheduled_start_ms, wave.id;
$$;

revoke all on function public.list_my_open_device_handoffs()
  from public, anon, authenticated, service_role;
grant execute on function public.list_my_open_device_handoffs() to authenticated;
