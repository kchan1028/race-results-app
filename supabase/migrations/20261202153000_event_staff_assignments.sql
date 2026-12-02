create table public.event_staff_assignments (
  event_id uuid not null references public.events (id),
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null check (role in ('timer', 'official')),
  primary key (event_id, user_id, role)
);

create index event_staff_assignments_user_idx on public.event_staff_assignments (user_id);

alter table public.event_staff_assignments enable row level security;
revoke all on public.event_staff_assignments from public, anon, authenticated, service_role;
