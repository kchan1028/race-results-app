-- Riders belong to the organization that imported them, so one club's import can never create or
-- change another club's rider records (project owner decision, 2026-12-05). Riders made before
-- imports (fixtures) have no organization and keep the global licence rule.
alter table public.riders add column organization_id uuid references public.organizations (id);

drop index public.riders_licence_number_key;

create unique index riders_organization_licence_key
  on public.riders (organization_id, lower(licence_number))
  where licence_number is not null and organization_id is not null;

create unique index riders_unowned_licence_key
  on public.riders (lower(licence_number))
  where licence_number is not null and organization_id is null;

create index riders_organization_id_idx on public.riders (organization_id);
