create table public.race_device_timers (
  race_id uuid not null,
  device_id uuid not null,
  event_id uuid not null,
  timer_id uuid not null,
  staff_role text generated always as ('timer'::text) stored,
  primary key (race_id, device_id),
  foreign key (race_id, device_id) references public.race_devices (race_id, device_id) on delete cascade,
  foreign key (event_id, race_id) references public.races (event_id, id),
  foreign key (event_id, timer_id, staff_role)
    references public.event_staff_assignments (event_id, user_id, role) on delete cascade
);

create index race_device_timers_event_timer_idx on public.race_device_timers (event_id, timer_id);

alter table public.race_device_timers enable row level security;
revoke all on public.race_device_timers from public, anon, authenticated, service_role;
