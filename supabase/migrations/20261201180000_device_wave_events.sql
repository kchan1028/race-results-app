create table public.device_wave_events (
  client_id uuid primary key,
  race_id uuid not null,
  device_id uuid not null,
  kind text not null check (kind in ('end', 'resume')),
  crossing_count integer check (crossing_count >= 0),
  last_seq bigint check (last_seq >= 0),
  captured_at_ms bigint not null check (captured_at_ms >= 0),
  received_at timestamptz not null default clock_timestamp(),
  source text not null check (source in ('device', 'paper')),
  entered_by uuid not null,
  foreign key (race_id, device_id) references public.race_devices (race_id, device_id),
  check ((kind = 'end') = (crossing_count is not null)),
  check ((kind = 'end' and source = 'device') = (last_seq is not null)),
  check (source <> 'paper' or kind = 'end'),
  check (last_seq is null or crossing_count <= last_seq)
);

create index device_wave_events_receipt_idx
  on public.device_wave_events (race_id, device_id, source, received_at desc, client_id desc);

create function public.reject_device_wave_event_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Device wave events are append-only' using errcode = '55000';
end;
$$;

create trigger device_wave_events_append_only
before update or delete or truncate on public.device_wave_events
for each statement execute function public.reject_device_wave_event_mutation();

alter table public.device_wave_events enable row level security;
revoke all on public.device_wave_events from public, anon, authenticated, service_role;
revoke all on function public.reject_device_wave_event_mutation()
  from public, anon, authenticated, service_role;
