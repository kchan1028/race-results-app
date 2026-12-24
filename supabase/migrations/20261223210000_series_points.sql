-- Stored for a later standings pass. No function reads or writes these tables.

alter table public.events
  add constraint events_organization_id_id_key unique (organization_id, id);

create table public.series (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  name text not null check (btrim(name) <> ''),
  unique (organization_id, id)
);

create table public.series_points (
  series_id uuid not null references public.series (id),
  place integer not null check (place > 0),
  points integer not null check (points >= 0),
  primary key (series_id, place)
);

create table public.series_tie_breaks (
  series_id uuid not null references public.series (id),
  sort_order integer not null check (sort_order > 0),
  rule text not null check (btrim(rule) <> ''),
  primary key (series_id, sort_order),
  unique (series_id, rule)
);

create table public.series_events (
  event_id uuid primary key,
  series_id uuid not null,
  organization_id uuid not null,
  points_multiplier integer not null default 1 check (points_multiplier > 0),
  foreign key (organization_id, series_id) references public.series (organization_id, id),
  foreign key (organization_id, event_id) references public.events (organization_id, id)
);

create index series_events_series_id_idx on public.series_events (series_id);

alter table public.series enable row level security;
alter table public.series_points enable row level security;
alter table public.series_tie_breaks enable row level security;
alter table public.series_events enable row level security;

-- Role grants and policies will be added with sign-in.
revoke all on public.series, public.series_points, public.series_tie_breaks, public.series_events
  from public, anon, authenticated, service_role;
