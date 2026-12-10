create function public.list_my_staff_tools()
returns text[]
language sql stable security definer
set search_path = ''
as $$
  with roles as (
    select staff.role
    from public.event_staff_assignments as staff
    where staff.user_id = (select auth.uid())
  )
  select array_remove(array[
    case when exists (select from roles where role = 'starter') then 'start' end,
    case when exists (select from roles where role = 'timer') then 'time' end,
    case when exists (select from roles where role = 'official') then 'review' end,
    case when exists (
      select from public.organization_organizers where user_id = (select auth.uid())
    ) then 'events' end,
    case when exists (select from roles where role = 'organizer') then 'import' end
  ], null);
$$;

revoke all on function public.list_my_staff_tools() from public, anon, authenticated, service_role;
grant execute on function public.list_my_staff_tools() to authenticated;
