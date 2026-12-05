-- Let the registration screen choose a target without granting access to the event tables.
create function public.list_my_import_events()
returns table (
  event_id uuid,
  event_name text,
  event_date date
)
language sql
stable
security definer
set search_path = ''
as $$
  select event.id, event.name, event.event_date
  from public.event_staff_assignments as assignment
  join public.events as event on event.id = assignment.event_id
  where assignment.user_id = (select auth.uid())
    and assignment.role = 'organizer'
  order by event.event_date desc, event.name, event.id;
$$;

revoke all on function public.list_my_import_events()
  from public, anon, authenticated, service_role;
grant execute on function public.list_my_import_events() to authenticated;
