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

create function public.replace_race_device(
  wave_id uuid,
  expected_device_id uuid,
  replacement_device_id uuid,
  handoff_ms bigint
)
returns void
language plpgsql
set search_path = ''
as $$
begin
  update public.race_devices as device
  set active_to_ms = handoff_ms
  where device.race_id = wave_id
    and device.device_id = expected_device_id
    and device.active_to_ms is null;

  if not found then
    raise exception 'The expected device is no longer active in this wave' using errcode = '55000';
  end if;

  insert into public.race_devices (race_id, device_id, role, active_from_ms)
  values (wave_id, replacement_device_id, 'replacement', handoff_ms);
end;
$$;

revoke all on function public.replace_race_device(uuid, uuid, uuid, bigint)
  from public, anon, authenticated, service_role;
