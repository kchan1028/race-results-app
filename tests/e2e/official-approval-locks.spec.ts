// @covers supabase/migrations/20261223190000_official_approval_locks.sql
// @covers supabase/tests/automatic_wave_approval.sql
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { expect, test } from '@playwright/test';

const repoRoot = process.cwd();
const gunMs = 1_901_808_000_000;
const correctedGunMs = gunMs + 1000;
const blockedGunMs = gunMs + 2000;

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

type CommandResult = {
  status: number | null;
  stdout: string;
  stderr: string;
};

let containerId = '';
let officialId = '';
let timerId = '';
let starterId = '';
let waveId = '';
let phoneId = '';
let spareId = '';
let laterPhoneId = '';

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

function asOfficial(statement: string) {
  return psql(`
    begin;
    select set_config('request.jwt.claims', json_build_object('sub', '${officialId}')::text, true);
    set local role authenticated;
    ${statement}
    commit;
  `);
}

function rejectAsOfficial(statement: string) {
  return psql(`
    ${rejectedFunction}
    begin;
    select set_config('request.jwt.claims', json_build_object('sub', '${officialId}')::text, true);
    set local role authenticated;
    select pg_temp.rejected($stmt$${statement}$stmt$);
    commit;
  `);
}

function freeze(statement: string) {
  return psql(`
    begin isolation level serializable;
    set local role race_freeze_executor;
    ${statement}
    commit;
  `);
}

test.describe('official approval locks', () => {
  test.describe.configure({ timeout: 120_000 });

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

    officialId = randomUUID();
    timerId = randomUUID();
    starterId = randomUUID();
    waveId = randomUUID();
    phoneId = randomUUID();
    spareId = randomUUID();
    laterPhoneId = randomUUID();
    const clubId = randomUUID();
    const eventId = randomUUID();

    psql(`
      insert into auth.users (id) values ('${officialId}'), ('${timerId}'), ('${starterId}');
      insert into public.organizations (id, name) values ('${clubId}', 'Fixture Club');
      insert into public.events (id, organization_id, name, event_date, venue, timezone, discipline)
      values ('${eventId}', '${clubId}', 'Fixture Hills', '2030-04-06', 'Fixture Park', 'America/Los_Angeles', 'road');
      insert into public.event_staff_assignments (event_id, user_id, role) values
        ('${eventId}', '${officialId}', 'official'),
        ('${eventId}', '${timerId}', 'timer'),
        ('${eventId}', '${starterId}', 'starter');
      insert into public.races (id, event_id, name, scheduled_start_ms, lap_count)
      values ('${waveId}', '${eventId}', 'Fixture road wave', ${gunMs}, 3);
      insert into public.race_starts (race_id, version, gun_ms, source, entered_by)
      values ('${waveId}', 1, ${gunMs}, 'starter_phone', '${starterId}');
      insert into public.race_devices (race_id, device_id, role, active_from_ms)
      values ('${waveId}', '${phoneId}', 'primary', 1000);
      insert into public.race_device_timers (race_id, device_id, event_id, timer_id)
      values ('${waveId}', '${phoneId}', '${eventId}', '${timerId}');
    `);
  });

  test.afterAll(() => {
    if (containerId) docker(['stop', containerId]);
  });

  test('an automatic approval leaves the gun time and phone open until an official approves @smoke', () => {
    expect(freeze(
      `select timing_private.append_automatic_freeze('${waveId}', '${timerId}', 'road-finish-v1', '[]'::jsonb, false);`,
    )).toBe('1');
    expect(psql(`
      select approval || '|' || (frozen_by = '${timerId}')::text || '|' || gun_time_version::text
      from public.result_snapshots where race_id = '${waveId}' and seq = 1;
    `)).toBe('automatic|true|1');

    expect(asOfficial(`select gun_time_context ->> 'locked' from public.load_official_wave_review('${waveId}');`)).toBe('false');
    expect(asOfficial(`select public.record_race_start('${waveId}', 1, ${correctedGunMs}, 'radio');`)).toBe('2');
    expect(asOfficial(`select device_id from public.list_my_open_device_handoffs() where race_id = '${waveId}';`)).toBe(phoneId);
    const handoffMs = asOfficial(`select public.approve_timing_device_handoff('${waveId}', '${phoneId}', '${spareId}');`);
    expect(handoffMs).toMatch(/^[1-9][0-9]+$/);
    expect(asOfficial(`select device_id from public.list_my_open_device_handoffs() where race_id = '${waveId}';`)).toBe(spareId);
    expect(psql(`select gun_time_version::text from public.result_snapshots where race_id = '${waveId}' and seq = 1;`)).toBe('1');

    expect(freeze(`select timing_private.append_freeze('${waveId}', '${officialId}', 'road-finish-v1');`)).toBe('2');
    expect(psql(`
      select approval || '|' || gun_time_version::text
      from public.result_snapshots where race_id = '${waveId}' and seq = 2;
    `)).toBe('official|2');
    expect(psql(`select gun_time_version::text from public.result_snapshots where race_id = '${waveId}' and seq = 1;`)).toBe('1');

    expect(asOfficial(`select gun_time_context ->> 'locked' from public.load_official_wave_review('${waveId}');`)).toBe('true');
    expect(asOfficial(`select count(*) from public.list_my_open_device_handoffs() where race_id = '${waveId}';`)).toBe('0');
    expect(asOfficial(`select public.record_race_start('${waveId}', 1, ${correctedGunMs}, 'radio');`)).toBe('2');
    expect(rejectAsOfficial(`select public.record_race_start('${waveId}', 2, ${blockedGunMs}, 'radio')`)).toBe('55000');
    expect(asOfficial(`select public.approve_timing_device_handoff('${waveId}', '${phoneId}', '${spareId}');`)).toBe(handoffMs);
    expect(rejectAsOfficial(`select public.approve_timing_device_handoff('${waveId}', '${spareId}', '${laterPhoneId}')`)).toBe('55000');
    expect(psql(`
      select string_agg(version::text || ':' || gun_ms::text, ',' order by version)
      from public.race_starts where race_id = '${waveId}';
    `)).toBe(`1:${gunMs},2:${correctedGunMs}`);
  });

  test('API roles cannot call the official-approval check', () => {
    expect(JSON.parse(psql(`
      select json_build_object(
        'anon', has_function_privilege('anon', 'timing_private.officially_approved(uuid)', 'execute'),
        'authenticated', has_function_privilege('authenticated', 'timing_private.officially_approved(uuid)', 'execute'),
        'service', has_function_privilege('service_role', 'timing_private.officially_approved(uuid)', 'execute'),
        'public', has_function_privilege('public', 'timing_private.officially_approved(uuid)', 'execute'),
        'executor', has_function_privilege('race_freeze_executor', 'timing_private.officially_approved(uuid)', 'execute')
      )::text;
    `))).toEqual({
      anon: false,
      authenticated: false,
      service: false,
      public: false,
      executor: false,
    });
  });
});
