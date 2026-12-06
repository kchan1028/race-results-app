// @covers supabase/migrations/20261206153000_approve_timing_device_handoff.sql
// @covers supabase/tests/approve_timing_device_handoff.sql
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { expect, test } from '@playwright/test';

const repoRoot = process.cwd();
const signature = 'public.approve_timing_device_handoff(uuid,uuid,uuid)';

// Each psql call is its own session, so the catcher has to be created there.
const rejectedFunction = `
create function pg_temp.rejected(statement text) returns text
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

type CommandResult = { status: number | null; stdout: string; stderr: string };

let containerId = '';
let eventId = '';
let otherEventId = '';
const officialId = randomUUID();
const otherOfficialId = randomUUID();
const outsiderOfficialId = randomUUID();
const timerId = randomUUID();

function docker(args: string[], input?: string): CommandResult {
  const result = spawnSync('docker', args, { input, encoding: 'utf8' });
  return {
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: `${result.stderr ?? ''}${result.error ? result.error.message : ''}`,
  };
}

function psqlRaw(sql: string) {
  return docker(
    ['exec', '-i', containerId, 'psql', '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '--tuples-only', '--no-align'],
    sql,
  );
}

function psql(sql: string) {
  const result = psqlRaw(sql);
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

/** Runs the rest of the session as a signed-in API user. Pass null for no session subject. */
function asUser(userId: string | null) {
  const claims = userId ? `json_build_object('sub', '${userId}')::text` : `''`;
  return `
    set role authenticated;
    select set_config('request.jwt.claims', ${claims}, false);
  `;
}

function approve(waveId: string, expected: string | null, replacement: string | null) {
  const literal = (value: string | null) => (value === null ? 'null' : `'${value}'`);
  return `select public.approve_timing_device_handoff('${waveId}', ${literal(expected)}, ${literal(replacement)})`;
}

/** Returns 'accepted' or the SQLSTATE the call raised for the given user. */
function outcomeAs(userId: string | null, statement: string) {
  return psql(`
    ${rejectedFunction}
    ${asUser(userId)}
    select pg_temp.rejected($stmt$${statement}$stmt$);
  `);
}

function newWave(name: string, forEvent = eventId) {
  return psql(`
    insert into public.races (event_id, name, scheduled_start_ms, lap_count)
    values ('${forEvent}', '${name}', 1000, 3) returning id;
  `);
}

/** Creates a wave with one primary phone bound to the fixture timer. */
function waveWithPrimary(name: string) {
  const waveId = newWave(name);
  const deviceId = randomUUID();
  psql(`
    insert into public.race_devices (race_id, device_id, role, active_from_ms)
      values ('${waveId}', '${deviceId}', 'primary', 1000);
    insert into public.race_device_timers (race_id, device_id, event_id, timer_id)
      values ('${waveId}', '${deviceId}', '${eventId}', '${timerId}');
  `);
  return { waveId, deviceId };
}

function deviceCount(waveId: string) {
  return psql(`select count(*) from public.race_devices where race_id = '${waveId}';`);
}

test.describe('official device handoff approval', () => {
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

    psql(`insert into auth.users (id) values
      ('${officialId}'), ('${otherOfficialId}'), ('${outsiderOfficialId}'), ('${timerId}');`);
    const clubId = psql(`insert into public.organizations (name) values ('Fixture Club') returning id;`);
    const newEvent = (name: string) => psql(`
      insert into public.events (organization_id, name, event_date, venue, timezone, discipline)
      values ('${clubId}', '${name}', '2030-04-07', 'Fixture Park', 'America/Los_Angeles', 'criterium')
      returning id;
    `);
    eventId = newEvent('Fixture Streets');
    otherEventId = newEvent('Other Streets');
    psql(`
      insert into public.event_staff_assignments (event_id, user_id, role) values
        ('${eventId}', '${officialId}', 'official'),
        ('${eventId}', '${otherOfficialId}', 'official'),
        ('${eventId}', '${timerId}', 'timer'),
        ('${otherEventId}', '${outsiderOfficialId}', 'official');
    `);
  });

  test.afterAll(() => {
    if (containerId) docker(['stop', containerId]);
  });

  test('the handoff SQL test passes against the migrated schema @smoke', () => {
    const result = psqlRaw(readFileSync(path.join(repoRoot, 'supabase/tests/approve_timing_device_handoff.sql'), 'utf8'));
    expect(result.status, result.stderr).toBe(0);
  });

  test('an assigned official switches the scoring window to the replacement phone at one instant @smoke', () => {
    const { waveId, deviceId: prior } = waveWithPrimary('Handoff wave');
    const spare = randomUUID();

    const beforeMs = Number(psql(`select floor(extract(epoch from clock_timestamp()) * 1000)::bigint;`));
    const handoff = Number(psql(`${asUser(officialId)} ${approve(waveId, prior, spare)};`));
    const afterMs = Number(psql(`select floor(extract(epoch from clock_timestamp()) * 1000)::bigint;`));
    expect(handoff).toBeGreaterThanOrEqual(beforeMs);
    expect(handoff).toBeLessThanOrEqual(afterMs);

    const devices = JSON.parse(psql(`
      select json_agg(json_build_object(
        'device', device_id, 'role', role, 'from', active_from_ms, 'to', active_to_ms,
        'replaces', replaces_device_id, 'approvedBy', approved_by
      ) order by active_from_ms)::text from public.race_devices where race_id = '${waveId}';
    `));
    expect(devices).toEqual([
      { device: prior, role: 'primary', from: 1000, to: handoff, replaces: null, approvedBy: null },
      { device: spare, role: 'replacement', from: handoff, to: null, replaces: prior, approvedBy: officialId },
    ]);

    // Both bindings stay so the old phone can still sync its queue.
    const bindings = JSON.parse(psql(`
      select json_agg(json_build_object('device', device_id, 'timer', timer_id, 'event', event_id)
        order by device_id = '${spare}')::text
      from public.race_device_timers where race_id = '${waveId}';
    `));
    expect(bindings).toEqual([
      { device: prior, timer: timerId, event: eventId },
      { device: spare, timer: timerId, event: eventId },
    ]);

    const assignments = JSON.parse(psql(`
      ${asUser(timerId)}
      select coalesce(json_agg(json_build_object('device', device_id, 'from', active_from_ms)), '[]'::json)::text
      from public.list_my_timing_assignments() where race_id = '${waveId}';
    `));
    expect(assignments).toEqual([{ device: spare, from: handoff }]);

    // A retry by the same official returns the original time and changes nothing.
    expect(Number(psql(`${asUser(officialId)} ${approve(waveId, prior, spare)};`))).toBe(handoff);
    expect(deviceCount(waveId)).toBe('2');
  });

  test('a handoff is refused for timers, officials of other events and callers without a session', () => {
    const { waveId, deviceId: prior } = waveWithPrimary('Refused wave');
    const spare = randomUUID();
    expect(outcomeAs(timerId, approve(waveId, prior, spare))).toBe('42501');
    expect(outcomeAs(outsiderOfficialId, approve(waveId, prior, spare))).toBe('42501');
    expect(outcomeAs(null, approve(waveId, prior, spare))).toBe('42501');

    const grants = JSON.parse(psql(`
      select json_build_object(
        'anon', has_function_privilege('anon', '${signature}', 'execute'),
        'public', has_function_privilege('public', '${signature}', 'execute'),
        'serviceRole', has_function_privilege('service_role', '${signature}', 'execute'),
        'authenticated', has_function_privilege('authenticated', '${signature}', 'execute'),
        'definer', (select prosecdef from pg_proc where oid = '${signature}'::regprocedure)
      )::text;
    `));
    expect(grants).toEqual({ anon: false, public: false, serviceRole: false, authenticated: true, definer: true });

    expect(deviceCount(waveId)).toBe('1');
    expect(psql(`select active_to_ms is null from public.race_devices where device_id = '${prior}';`)).toBe('t');
  });

  test('a handoff with a bad device choice leaves the wave unchanged', () => {
    const { waveId, deviceId: prior } = waveWithPrimary('Bad choice wave');
    const spare = randomUUID();
    expect(outcomeAs(officialId, approve(waveId, prior, prior))).toBe('22023');
    expect(outcomeAs(officialId, approve(waveId, null, spare))).toBe('22023');
    expect(outcomeAs(officialId, approve(waveId, prior, null))).toBe('22023');
    expect(outcomeAs(officialId, approve(waveId, randomUUID(), spare))).toBe('55000');
    // The current phone is already registered, so it cannot become its own replacement target.
    expect(outcomeAs(officialId, approve(waveId, spare, prior))).toBe('23505');
    expect(deviceCount(waveId)).toBe('1');

    // Another official approving the same pair is not a retry of the first approval.
    psql(`${asUser(officialId)} ${approve(waveId, prior, spare)};`);
    expect(outcomeAs(otherOfficialId, approve(waveId, prior, spare))).toBe('23505');
    expect(deviceCount(waveId)).toBe('2');
    expect(psql(`select count(*) from public.race_device_timers where race_id = '${waveId}';`)).toBe('2');
    expect(psql(`
      select approved_by from public.race_devices where race_id = '${waveId}' and device_id = '${spare}';
    `)).toBe(officialId);
  });

  test('a phone without a timer assignment cannot be handed off', () => {
    const waveId = newWave('No timer wave');
    const lonely = randomUUID();
    psql(`
      insert into public.race_devices (race_id, device_id, role, active_from_ms)
      values ('${waveId}', '${lonely}', 'primary', 1000);
    `);
    expect(outcomeAs(officialId, approve(waveId, lonely, randomUUID()))).toBe('55000');
    expect(deviceCount(waveId)).toBe('1');
    expect(psql(`select active_to_ms is null from public.race_devices where device_id = '${lonely}';`)).toBe('t');
  });

  test('approval audit columns are only valid on an approved replacement', () => {
    const waveId = newWave('Audit wave');
    const replaced = randomUUID();
    psql(`
      insert into public.race_devices (race_id, device_id, role, active_from_ms, active_to_ms)
      values ('${waveId}', '${replaced}', 'primary', 1, 5);
    `);
    const insert = (role: string, replaces: string | null, approvedBy: string | null, from: number) => `
      insert into public.race_devices
        (race_id, device_id, role, active_from_ms, active_to_ms, replaces_device_id, approved_by)
      values ('${waveId}', '${randomUUID()}', '${role}', ${from}, ${from + 1},
        ${replaces ? `'${replaces}'` : 'null'}, ${approvedBy ? `'${approvedBy}'` : 'null'})
    `;
    const asOwner = (statement: string) => psql(`${rejectedFunction} select pg_temp.rejected($stmt$${statement}$stmt$);`);
    expect(asOwner(insert('replacement', replaced, null, 10))).toBe('23514');
    expect(asOwner(insert('replacement', null, officialId, 20))).toBe('23514');
    expect(asOwner(insert('replacement', randomUUID(), officialId, 30))).toBe('23503');
    expect(asOwner(insert('replacement', replaced, randomUUID(), 40))).toBe('23503');
    expect(asOwner(insert('replacement', replaced, officialId, 50))).toBe('accepted');
    expect(deviceCount(waveId)).toBe('2');
  });
});
