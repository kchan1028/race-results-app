-- Pins what the browser's API roles can reach. A migration that grants more fails here,
-- so any new table access or function has to be added below on purpose.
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

  select string_agg(format('%s %s on %s', grantee, privilege_type, table_name), '; ') into unexpected
  from information_schema.role_table_grants
  where table_schema = 'public' and grantee in ('anon', 'authenticated');
  if unexpected is not null then
    raise exception 'API roles hold table-level grants: %', unexpected;
  end if;

  -- Signed-in timers write crossings and device reports column by column, and read back only retry ids.
  select string_agg(format('%s %s %s.%s', grantee, privilege_type, table_name, column_name), '; '
      order by grantee, privilege_type, table_name, column_name) into unexpected
  from information_schema.column_privileges
  where table_schema = 'public' and grantee in ('anon', 'authenticated')
    and (grantee, table_name, privilege_type, column_name) not in (
      select 'authenticated', 'crossings', 'INSERT', unnest(array['bib', 'captured_at_ms', 'client_id',
        'clock_offset_ms', 'confidence', 'crossed_at_ms', 'crossing_id', 'deleted', 'device_id', 'device_seq',
        'media_reference', 'operator_id', 'race_id', 'source', 'state', 'unresolved_sprint', 'version'])
      union all select 'authenticated', 'crossings', 'SELECT', unnest(array['client_id', 'device_id', 'operator_id', 'race_id'])
      union all select 'authenticated', 'device_wave_events', 'INSERT', unnest(array['captured_at_ms', 'client_id',
        'crossing_count', 'device_id', 'entered_by', 'kind', 'last_seq', 'race_id', 'source'])
      union all select 'authenticated', 'device_wave_events', 'SELECT', unnest(array['client_id', 'device_id', 'entered_by', 'race_id']));
  if unexpected is not null then
    raise exception 'Unexpected column grants to API roles: %', unexpected;
  end if;

  select string_agg(p.proname, ', ' order by p.proname) into unexpected
  from pg_proc as p join pg_namespace as n on n.oid = p.pronamespace
  where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute');
  if unexpected is not null then
    raise exception 'Signed-out visitors can execute: %', unexpected;
  end if;

  select string_agg(p.proname, ', ' order by p.proname) into unexpected
  from pg_proc as p join pg_namespace as n on n.oid = p.pronamespace
  where n.nspname = 'public' and has_function_privilege('authenticated', p.oid, 'execute')
    and p.proname not in (
      'approve_timing_device_handoff', 'confirm_wave_lap_exceptions', 'correct_measured_bib',
      'create_organized_event', 'import_event_entries', 'list_my_event_setup_organizations',
      'list_my_import_events', 'list_my_open_device_handoffs', 'list_my_review_waves',
      'list_my_starter_waves', 'list_my_timing_assignments', 'list_wave_entry_rulings',
      'load_official_wave_review', 'record_entry_ruling', 'record_paper_finish_count',
      'record_race_start', 'record_unmeasured_place', 'remove_official_crossing', 'timing_server_epoch_ms');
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
