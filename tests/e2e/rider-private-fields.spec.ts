// @covers supabase/migrations/20261205100000_rider_private_fields.sql
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { expect, test } from '@playwright/test';

const repoRoot = process.cwd();
const CHECK_VIOLATION = '23514';
const UNIQUE_VIOLATION = '23505';

// Each psql call is its own session, so the catcher has to be created there.
const outcomeFunction = `
create function pg_temp.outcome(statement text) returns text
language plpgsql
as $$
begin
  execute statement;
  return 'accepted';
exception when others then
  return sqlstate;
end;
$$;
`;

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

function psql(sql: string) {
  const result = docker(
    ['exec', '-i', containerId, 'psql', '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '--tuples-only', '--no-align'],
    sql,
  );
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

test.describe('private rider fields', () => {
  test.describe.configure({ mode: 'serial', timeout: 120_000 });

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
      psql(readFileSync(path.join(repoRoot, 'supabase/migrations', migration), 'utf8'));
    }
  });

  test.afterAll(() => {
    if (containerId) docker(['stop', containerId]);
  });

  test('licences match ignoring case and are stored without whitespace @smoke', () => {
    const observed = JSON.parse(psql(`
      ${outcomeFunction}
      begin;
      insert into public.riders (name, licence_number, birth_year)
      values ('Fixture Rider A', 'F100001', 1990);
      select json_build_object(
        'stored', (select licence_number from public.riders where name = 'Fixture Rider A'),
        'differentCase', pg_temp.outcome($stmt$insert into public.riders (name, licence_number) values ('Fixture Rider B', 'f100001')$stmt$),
        'tabAndNewline', pg_temp.outcome($stmt$insert into public.riders (name, licence_number) values ('Fixture Rider B', E'\\tF100001\\n')$stmt$),
        'internalSpace', pg_temp.outcome($stmt$insert into public.riders (name, licence_number) values ('Fixture Rider B', 'F10 0001')$stmt$),
        'empty', pg_temp.outcome($stmt$insert into public.riders (name, licence_number) values ('Fixture Rider B', '')$stmt$),
        'whitespaceOnly', pg_temp.outcome($stmt$insert into public.riders (name, licence_number) values ('Fixture Rider B', E' \\t ')$stmt$),
        'differentLicence', pg_temp.outcome($stmt$insert into public.riders (name, licence_number) values ('Fixture Rider G', 'F100002')$stmt$),
        'indexDefinition', (select indexdef from pg_indexes where schemaname = 'public' and indexname = 'riders_unowned_licence_key'),
        'organizationIndexDefinition', (select indexdef from pg_indexes where schemaname = 'public' and indexname = 'riders_organization_licence_key')
      )::text;
      rollback;
    `));

    expect(observed.stored).toBe('F100001');
    expect(observed.differentCase).toBe(UNIQUE_VIOLATION);
    expect(observed.tabAndNewline).toBe(CHECK_VIOLATION);
    expect(observed.internalSpace).toBe(CHECK_VIOLATION);
    expect(observed.empty).toBe(CHECK_VIOLATION);
    expect(observed.whitespaceOnly).toBe(CHECK_VIOLATION);
    expect(observed.differentLicence).toBe('accepted');
    expect(observed.indexDefinition).toContain('UNIQUE');
    expect(observed.indexDefinition).toContain('lower(licence_number)');
    expect(observed.indexDefinition).toContain('licence_number IS NOT NULL');
    // Riders scoped to an organization are unique per (organization, licence).
    expect(observed.organizationIndexDefinition).toContain('UNIQUE');
    expect(observed.organizationIndexDefinition).toContain('organization_id, lower(licence_number)');
  });

  test('riders without a licence do not collide and birth years stay between 1900 and 2100', () => {
    const observed = JSON.parse(psql(`
      ${outcomeFunction}
      begin;
      insert into public.riders (name) values ('Fixture Rider C'), ('Fixture Rider D');
      select json_build_object(
        'missingLicences', (
          select count(*) from public.riders
          where licence_number is null and name in ('Fixture Rider C', 'Fixture Rider D')
        ),
        'year1900', pg_temp.outcome($stmt$insert into public.riders (name, birth_year) values ('Year Edge Low', 1900)$stmt$),
        'year2100', pg_temp.outcome($stmt$insert into public.riders (name, birth_year) values ('Year Edge High', 2100)$stmt$),
        'year1899', pg_temp.outcome($stmt$insert into public.riders (name, birth_year) values ('Year Too Old', 1899)$stmt$),
        'year2101', pg_temp.outcome($stmt$insert into public.riders (name, birth_year) values ('Year Too New', 2101)$stmt$)
      )::text;
      rollback;
    `));

    expect(observed.missingLicences).toBe(2);
    expect(observed.year1900).toBe('accepted');
    expect(observed.year2100).toBe('accepted');
    expect(observed.year1899).toBe(CHECK_VIOLATION);
    expect(observed.year2101).toBe(CHECK_VIOLATION);
  });

  test('an organizer can be assigned and API roles cannot touch private rider columns @smoke', () => {
    const organizerId = randomUUID();
    const clubId = randomUUID();
    const eventId = randomUUID();
    const observed = JSON.parse(psql(`
      ${outcomeFunction}
      begin;
      insert into auth.users (id) values ('${organizerId}');
      insert into public.organizations (id, name) values ('${clubId}', 'Fixture Club');
      insert into public.events (id, organization_id, name, event_date, venue, timezone, discipline)
      values ('${eventId}', '${clubId}', 'Fixture Road Race', '2030-04-06', 'Fixture Park', 'America/Los_Angeles', 'road');
      select json_build_object(
        'organizer', pg_temp.outcome($stmt$insert into public.event_staff_assignments (event_id, user_id, role) values ('${eventId}', '${organizerId}', 'organizer')$stmt$),
        'timer', pg_temp.outcome($stmt$insert into public.event_staff_assignments (event_id, user_id, role) values ('${eventId}', '${organizerId}', 'timer')$stmt$),
        'official', pg_temp.outcome($stmt$insert into public.event_staff_assignments (event_id, user_id, role) values ('${eventId}', '${organizerId}', 'official')$stmt$),
        'unknownRole', pg_temp.outcome($stmt$insert into public.event_staff_assignments (event_id, user_id, role) values ('${eventId}', '${organizerId}', 'owner')$stmt$),
        'apiCanTouchPrivateColumns', (
          select bool_or(has_column_privilege(role_name, 'public.riders', column_name, privilege))
          from (values ('anon'), ('authenticated'), ('service_role')) as roles(role_name)
          cross join (values ('licence_number'), ('birth_year')) as columns(column_name)
          cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('REFERENCES')) as privileges(privilege)
        )
      )::text;
      rollback;
    `));

    expect(observed.organizer).toBe('accepted');
    expect(observed.timer).toBe('accepted');
    expect(observed.official).toBe('accepted');
    expect(observed.unknownRole).toBe(CHECK_VIOLATION);
    expect(observed.apiCanTouchPrivateColumns).toBe(false);
  });

  test('the disposable rider field script passes on the migrated schema', () => {
    psql(readFileSync(path.join(repoRoot, 'supabase/tests/rider_private_fields.sql'), 'utf8'));
  });
});
