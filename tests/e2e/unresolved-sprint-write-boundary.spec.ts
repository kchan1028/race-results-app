// @covers supabase/migrations/20261205112000_unresolved_sprint_write_boundary.sql
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { expect, test } from '@playwright/test';

const repoRoot = process.cwd();
const waveStartMs = 1_901_808_000_000;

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

test.describe('unresolved sprint write boundary', () => {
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

  test('a freeze blocks a sprint correction, and an acknowledged retry still matches', () => {
    const timerId = randomUUID();
    const otherTimerId = randomUUID();
    const phoneId = randomUUID();
    const otherPhoneId = randomUUID();
    const firstCrossingId = randomUUID();
    const secondCrossingId = randomUUID();
    const correctionId = randomUUID();

    const correction = (crossingId: string, clientId: string, capturedAtMs: number, crossedAtMs: number, clock: string) => `
      insert into public.crossings (
        crossing_id, version, client_id, race_id, captured_at_ms, crossed_at_ms, clock_offset_ms,
        source, state, device_id, operator_id, unresolved_sprint
      ) values (
        '${crossingId}', 2, '${clientId}', current_setting('fixture.wave')::uuid,
        ${capturedAtMs}, ${crossedAtMs}, ${clock}, 'manual', 'accepted',
        current_setting('fixture.phone')::uuid, current_setting('fixture.timer')::uuid, true
      )
    `;

    const observed = JSON.parse(psql(`
      begin;
      ${rejectedFunction}
      insert into auth.users (id) values ('${timerId}'), ('${otherTimerId}');
      insert into public.organizations (name) values ('Fixture Club') returning id \\gset club_
      insert into public.events (organization_id, name, event_date, venue, timezone, discipline)
      values (:'club_id', 'Fixture Criterium', '2030-04-07', 'Fixture Park', 'America/Los_Angeles', 'criterium')
      returning id \\gset event_
      insert into public.event_staff_assignments (event_id, user_id, role) values
        (:'event_id', '${timerId}', 'timer'),
        (:'event_id', '${otherTimerId}', 'timer');
      insert into public.races (event_id, name, scheduled_start_ms, lap_count)
      values (:'event_id', 'Fixture wave', ${waveStartMs}, 24)
      returning id \\gset wave_
      insert into public.race_devices (race_id, device_id, role, active_from_ms, active_to_ms) values
        (:'wave_id', '${phoneId}', 'primary', ${waveStartMs}, ${waveStartMs + 5000}),
        (:'wave_id', '${otherPhoneId}', 'replacement', ${waveStartMs + 5000}, null);
      insert into public.race_device_timers (race_id, device_id, event_id, timer_id) values
        (:'wave_id', '${phoneId}', :'event_id', '${timerId}'),
        (:'wave_id', '${otherPhoneId}', :'event_id', '${otherTimerId}');
      select set_config('fixture.wave', :'wave_id', true);
      select set_config('fixture.phone', '${phoneId}', true);
      select set_config('fixture.timer', '${timerId}', true);
      select set_config('fixture.other_timer', '${otherTimerId}', true);
      insert into public.crossings (
        crossing_id, version, client_id, race_id, captured_at_ms, crossed_at_ms, clock_offset_ms,
        source, state, device_id, operator_id
      ) values
        ('${firstCrossingId}', 1, '${randomUUID()}', :'wave_id', 1000, 1000, 50, 'manual', 'accepted', '${phoneId}', '${timerId}'),
        ('${secondCrossingId}', 1, '${randomUUID()}', :'wave_id', 1500, 1500, 50, 'manual', 'accepted', '${phoneId}', '${timerId}');
      insert into public.race_starts (race_id, version, gun_ms, source, entered_by)
      values (:'wave_id', 1, 500, 'radio', '${timerId}');

      set local role authenticated;
      select set_config('request.jwt.claims', json_build_object('sub', '${timerId}')::text, true);
      ${correction(firstCrossingId, correctionId, 2049, 1000, '50')};
      ${correction(firstCrossingId, correctionId, 2049, 1000, '50')}
      on conflict (client_id, race_id, device_id, operator_id) do nothing;

      create temporary table attempt (name text primary key, sqlstate text);
      insert into attempt (name, sqlstate) values
        ('changedTime', pg_temp.rejected($stmt$${correction(secondCrossingId, randomUUID(), 2049, 1600, '50')}$stmt$)),
        ('changedClock', pg_temp.rejected($stmt$${correction(secondCrossingId, randomUUID(), 2049, 1500, '51')}$stmt$)),
        ('earlierCapture', pg_temp.rejected($stmt$${correction(secondCrossingId, randomUUID(), 1499, 1500, '50')}$stmt$)),
        ('withBib', pg_temp.rejected($stmt$
          insert into public.crossings (
            crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms, clock_offset_ms,
            source, state, device_id, operator_id, unresolved_sprint
          ) values (
            '${secondCrossingId}', 2, '${randomUUID()}', current_setting('fixture.wave')::uuid, 103, 2049, 1500, 50,
            'manual', 'accepted', current_setting('fixture.phone')::uuid, current_setting('fixture.timer')::uuid, true
          )
        $stmt$)),
        ('deleted', pg_temp.rejected($stmt$
          insert into public.crossings (
            crossing_id, version, client_id, race_id, captured_at_ms, crossed_at_ms, clock_offset_ms,
            source, state, device_id, operator_id, deleted, unresolved_sprint
          ) values (
            '${secondCrossingId}', 2, '${randomUUID()}', current_setting('fixture.wave')::uuid, 2049, 1500, 50,
            'manual', 'accepted', current_setting('fixture.phone')::uuid, current_setting('fixture.timer')::uuid, true, true
          )
        $stmt$)),
        ('chip', pg_temp.rejected($stmt$
          insert into public.crossings (
            crossing_id, version, client_id, race_id, captured_at_ms, crossed_at_ms, clock_offset_ms,
            source, state, device_id, operator_id, unresolved_sprint
          ) values (
            '${secondCrossingId}', 2, '${randomUUID()}', current_setting('fixture.wave')::uuid, 2049, 1500, 50,
            'chip', 'accepted', current_setting('fixture.phone')::uuid, current_setting('fixture.timer')::uuid, true
          )
        $stmt$)),
        ('otherTimer', pg_temp.rejected($stmt$
          insert into public.crossings (
            crossing_id, version, client_id, race_id, captured_at_ms, crossed_at_ms, clock_offset_ms,
            source, state, device_id, operator_id, unresolved_sprint
          ) values (
            '${secondCrossingId}', 2, '${randomUUID()}', current_setting('fixture.wave')::uuid, 2049, 1500, 50,
            'manual', 'accepted', current_setting('fixture.phone')::uuid, '${otherTimerId}', true
          )
        $stmt$));
      reset role;

      insert into public.result_snapshots (
        race_id, seq, frozen_by, frozen_at_ms, engine_version, gun_time_version,
        crossings_watermark, rulings_watermark, created_after_official_load, device_evidence
      ) values (
        current_setting('fixture.wave')::uuid, 1, current_setting('fixture.timer')::uuid, 2000, 'fixture', 1,
        '{}', '{}', false, '[]'
      );

      set local role authenticated;
      insert into attempt (name, sqlstate) values
        ('frozenBefore', pg_temp.rejected($stmt$${correction(secondCrossingId, randomUUID(), 1500, 1500, '50')}$stmt$)),
        ('frozenAfter', pg_temp.rejected($stmt$${correction(secondCrossingId, randomUUID(), 2050, 1500, '50')}$stmt$));
      reset role;

      insert into public.crossings (
        crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms, clock_offset_ms,
        source, state, device_id, operator_id
      ) values (
        '${firstCrossingId}', 3, '${randomUUID()}', current_setting('fixture.wave')::uuid, 103, 2200, 1000, 50,
        'manual', 'accepted', current_setting('fixture.phone')::uuid, current_setting('fixture.timer')::uuid
      );

      set local role authenticated;
      ${correction(firstCrossingId, correctionId, 2049, 1000, '50')}
      on conflict (client_id, race_id, device_id, operator_id) do nothing;
      reset role;

      select json_build_object(
        'attempts', (select json_object_agg(name, sqlstate) from attempt),
        'storedCorrection', (
          select count(*) from public.crossings
          where client_id = '${correctionId}' and unresolved_sprint and version = 2
            and crossed_at_ms = 1000 and clock_offset_ms = 50 and bib is null
        ),
        'firstVersions', (
          select json_agg(json_build_array(version, bib, unresolved_sprint, crossed_at_ms) order by version)
          from public.crossings where crossing_id = '${firstCrossingId}'
        ),
        'secondVersions', (
          select json_agg(version order by version) from public.crossings where crossing_id = '${secondCrossingId}'
        )
      )::text;
      rollback;
    `));

    expect(observed.attempts).toEqual({
      changedTime: 'P0010',
      changedClock: 'P0010',
      earlierCapture: 'P0010',
      withBib: '23514',
      deleted: '23514',
      chip: '42501',
      otherTimer: '42501',
      frozenBefore: 'P0010',
      frozenAfter: 'P0010',
    });
    expect(observed.storedCorrection).toBe(1);
    expect(observed.firstVersions).toEqual([
      [1, null, false, 1000],
      [2, null, true, 1000],
      [3, 103, false, 1000],
    ]);
    expect(observed.secondVersions).toEqual([1]);
  });
});
