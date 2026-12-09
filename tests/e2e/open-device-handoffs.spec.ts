// @covers supabase/migrations/20261207100000_list_open_device_handoffs.sql
// @covers supabase/migrations/20261207110000_timing_assignment_device_role.sql
// @covers supabase/tests/list_open_device_handoffs.sql
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { expect, test } from '@playwright/test';

const repoRoot = process.cwd();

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

function captureOpenHandoffs(target: string) {
  return `
    select coalesce(jsonb_agg(
      jsonb_build_object(
        'race_id', listed.race_id,
        'event_name', listed.event_name,
        'event_date', listed.event_date,
        'wave_name', listed.wave_name,
        'device_id', listed.device_id
      ) order by listed.ord
    ), '[]'::jsonb) into ${target}
    from public.list_my_open_device_handoffs()
      with ordinality as listed(race_id, event_name, event_date, wave_name, device_id, ord);
  `;
}

function captureAssignments(target: string) {
  return `
    select coalesce(jsonb_agg(
      jsonb_build_object(
        'race_id', listed.race_id,
        'device_id', listed.device_id,
        'event_name', listed.event_name,
        'wave_name', listed.wave_name,
        'active_from_ms', listed.active_from_ms,
        'gun_time_ms', listed.gun_time_ms,
        'role', listed.role
      ) order by listed.ord
    ), '[]'::jsonb) into ${target}
    from public.list_my_timing_assignments()
      with ordinality as listed(
        race_id, device_id, event_name, wave_name, active_from_ms, gun_time_ms, role, ord
      );
  `;
}

function asAccount(userId: string) {
  return `perform set_config('request.jwt.claims', json_build_object('sub', '${userId}')::text, true);`;
}

test.describe('open device handoffs', () => {
  // Default mode runs these in order on one worker, sharing the container, without skipping later tests after a failure.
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
  });

  test.afterAll(() => {
    if (containerId) docker(['stop', containerId]);
  });

  test('an assigned official sees each open phone, and a handoff or freeze updates that list @smoke', () => {
    const official = randomUUID();
    const timer = randomUUID();
    const outsider = randomUUID();
    const club = randomUUID();
    const eventId = randomUUID();
    const otherEvent = randomUUID();
    const earlyWave = randomUUID();
    const laterWave = randomUUID();
    const unboundWave = randomUUID();
    const otherWave = randomUUID();
    const prior = randomUUID();
    const spare = randomUUID();
    const laterDevice = randomUUID();
    const unboundDevice = randomUUID();
    const otherDevice = randomUUID();
    const early = {
      race_id: earlyWave,
      event_name: 'Fixture crit',
      event_date: '2030-04-07',
      wave_name: 'Early wave',
      device_id: prior,
    };
    const later = {
      race_id: laterWave,
      event_name: 'Fixture crit',
      event_date: '2030-04-07',
      wave_name: 'Later wave',
      device_id: laterDevice,
    };

    const observed = JSON.parse(psql(`
      begin;
      insert into auth.users (id) values ('${official}'), ('${timer}'), ('${outsider}');
      insert into public.organizations (id, name) values ('${club}', 'Fixture club');
      insert into public.events (id, organization_id, name, event_date, venue, timezone, discipline)
      values
        ('${eventId}', '${club}', 'Fixture crit', '2030-04-07', 'Fixture park', 'America/Los_Angeles', 'criterium'),
        ('${otherEvent}', '${club}', 'Other crit', '2030-04-08', 'Other park', 'America/Los_Angeles', 'criterium');
      insert into public.races (id, event_id, name, scheduled_start_ms, lap_count)
      values
        ('${laterWave}', '${eventId}', 'Later wave', 5000, 3),
        ('${earlyWave}', '${eventId}', 'Early wave', 1000, 3),
        ('${unboundWave}', '${eventId}', 'Unbound wave', 2000, 3),
        ('${otherWave}', '${otherEvent}', 'Other wave', 1000, 3);
      insert into public.event_staff_assignments (event_id, user_id, role)
      values
        ('${eventId}', '${official}', 'official'),
        ('${eventId}', '${timer}', 'timer'),
        ('${otherEvent}', '${timer}', 'timer');
      insert into public.race_devices (race_id, device_id, role, active_from_ms)
      values
        ('${laterWave}', '${laterDevice}', 'primary', 5000),
        ('${earlyWave}', '${prior}', 'primary', 1000),
        ('${unboundWave}', '${unboundDevice}', 'primary', 2000),
        ('${otherWave}', '${otherDevice}', 'primary', 1000);
      insert into public.race_device_timers (race_id, device_id, event_id, timer_id)
      values
        ('${laterWave}', '${laterDevice}', '${eventId}', '${timer}'),
        ('${earlyWave}', '${prior}', '${eventId}', '${timer}'),
        ('${otherWave}', '${otherDevice}', '${otherEvent}', '${timer}');

      do $body$
      declare
        timer_rows jsonb;
        outsider_rows jsonb;
        official_before jsonb;
        official_after jsonb;
        official_frozen jsonb;
      begin
        set local role authenticated;
        ${asAccount(timer)}
        ${captureOpenHandoffs('timer_rows')}
        ${asAccount(outsider)}
        ${captureOpenHandoffs('outsider_rows')}
        ${asAccount(official)}
        ${captureOpenHandoffs('official_before')}
        perform public.approve_timing_device_handoff('${earlyWave}', '${prior}', '${spare}');
        ${captureOpenHandoffs('official_after')}

        reset role;
        insert into public.race_starts (race_id, version, gun_ms, source, entered_by)
        values ('${earlyWave}', 1, 1100, 'radio', '${official}');
        insert into public.result_snapshots (
          race_id, seq, frozen_by, engine_version, gun_time_version, crossings_watermark,
          rulings_watermark, created_after_official_load, device_evidence
        ) values ('${earlyWave}', 1, '${official}', 'fixture-engine', 1, '{}', '{}', false, '[]');
        set local role authenticated;
        ${asAccount(official)}
        ${captureOpenHandoffs('official_frozen')}

        reset role;
        perform set_config('fixture.payload', jsonb_build_object(
          'grants', jsonb_build_object(
            'anon', has_function_privilege('anon', 'public.list_my_open_device_handoffs()', 'execute'),
            'service', has_function_privilege('service_role', 'public.list_my_open_device_handoffs()', 'execute'),
            'authenticated', has_function_privilege('authenticated', 'public.list_my_open_device_handoffs()', 'execute'),
            'public', has_function_privilege('public', 'public.list_my_open_device_handoffs()', 'execute')
          ),
          'timer', timer_rows,
          'outsider', outsider_rows,
          'before', official_before,
          'after', official_after,
          'frozen', official_frozen
        )::text, true);
      end
      $body$;
      select current_setting('fixture.payload');
      rollback;
    `));

    expect(observed.grants).toEqual({ anon: false, service: false, authenticated: true, public: false });
    expect(observed.timer).toEqual([]);
    expect(observed.outsider).toEqual([]);
    expect(observed.before).toEqual([early, later]);
    expect(observed.after).toEqual([{ ...early, device_id: spare }, later]);
    expect(observed.frozen).toEqual([later]);
  });

  test('officials see only their own open phones, earliest event date first @smoke', () => {
    const firstOfficial = randomUUID();
    const secondOfficial = randomUUID();
    const timer = randomUUID();
    const club = randomUUID();
    const earlierEvent = randomUUID();
    const laterEvent = randomUUID();
    const otherEvent = randomUUID();
    const earlierWave = randomUUID();
    const laterWave = randomUUID();
    const otherWave = randomUUID();
    const earlierDevice = randomUUID();
    const laterDevice = randomUUID();
    const otherDevice = randomUUID();
    const earlier = {
      race_id: earlierWave,
      event_name: 'Zebra crit',
      event_date: '2030-04-06',
      wave_name: 'Late start',
      device_id: earlierDevice,
    };
    const later = {
      race_id: laterWave,
      event_name: 'Alpha crit',
      event_date: '2030-04-08',
      wave_name: 'Early start',
      device_id: laterDevice,
    };
    const other = {
      race_id: otherWave,
      event_name: 'Middle crit',
      event_date: '2030-04-07',
      wave_name: 'Other wave',
      device_id: otherDevice,
    };

    const observed = JSON.parse(psql(`
      begin;
      insert into auth.users (id) values ('${firstOfficial}'), ('${secondOfficial}'), ('${timer}');
      insert into public.organizations (id, name) values ('${club}', 'Fixture club');
      insert into public.events (id, organization_id, name, event_date, venue, timezone, discipline)
      values
        ('${laterEvent}', '${club}', 'Alpha crit', '2030-04-08', 'Fixture park', 'America/Los_Angeles', 'criterium'),
        ('${otherEvent}', '${club}', 'Middle crit', '2030-04-07', 'Other park', 'America/Los_Angeles', 'criterium'),
        ('${earlierEvent}', '${club}', 'Zebra crit', '2030-04-06', 'Zebra park', 'America/Los_Angeles', 'criterium');
      insert into public.races (id, event_id, name, scheduled_start_ms, lap_count)
      values
        ('${laterWave}', '${laterEvent}', 'Early start', 1000, 3),
        ('${otherWave}', '${otherEvent}', 'Other wave', 50, 3),
        ('${earlierWave}', '${earlierEvent}', 'Late start', 9000, 3);
      insert into public.event_staff_assignments (event_id, user_id, role)
      values
        ('${earlierEvent}', '${firstOfficial}', 'official'),
        ('${laterEvent}', '${firstOfficial}', 'official'),
        ('${otherEvent}', '${secondOfficial}', 'official'),
        ('${earlierEvent}', '${timer}', 'timer'),
        ('${laterEvent}', '${timer}', 'timer'),
        ('${otherEvent}', '${timer}', 'timer');
      insert into public.race_devices (race_id, device_id, role, active_from_ms)
      values
        ('${laterWave}', '${laterDevice}', 'primary', 1000),
        ('${otherWave}', '${otherDevice}', 'primary', 50),
        ('${earlierWave}', '${earlierDevice}', 'primary', 9000);
      insert into public.race_device_timers (race_id, device_id, event_id, timer_id)
      values
        ('${laterWave}', '${laterDevice}', '${laterEvent}', '${timer}'),
        ('${otherWave}', '${otherDevice}', '${otherEvent}', '${timer}'),
        ('${earlierWave}', '${earlierDevice}', '${earlierEvent}', '${timer}');

      do $body$
      declare
        first_rows jsonb;
        second_rows jsonb;
      begin
        set local role authenticated;
        ${asAccount(firstOfficial)}
        ${captureOpenHandoffs('first_rows')}
        ${asAccount(secondOfficial)}
        ${captureOpenHandoffs('second_rows')}
        reset role;
        perform set_config('fixture.payload', jsonb_build_object(
          'firstOfficial', first_rows,
          'secondOfficial', second_rows
        )::text, true);
      end
      $body$;
      select current_setting('fixture.payload');
      rollback;
    `));

    expect(observed.firstOfficial).toEqual([earlier, later]);
    expect(observed.secondOfficial).toEqual([other]);
  });

  test('a timer assignment reports primary or replacement and keeps the latest gun time @smoke', () => {
    const official = randomUUID();
    const timer = randomUUID();
    const otherTimer = randomUUID();
    const outsider = randomUUID();
    const club = randomUUID();
    const eventId = randomUUID();
    const earlyWave = randomUUID();
    const laterWave = randomUUID();
    const prior = randomUUID();
    const spare = randomUUID();
    const laterDevice = randomUUID();

    const observed = JSON.parse(psql(`
      begin;
      insert into auth.users (id) values ('${official}'), ('${timer}'), ('${otherTimer}'), ('${outsider}');
      insert into public.organizations (id, name) values ('${club}', 'Fixture club');
      insert into public.events (id, organization_id, name, event_date, venue, timezone, discipline)
      values ('${eventId}', '${club}', 'Fixture crit', '2030-04-07', 'Fixture park', 'America/Los_Angeles', 'criterium');
      insert into public.races (id, event_id, name, scheduled_start_ms, lap_count)
      values
        ('${laterWave}', '${eventId}', 'Later wave', 5000, 3),
        ('${earlyWave}', '${eventId}', 'Early wave', 1000, 3);
      insert into public.event_staff_assignments (event_id, user_id, role)
      values
        ('${eventId}', '${official}', 'official'),
        ('${eventId}', '${timer}', 'timer'),
        ('${eventId}', '${otherTimer}', 'timer');
      insert into public.race_devices (race_id, device_id, role, active_from_ms)
      values
        ('${laterWave}', '${laterDevice}', 'primary', 5000),
        ('${earlyWave}', '${prior}', 'primary', 1000);
      insert into public.race_device_timers (race_id, device_id, event_id, timer_id)
      values
        ('${laterWave}', '${laterDevice}', '${eventId}', '${otherTimer}'),
        ('${earlyWave}', '${prior}', '${eventId}', '${timer}');

      do $body$
      declare
        handoff bigint;
        timer_before jsonb;
        other_before jsonb;
        official_rows jsonb;
        outsider_rows jsonb;
        timer_after jsonb;
        other_after jsonb;
        prior_binding_kept boolean;
      begin
        set local role authenticated;
        ${asAccount(timer)}
        ${captureAssignments('timer_before')}
        ${asAccount(otherTimer)}
        ${captureAssignments('other_before')}
        ${asAccount(official)}
        ${captureAssignments('official_rows')}
        ${asAccount(outsider)}
        ${captureAssignments('outsider_rows')}

        ${asAccount(official)}
        handoff := public.approve_timing_device_handoff('${earlyWave}', '${prior}', '${spare}');
        reset role;
        insert into public.race_starts (race_id, version, gun_ms, source, entered_by)
        values
          ('${earlyWave}', 1, 1100, 'radio', '${official}'),
          ('${earlyWave}', 2, 900, 'radio', '${official}');
        select exists (
          select from public.race_device_timers
          where race_id = '${earlyWave}' and device_id = '${prior}'
        ) into prior_binding_kept;
        set local role authenticated;
        ${asAccount(timer)}
        ${captureAssignments('timer_after')}
        ${asAccount(otherTimer)}
        ${captureAssignments('other_after')}

        reset role;
        perform set_config('fixture.payload', jsonb_build_object(
          'grants', jsonb_build_object(
            'anon', has_function_privilege('anon', 'public.list_my_timing_assignments()', 'execute'),
            'service', has_function_privilege('service_role', 'public.list_my_timing_assignments()', 'execute'),
            'authenticated', has_function_privilege('authenticated', 'public.list_my_timing_assignments()', 'execute'),
            'public', has_function_privilege('public', 'public.list_my_timing_assignments()', 'execute')
          ),
          'handoffMs', handoff,
          'priorBindingKept', prior_binding_kept,
          'timerBefore', timer_before,
          'otherBefore', other_before,
          'official', official_rows,
          'outsider', outsider_rows,
          'timerAfter', timer_after,
          'otherAfter', other_after
        )::text, true);
      end
      $body$;
      select current_setting('fixture.payload');
      rollback;
    `));

    const laterAssignment = {
      race_id: laterWave,
      device_id: laterDevice,
      event_name: 'Fixture crit',
      wave_name: 'Later wave',
      active_from_ms: 5000,
      gun_time_ms: null,
      role: 'primary',
    };
    expect(observed.grants).toEqual({ anon: false, service: false, authenticated: true, public: false });
    expect(observed.official).toEqual([]);
    expect(observed.outsider).toEqual([]);
    expect(observed.timerBefore).toEqual([{
      race_id: earlyWave,
      device_id: prior,
      event_name: 'Fixture crit',
      wave_name: 'Early wave',
      active_from_ms: 1000,
      gun_time_ms: null,
      role: 'primary',
    }]);
    expect(observed.otherBefore).toEqual([laterAssignment]);
    expect(observed.priorBindingKept).toBe(true);
    expect(observed.handoffMs).toBeGreaterThan(1000);
    expect(observed.timerAfter).toEqual([{
      race_id: earlyWave,
      device_id: spare,
      event_name: 'Fixture crit',
      wave_name: 'Early wave',
      active_from_ms: observed.handoffMs,
      gun_time_ms: 900, // the latest version, though its time is earlier
      role: 'replacement',
    }]);
    expect(observed.otherAfter).toEqual([laterAssignment]);
  });

  test('the open handoff database script passes on the migrated schema', () => {
    psql(readFileSync(path.join(repoRoot, 'supabase/tests/list_open_device_handoffs.sql'), 'utf8'));
  });
});
