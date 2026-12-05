-- Rider fields kept by the registration import (club design D8). They are private: API roles have
-- no access to riders, and public pages show only name, team and category.
alter table public.riders
  -- Stored already trimmed: no whitespace of any kind (spaces, tabs, line breaks).
  add column licence_number text check (licence_number <> '' and licence_number !~ '[[:space:]]'),
  add column birth_year smallint check (birth_year between 1900 and 2100);

-- Re-imports match riders on licence, case-insensitively. A missing licence never matches.
create unique index riders_licence_number_key on public.riders (lower(licence_number))
  where licence_number is not null;

-- Organizers import registrations for their events (product.md roles).
alter table public.event_staff_assignments drop constraint event_staff_assignments_role_check;
alter table public.event_staff_assignments
  add constraint event_staff_assignments_role_check check (role in ('timer', 'official', 'organizer'));
