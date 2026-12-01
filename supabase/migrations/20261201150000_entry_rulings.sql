create table public.entry_rulings (
  entry_id uuid not null references public.entries (id),
  version integer not null check (version > 0),
  previous_version integer generated always as (nullif(version - 1, 0)) stored,
  client_id uuid not null unique,
  kind text not null check (kind in ('clear', 'laps_down', 'pulled', 'dns', 'dnf', 'dq', 'otl', 'free_lap')),
  laps_down integer check (laps_down > 0),
  pull_lap integer check (pull_lap >= 0),
  pull_order integer check (pull_order > 0),
  free_lap_reason text check (btrim(free_lap_reason) <> ''),
  source text not null check (source in ('timer', 'video', 'judge')),
  made_by uuid not null,
  made_at_ms bigint not null check (made_at_ms >= 0),
  primary key (entry_id, version),
  foreign key (entry_id, previous_version) references public.entry_rulings (entry_id, version),
  check ((kind = 'laps_down') = (laps_down is not null)),
  check ((kind = 'pulled') = (pull_lap is not null)),
  check ((kind = 'pulled') = (pull_order is not null)),
  check ((kind = 'free_lap') = (free_lap_reason is not null)),
  check (version > 1 or kind <> 'clear')
);

create function public.reject_ruling_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Entry rulings are append-only' using errcode = '55000';
end;
$$;

create trigger entry_rulings_append_only
before update or delete or truncate on public.entry_rulings
for each statement execute function public.reject_ruling_mutation();

alter table public.entry_rulings enable row level security;
revoke all on public.entry_rulings from public, anon, authenticated, service_role;
revoke all on function public.reject_ruling_mutation()
  from public, anon, authenticated, service_role;
