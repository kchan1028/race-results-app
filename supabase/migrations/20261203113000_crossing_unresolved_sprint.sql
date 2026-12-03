alter table public.crossings
  add column unresolved_sprint boolean not null default false,
  add constraint crossings_unresolved_sprint_correction
    check (
      not unresolved_sprint
      or (version > 1 and bib is null and source = 'manual' and state = 'accepted' and not deleted)
    );
