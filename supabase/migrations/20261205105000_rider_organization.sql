-- Riders belong to the organization that imported them, so one club's import can never create or
-- change another club's rider records (project owner decision, 2026-12-05). Riders made before
-- imports (fixtures) have no organization and keep the global licence rule.
alter table public.riders add column organization_id uuid references public.organizations (id);

-- Riders whose entries all belong to one organization join it, so re-imports keep their IDs.
update public.riders as rider
set organization_id = owner.organization_id
from (
  select entry.rider_id, min(event.organization_id::text)::uuid as organization_id
  from public.entries as entry
  join public.events as event on event.id = entry.event_id
  group by entry.rider_id
  having count(distinct event.organization_id) = 1
) as owner
where owner.rider_id = rider.id;

drop index public.riders_licence_number_key;

create unique index riders_organization_licence_key
  on public.riders (organization_id, lower(licence_number))
  where licence_number is not null and organization_id is not null;

create unique index riders_unowned_licence_key
  on public.riders (lower(licence_number))
  where licence_number is not null and organization_id is null;

create index riders_organization_id_idx on public.riders (organization_id);
