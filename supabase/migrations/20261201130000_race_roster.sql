create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (btrim(name) <> '')
);

create table public.events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  name text not null check (btrim(name) <> ''),
  event_date date not null,
  venue text not null check (btrim(venue) <> ''),
  timezone text not null check (btrim(timezone) <> ''),
  discipline text not null check (discipline in ('road', 'criterium'))
);

create table public.races (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events (id),
  name text not null check (btrim(name) <> ''),
  scheduled_start_ms bigint not null check (scheduled_start_ms >= 0),
  lap_count integer check (lap_count > 0),
  distance_meters integer check (distance_meters > 0),
  check (lap_count is not null or distance_meters is not null),
  unique (event_id, id)
);

create table public.categories (
  id uuid primary key default gen_random_uuid(),
  race_id uuid not null references public.races (id),
  name text not null check (btrim(name) <> ''),
  unique (race_id, name),
  unique (race_id, id)
);

create table public.riders (
  id uuid primary key default gen_random_uuid(),
  name text not null check (btrim(name) <> '')
);

create table public.entries (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null,
  race_id uuid not null,
  category_id uuid not null,
  rider_id uuid not null references public.riders (id),
  bib integer not null check (bib > 0),
  team text,
  foreign key (event_id, race_id) references public.races (event_id, id),
  foreign key (race_id, category_id) references public.categories (race_id, id),
  unique (event_id, bib),
  unique (race_id, rider_id)
);

create index events_organization_id_idx on public.events (organization_id);
create index entries_race_category_idx on public.entries (race_id, category_id);
create index entries_rider_id_idx on public.entries (rider_id);

alter table public.organizations enable row level security;
alter table public.events enable row level security;
alter table public.races enable row level security;
alter table public.categories enable row level security;
alter table public.riders enable row level security;
alter table public.entries enable row level security;

-- Role grants and policies will be added with sign-in.
revoke all on public.organizations, public.events, public.races, public.categories,
  public.riders, public.entries from public, anon, authenticated, service_role;
