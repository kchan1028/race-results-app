create table public.crossings (
  crossing_id uuid not null,
  version integer not null check (version > 0),
  client_id uuid not null unique,
  race_id uuid not null references public.races (id),
  previous_version integer generated always as (nullif(version - 1, 0)) stored,
  bib integer check (bib > 0),
  captured_at_ms bigint not null check (captured_at_ms >= 0),
  crossed_at_ms bigint check (crossed_at_ms >= 0),
  has_measured_time boolean generated always as (crossed_at_ms is not null) stored,
  clock_offset_ms integer not null,
  received_at timestamptz not null default clock_timestamp(),
  source text not null check (source in ('manual', 'cv', 'chip')),
  confidence numeric check (confidence between 0 and 1),
  state text not null check (state in ('proposed', 'accepted', 'rejected')),
  device_id uuid not null,
  operator_id uuid not null,
  media_reference text,
  deleted boolean not null default false,
  insert_before_crossing_id uuid,
  insert_before_version integer,
  anchor_is_measured boolean generated always as (true) stored,
  primary key (crossing_id, version),
  unique (race_id, crossing_id, version),
  foreign key (race_id, crossing_id, previous_version)
    references public.crossings (race_id, crossing_id, version),
  unique (race_id, crossing_id, version, has_measured_time),
  foreign key (race_id, insert_before_crossing_id, insert_before_version, anchor_is_measured)
    references public.crossings (race_id, crossing_id, version, has_measured_time),
  check ((insert_before_crossing_id is null) = (insert_before_version is null)),
  check (insert_before_crossing_id is null or crossed_at_ms is null),
  check (insert_before_crossing_id is distinct from crossing_id),
  check (deleted or crossed_at_ms is not null or insert_before_crossing_id is not null),
  check (version > 1 or not deleted)
);

create function public.reject_crossing_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Crossings are append-only' using errcode = '55000';
end;
$$;

create trigger crossings_append_only
before update or delete or truncate on public.crossings
for each statement execute function public.reject_crossing_mutation();

alter table public.crossings enable row level security;
revoke all on public.crossings from public, anon, authenticated, service_role;
revoke all on function public.reject_crossing_mutation()
  from public, anon, authenticated, service_role;
