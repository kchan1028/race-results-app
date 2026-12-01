create table public.race_starts (
  race_id uuid not null references public.races (id),
  version integer not null check (version > 0),
  previous_version integer generated always as (nullif(version - 1, 0)) stored,
  gun_ms bigint not null check (gun_ms >= 0),
  source text not null check (source in ('starter_phone', 'radio')),
  entered_by uuid not null,
  primary key (race_id, version),
  foreign key (race_id, previous_version) references public.race_starts (race_id, version)
);

create function public.reject_race_start_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Race starts are append-only' using errcode = '55000';
end;
$$;

create trigger race_starts_append_only
before update or delete or truncate on public.race_starts
for each statement execute function public.reject_race_start_mutation();

alter table public.race_starts enable row level security;
revoke all on public.race_starts from public, anon, authenticated, service_role;
revoke all on function public.reject_race_start_mutation()
  from public, anon, authenticated, service_role;
