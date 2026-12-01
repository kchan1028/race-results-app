create schema if not exists extensions;
create extension if not exists btree_gist with schema extensions;

create table public.race_devices (
  race_id uuid not null references public.races (id),
  device_id uuid not null,
  role text not null check (role in ('primary', 'replacement')),
  active_from_ms bigint not null check (active_from_ms >= 0),
  active_to_ms bigint,
  primary key (race_id, device_id),
  check (active_to_ms is null or active_to_ms > active_from_ms),
  exclude using gist (
    race_id with =,
    int8range(active_from_ms, active_to_ms, '[)') with &&
  )
);

create unique index race_devices_one_primary_idx
  on public.race_devices (race_id) where role = 'primary';

alter table public.race_devices enable row level security;
revoke all on public.race_devices from public, anon, authenticated, service_role;
