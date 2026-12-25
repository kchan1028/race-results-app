-- Pins what the browser's API roles can reach. A migration that grants more fails here,
-- so any new table access or function has to be added below on purpose.
-- Every check uses effective privileges, so access through PUBLIC or an inherited role counts too.
begin;

do $$
declare
  unexpected text;
begin
  select string_agg(c.relname, ', ') into unexpected
  from pg_class as c join pg_namespace as n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity;
  if unexpected is not null then
    raise exception 'Public tables without row-level security: %', unexpected;
  end if;

  select string_agg(format('%s %s on %s', api.role, privilege, c.relname), '; ') into unexpected
  from pg_class as c
  join pg_namespace as n on n.oid = c.relnamespace
  cross join (values ('anon'), ('authenticated')) as api (role)
  cross join (values ('USAGE'), ('SELECT'), ('UPDATE')) as privileges (privilege)
  where n.nspname = 'public' and c.relkind = 'S'
    and has_sequence_privilege(api.role, c.oid, privilege);
  if unexpected is not null then
    raise exception 'API roles hold sequence privileges: %', unexpected;
  end if;

  -- No table or view privilege of any kind.
  select string_agg(format('%s %s on %s', api.role, privilege, c.relname), '; ') into unexpected
  from pg_class as c
  join pg_namespace as n on n.oid = c.relnamespace
  cross join (values ('anon'), ('authenticated')) as api (role)
  cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE'), ('REFERENCES'), ('TRIGGER')) as privileges (privilege)
  where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm', 'f')
    and has_table_privilege(api.role, c.oid, privilege);
  if unexpected is not null then
    raise exception 'API roles hold table privileges: %', unexpected;
  end if;

  -- Signed-in timers write crossings and device reports column by column, and read back only retry ids.
  select string_agg(format('%s %s %s.%s', api.role, privilege, c.relname, a.attname), '; '
      order by api.role, privilege, c.relname, a.attname) into unexpected
  from pg_class as c
  join pg_namespace as n on n.oid = c.relnamespace
  join pg_attribute as a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
  cross join (values ('anon'), ('authenticated')) as api (role)
  cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('REFERENCES')) as privileges (privilege)
  where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm', 'f')
    and has_column_privilege(api.role, c.oid, a.attnum, privilege)
    and (api.role, c.relname::text, privilege, a.attname::text) not in (
      select 'authenticated', 'crossings', 'INSERT', unnest(array['bib', 'captured_at_ms', 'client_id',
        'clock_offset_ms', 'confidence', 'crossed_at_ms', 'crossing_id', 'deleted', 'device_id', 'device_seq',
        'media_reference', 'operator_id', 'race_id', 'source', 'state', 'unresolved_sprint', 'version'])
      union all select 'authenticated', 'crossings', 'SELECT', unnest(array['client_id', 'device_id', 'operator_id', 'race_id'])
      union all select 'authenticated', 'device_wave_events', 'INSERT', unnest(array['captured_at_ms', 'client_id',
        'crossing_count', 'device_id', 'entered_by', 'kind', 'last_seq', 'race_id', 'source'])
      union all select 'authenticated', 'device_wave_events', 'SELECT', unnest(array['client_id', 'device_id', 'entered_by', 'race_id']));
  if unexpected is not null then
    raise exception 'Unexpected column privileges for API roles: %', unexpected;
  end if;

  select string_agg(p.oid::regprocedure::text, ', ' order by 1) into unexpected
  from pg_proc as p join pg_namespace as n on n.oid = p.pronamespace
  where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute');
  if unexpected is not null then
    raise exception 'Signed-out visitors can execute: %', unexpected;
  end if;

  -- Matched by full signature, so a new overload of an approved function needs review too.
  select string_agg(p.oid::regprocedure::text, ', ' order by 1) into unexpected
  from pg_proc as p join pg_namespace as n on n.oid = p.pronamespace
  where n.nspname = 'public' and has_function_privilege('authenticated', p.oid, 'execute')
    and p.oid::regprocedure::text not in (
      'approve_timing_device_handoff(uuid,uuid,uuid)',
      'confirm_wave_lap_exceptions(uuid,uuid,text,jsonb)',
      'correct_measured_bib(uuid,uuid,integer,integer,uuid,text)',
      'create_organized_event(uuid,uuid,text,date,text,text,text,jsonb)',
      'import_event_entries(uuid,jsonb)',
      'list_my_event_publication()',
      'list_my_event_setup_organizations()',
      'list_my_import_events()',
      'list_my_open_device_handoffs()',
      'list_my_review_waves()',
      'list_my_series_setup()',
      'list_my_staff_tools()',
      'list_my_starter_waves()',
      'list_my_timing_assignments()',
      'list_wave_entry_rulings(uuid)',
      'load_official_wave_review(uuid)',
      'load_wave_sign_off(uuid)',
      'record_entry_ruling(uuid,uuid,uuid,integer,text,text,integer,integer,integer,text)',
      'record_paper_finish_count(uuid,uuid,integer,uuid)',
      'record_race_start(uuid,integer,bigint,text)',
      'record_unmeasured_place(uuid,uuid,integer,uuid,integer,text)',
      'remove_official_crossing(uuid,uuid,integer,uuid,text)',
      'reopen_wave(uuid,integer,text)',
      'save_series_setup(uuid,uuid,text,integer[],text[],jsonb,integer)',
      'set_event_publication(uuid,boolean,boolean)',
      'set_wave_publication(uuid,integer)',
      'sign_off_wave(uuid,integer,integer)',
      'timing_server_epoch_ms()');
  if unexpected is not null then
    raise exception 'Signed-in staff can execute functions not reviewed here: %', unexpected;
  end if;

  -- Licence numbers and birth years stay out of every API role's reach.
  if has_column_privilege('anon', 'public.riders', 'licence_number', 'select')
    or has_column_privilege('authenticated', 'public.riders', 'licence_number', 'select')
    or has_column_privilege('anon', 'public.riders', 'birth_year', 'select')
    or has_column_privilege('authenticated', 'public.riders', 'birth_year', 'select') then
    raise exception 'An API role can read licence numbers or birth years';
  end if;
end $$;

rollback;
