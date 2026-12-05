-- Rider fields kept by the registration import (club design D8). They are private: API roles have
-- no access to riders, and public pages show only name, team and category.
alter table public.riders
  add column licence_number text check (licence_number is null or btrim(licence_number) <> ''),
  add column birth_year smallint check (birth_year between 1900 and 2100);

-- Re-imports match riders on licence, case-insensitively. A blank licence never matches.
create unique index riders_licence_number_key on public.riders (lower(btrim(licence_number)))
  where licence_number is not null;

-- Organizers import registrations for their events (product.md roles).
alter table public.event_staff_assignments drop constraint event_staff_assignments_role_check;
alter table public.event_staff_assignments
  add constraint event_staff_assignments_role_check check (role in ('timer', 'official', 'organizer'));
