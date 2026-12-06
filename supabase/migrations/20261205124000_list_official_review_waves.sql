create function public.list_my_review_waves()
returns table (race_id uuid, event_name text, event_date date, wave_name text)
language sql stable security definer
set search_path = ''
as $$
  select wave.id, event.name, event.event_date, wave.name
  from public.event_staff_assignments as assignment
  join public.events as event on event.id = assignment.event_id
  join public.races as wave on wave.event_id = event.id
  where assignment.user_id = (select auth.uid()) and assignment.role = 'official'
  order by event.event_date, wave.scheduled_start_ms, wave.id;
$$;

revoke all on function public.list_my_review_waves() from public, anon, authenticated, service_role;
grant execute on function public.list_my_review_waves() to authenticated;
