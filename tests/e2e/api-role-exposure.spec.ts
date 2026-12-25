// @covers supabase/tests/api_role_exposure.sql
// @covers supabase/tests/event_publication.sql
// @covers supabase/migrations/20261210190000_event_publication.sql
// @covers supabase/migrations/20261210191000_public_event_reads.sql
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

import { expect, test } from '@playwright/test';

const repoRoot = process.cwd();
const exposureSql = readFileSync(path.join(repoRoot, 'supabase/tests/api_role_exposure.sql'), 'utf8');

const reviewedFunctions = [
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
  'timing_server_epoch_ms()',
].sort();

function columnGrants(table: string, privilege: string, columns: string[]) {
  return columns.map((column) => `authenticated ${privilege} ${table}.${column}`);
}

const columnPrivileges = [
  ...columnGrants('crossings', 'INSERT', [
    'bib', 'captured_at_ms', 'client_id', 'clock_offset_ms', 'confidence', 'crossed_at_ms',
    'crossing_id', 'deleted', 'device_id', 'device_seq', 'media_reference', 'operator_id',
    'race_id', 'source', 'state', 'unresolved_sprint', 'version',
  ]),
  ...columnGrants('crossings', 'SELECT', ['client_id', 'device_id', 'operator_id', 'race_id']),
  ...columnGrants('device_wave_events', 'INSERT', [
    'captured_at_ms', 'client_id', 'crossing_count', 'device_id', 'entered_by', 'kind',
    'last_seq', 'race_id', 'source',
  ]),
  ...columnGrants('device_wave_events', 'SELECT', ['client_id', 'device_id', 'entered_by', 'race_id']),
].sort();

type CommandResult = {
  status: number | null;
  stdout: string;
  stderr: string;
};

let containerId = '';

function docker(args: string[], input?: string): CommandResult {
  const result = spawnSync('docker', args, { input, encoding: 'utf8' });
  return {
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: `${result.stderr ?? ''}${result.error ? result.error.message : ''}`,
  };
}

function psqlResult(sql: string) {
  return docker(
    ['exec', '-i', containerId, 'psql', '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '--tuples-only', '--no-align'],
    sql,
  );
}

function psql(sql: string) {
  const result = psqlResult(sql);
  expect(result.status, result.stderr).toBe(0);
  return result.stdout.trim().split('\n').filter((line) => line.length > 0).at(-1) ?? '';
}

function waitUntilReady() {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const ready = docker(['exec', containerId, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres', '--quiet']);
    if (ready.status === 0) return;
    spawnSync('sleep', ['1']);
  }
  const logs = docker(['logs', '--tail', '30', containerId]);
  throw new Error(`Postgres did not become ready.\n${logs.stderr}\n${logs.stdout}`);
}

const exposureReport = `
select json_build_object(
  'tablesWithoutRowSecurity', coalesce((
    select json_agg(c.relname order by c.relname)
    from pg_class as c join pg_namespace as n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity
  ), '[]'::json),
  'publicTables', coalesce((
    select json_agg(c.relname order by c.relname)
    from pg_class as c join pg_namespace as n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p')
  ), '[]'::json),
  'sequencePrivileges', coalesce((
    select json_agg(format('%s %s on %s', api.role, privilege, c.relname) order by 1)
    from pg_class as c
    join pg_namespace as n on n.oid = c.relnamespace
    cross join (values ('anon'), ('authenticated')) as api (role)
    cross join (values ('USAGE'), ('SELECT'), ('UPDATE')) as privileges (privilege)
    where n.nspname = 'public' and c.relkind = 'S'
      and has_sequence_privilege(api.role, c.oid, privilege)
  ), '[]'::json),
  'tablePrivileges', coalesce((
    select json_agg(format('%s %s on %s', api.role, privilege, c.relname) order by 1)
    from pg_class as c
    join pg_namespace as n on n.oid = c.relnamespace
    cross join (values ('anon'), ('authenticated')) as api (role)
    cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE'), ('REFERENCES'), ('TRIGGER')) as privileges (privilege)
    where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm', 'f')
      and has_table_privilege(api.role, c.oid, privilege)
  ), '[]'::json),
  'columnPrivileges', coalesce((
    select json_agg(format('%s %s %s.%s', api.role, privilege, c.relname, a.attname) order by 1)
    from pg_class as c
    join pg_namespace as n on n.oid = c.relnamespace
    join pg_attribute as a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
    cross join (values ('anon'), ('authenticated')) as api (role)
    cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('REFERENCES')) as privileges (privilege)
    where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm', 'f')
      and has_column_privilege(api.role, c.oid, a.attnum, privilege)
  ), '[]'::json),
  'anonFunctions', coalesce((
    select json_agg(p.oid::regprocedure::text order by 1)
    from pg_proc as p join pg_namespace as n on n.oid = p.pronamespace
    where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute')
  ), '[]'::json),
  'authenticatedFunctions', coalesce((
    select json_agg(p.oid::regprocedure::text order by 1)
    from pg_proc as p join pg_namespace as n on n.oid = p.pronamespace
    where n.nspname = 'public' and has_function_privilege('authenticated', p.oid, 'execute')
  ), '[]'::json),
  'readsLicenceOrBirthYear', (
    has_column_privilege('anon', 'public.riders', 'licence_number', 'select')
    or has_column_privilege('authenticated', 'public.riders', 'licence_number', 'select')
    or has_column_privilege('anon', 'public.riders', 'birth_year', 'select')
    or has_column_privilege('authenticated', 'public.riders', 'birth_year', 'select')
  ),
  'anonCanExecuteClock', has_function_privilege('anon', 'public.timing_server_epoch_ms()', 'execute'),
  'staffCanExecuteClock', has_function_privilege('authenticated', 'public.timing_server_epoch_ms()', 'execute'),
  'anonCanSelectRiders', has_table_privilege('anon', 'public.riders', 'select'),
  'ridersAreProtected', (
    select c.relrowsecurity from pg_class as c where c.oid = 'public.riders'::regclass
  )
)::text;
`;

test.describe('API role exposure', () => {
  test.describe.configure({ mode: 'serial', timeout: 180_000 });

  test.beforeAll(() => {
    const started = docker([
      'run', '--detach', '--rm', '--network', 'none',
      '--env', 'POSTGRES_HOST_AUTH_METHOD=trust',
      'postgres:17-alpine',
    ]);
    expect(started.status, started.stderr).toBe(0);
    containerId = started.stdout.trim();
    waitUntilReady();

    psql(readFileSync(path.join(repoRoot, 'supabase/tests/fixtures/schema-bootstrap.sql'), 'utf8'));
    const migrations = readdirSync(path.join(repoRoot, 'supabase/migrations'))
      .filter((name) => name.endsWith('.sql'))
      .sort();
    for (const migration of migrations) {
      if (migration === '20261210190000_event_publication.sql') {
        psql(`with club as (insert into public.organizations (name) values ('Legacy fixture club') returning id)
          insert into public.events (organization_id, name, event_date, venue, timezone, discipline)
          select id, 'Legacy fixture event', '2030-04-06', 'Fixture park', 'UTC', 'road' from club;`);
      }
      psql(readFileSync(path.join(repoRoot, 'supabase/migrations', migration), 'utf8'));
    }
  });

  test.afterAll(() => {
    if (containerId) docker(['stop', containerId]);
  });

  test('existing events stay private and the publication rules pass against all migrations', () => {
    expect(psql("select public_visibility::text || ':' || published::text from public.events where name = 'Legacy fixture event'")).toBe('false:false');
    psql(readFileSync(path.join(repoRoot, 'supabase/tests/event_publication.sql'), 'utf8'));
  });

  test('browser roles see only reviewed crossing columns and staff functions @smoke', () => {
    const observed = JSON.parse(psql(exposureReport));

    expect(observed.publicTables).toEqual(expect.arrayContaining([
      'crossings', 'device_wave_events', 'organizations', 'riders',
    ]));
    expect(observed.tablesWithoutRowSecurity).toEqual([]);
    expect(observed.sequencePrivileges).toEqual([]);
    expect(observed.tablePrivileges).toEqual([]);
    expect([...observed.columnPrivileges].sort()).toEqual(columnPrivileges);
    expect(observed.anonFunctions).toEqual([]);
    expect([...observed.authenticatedFunctions].sort()).toEqual(reviewedFunctions);
    expect(observed.readsLicenceOrBirthYear).toBe(false);
    expect(observed.anonCanExecuteClock).toBe(false);
    expect(observed.staffCanExecuteClock).toBe(true);
    expect(observed.anonCanSelectRiders).toBe(false);
    expect(observed.ridersAreProtected).toBe(true);
  });

  test('the exposure pin passes, and a new grant or function fails it @smoke', () => {
    psql(exposureSql);

    const probes = [
      {
        setup: 'create sequence public.api_exposure_probe_seq; grant usage on sequence public.api_exposure_probe_seq to anon;',
        message: 'API roles hold sequence privileges: anon USAGE on api_exposure_probe_seq',
      },
      {
        setup: 'grant select on public.organizations to anon;',
        message: 'API roles hold table privileges: anon SELECT on organizations',
      },
      {
        setup: 'grant select (name) on public.riders to authenticated;',
        message: 'Unexpected column privileges for API roles: authenticated SELECT riders.name',
      },
      {
        setup: "create function public.api_exposure_probe() returns integer language sql as 'select 1';",
        message: 'Signed-out visitors can execute: api_exposure_probe()',
      },
    ];

    for (const probe of probes) {
      const result = psqlResult(`begin; ${probe.setup}\n${exposureSql}`);
      expect(result.status, result.stderr).toBeGreaterThan(0);
      expect(result.stderr).toContain(probe.message);
    }
  });
});
