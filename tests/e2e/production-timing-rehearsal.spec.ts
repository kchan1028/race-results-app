// @covers scripts/rehearse-timing.sh
// @covers playwright.timing-rehearsal.config.ts
// @covers playwright.offline.config.ts
// @covers tests/rehearsal/timing-service.cjs
// @covers supabase/tests/fixtures/production-timing-rehearsal.sql
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { expect, test } from '@playwright/test';

const repoRoot = process.cwd();
const playwrightCli = path.join(repoRoot, 'node_modules/@playwright/test/cli.js');
const waveId = '20000000-0000-4000-8000-000000000003';
const deviceId = '20000000-0000-4000-8000-000000000005';
const timerId = '10000000-0000-4000-8000-000000000002';
const serviceOrigin = 'http://127.0.0.1:3155';

type CommandResult = { status: number | null; stdout: string; stderr: string };

function run(command: string, args: string[], env?: NodeJS.ProcessEnv): CommandResult {
  const result = spawnSync(command, args, { encoding: 'utf8', env });
  return {
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: `${result.stderr ?? ''}${result.error ? result.error.message : ''}`,
  };
}

function listedTests(config: string): string {
  const listed = run(process.execPath, [playwrightCli, 'test', '--config', config, '--list']);
  expect(listed.status, listed.stderr).toBe(0);
  return listed.stdout;
}

test('rehearsal configs run one scenario each and do not share a result folder @smoke', () => {
  const production = listedTests('playwright.timing-rehearsal.config.ts');
  const offline = listedTests('playwright.offline.config.ts');

  expect(production).toContain('production-timing.spec.ts');
  expect(production).not.toContain('timing-offline-reload.spec.ts');
  expect(production).toContain('Total: 1 test in 1 file');
  expect(offline).toContain('timing-offline-reload.spec.ts');
  expect(offline).not.toContain('production-timing.spec.ts');
  expect(offline).toContain('Total: 1 test in 1 file');

  const productionConfig = readFileSync('playwright.timing-rehearsal.config.ts', 'utf8');
  const offlineConfig = readFileSync('playwright.offline.config.ts', 'utf8');
  expect(productionConfig).toContain("testDir: './tests/rehearsal'");
  expect(productionConfig).toContain("testMatch: 'production-timing.spec.ts'");
  expect(productionConfig).toContain("baseURL: 'http://127.0.0.1:3154'");
  expect(productionConfig).toContain("trace: 'on'");
  expect(offlineConfig).toContain("testMatch: 'timing-offline-reload.spec.ts'");
  expect(offlineConfig).not.toContain('production-timing.spec.ts');
});

test('the timing runner stores each run privately and checks the frozen finish @smoke', () => {
  const script = readFileSync('scripts/rehearse-timing.sh', 'utf8');
  const cleanup = script.slice(script.indexOf('cleanup()'), script.indexOf('trap cleanup'));
  expect(cleanup).toContain('kill "$app_pid"');
  expect(cleanup).toContain('kill "$service_pid"');
  expect(cleanup).toContain('docker stop "$container"');
  expect(script).toContain("trap 'exit 130' INT");
  expect(script).toContain("trap 'exit 143' TERM");

  const steps = [
    'mkdir -p rehearsal-results',
    'mktemp -d rehearsal-results/production-timing.XXXXXX',
    'randomBytes(24).toString("hex")',
    'NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:3155',
    'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=fixture-public',
    '--publish 127.0.0.1::5432',
    'supabase/tests/fixtures/schema-bootstrap.sql supabase/migrations/*.sql \\\n  supabase/tests/fixtures/production-timing-rehearsal.sql',
    'postgresql://postgres:${fixture_password}@127.0.0.1:${port}/postgres',
    'node tests/rehearsal/timing-service.cjs',
    'postgresql://fixture_freeze:${fixture_password}@127.0.0.1:${port}/postgres',
    'next start --hostname 127.0.0.1 --port 3154',
    'npx playwright test --config playwright.timing-rehearsal.config.ts --output "$run_dir/browser"',
    "test \"$(run_sql -Atc 'select count(*) from public.result_snapshots')\" = 1",
    "test \"$(run_sql -Atc 'select count(*) from public.official_result_loads')\" = 1",
    "test \"$(run_sql -Atc 'select crossing_count from public.device_wave_events')\" = 11",
    "test \"$(run_sql -Atc 'select count(*) from public.crossings')\" = 12",
  ];
  let from = 0;
  for (const step of steps) {
    const at = script.indexOf(step, from);
    expect(at, step).toBeGreaterThanOrEqual(0);
    from = at + step.length;
  }
  expect(readFileSync('.gitignore', 'utf8')).toContain('/rehearsal-results/');
});

test('the timing service refuses a database that is not on loopback @smoke', () => {
  const refused = run(process.execPath, ['tests/rehearsal/timing-service.cjs'], {
    ...process.env,
    RACE_TEST_POSTGRES_URL: 'postgresql://postgres:fixture@example.com:5432/postgres',
  });
  expect(refused.status).not.toBe(0);
  expect(refused.stderr).toContain('127.0.0.1');
  expect(refused.stderr).not.toContain('fixture@');
});

let containerId = '';
let databasePassword = '';
let service: ChildProcess | undefined;
let serviceLog = '';

function applySql(sql: string, file = false): string {
  const result = spawnSync('docker', [
    'exec', '-i', containerId, 'psql', '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres',
    ...(file ? [] : ['--tuples-only', '--no-align']),
  ], { input: sql, encoding: 'utf8' });
  const stderr = `${result.stderr ?? ''}${result.error ? result.error.message : ''}`;
  expect(result.status, stderr).toBe(0);
  return (result.stdout ?? '').trim();
}

function rows(sql: string): string[] {
  return applySql(sql).split('\n').filter((line) => line.length > 0);
}

function waitUntilReady() {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    if (run('docker', ['exec', containerId, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres', '--quiet']).status === 0) return;
    spawnSync('sleep', ['1']);
  }
  const logs = run('docker', ['logs', '--tail', '30', containerId]);
  throw new Error(`Postgres did not become ready.\n${logs.stderr}\n${logs.stdout}`);
}

async function waitForService() {
  const started = Date.now();
  let lastError = '';
  while (Date.now() - started < 10_000) {
    if (service?.exitCode !== null) throw new Error(`Timing service exited ${service?.exitCode}.\n${serviceLog}`);
    try {
      const response = await fetch(`${serviceOrigin}/auth/v1/user`);
      if (response.status === 401) return;
      lastError = `status ${response.status}`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`Timing service did not listen on 3155. ${lastError}\n${serviceLog}`);
}

function fixtureHeaders(token?: string, prefer?: string): Headers {
  const headers = new Headers({ apikey: 'fixture-public' });
  if (token) headers.set('authorization', `Bearer ${token}`);
  if (prefer) headers.set('prefer', prefer);
  return headers;
}

test.describe('production timing fixture service', () => {
  test.describe.configure({ mode: 'serial', timeout: 180_000 });

  test.beforeAll(async () => {
    databasePassword = randomBytes(24).toString('hex');
    const started = spawnSync('docker', [
      'run', '--detach', '--rm',
      '--publish', '127.0.0.1::5432',
      '--env', `POSTGRES_PASSWORD=${databasePassword}`,
      'postgres:17-alpine',
    ], { encoding: 'utf8' });
    expect(started.status, started.stderr ?? '').toBe(0);
    containerId = (started.stdout ?? '').trim();
    waitUntilReady();

    applySql(readFileSync(path.join(repoRoot, 'supabase/tests/fixtures/schema-bootstrap.sql'), 'utf8'), true);
    for (const migration of readdirSync(path.join(repoRoot, 'supabase/migrations')).filter((name) => name.endsWith('.sql')).sort()) {
      applySql(readFileSync(path.join(repoRoot, 'supabase/migrations', migration), 'utf8'), true);
    }
    applySql(readFileSync(path.join(repoRoot, 'supabase/tests/fixtures/production-timing-rehearsal.sql'), 'utf8'), true);

    const published = run('docker', ['port', containerId, '5432/tcp']);
    expect(published.status, published.stderr).toBe(0);
    const port = (published.stdout.trim().split('\n')[0] ?? '').split(':').at(-1);
    service = spawn(process.execPath, ['tests/rehearsal/timing-service.cjs'], {
      env: {
        ...process.env,
        RACE_TEST_POSTGRES_URL: `postgresql://postgres:${databasePassword}@127.0.0.1:${port}/postgres`,
      },
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    service.stderr?.on('data', (chunk: Buffer) => {
      serviceLog += chunk.toString();
    });
    await waitForService();
  });

  test.afterAll(() => {
    if (service && service.exitCode === null) service.kill();
    if (containerId) spawnSync('docker', ['stop', containerId], { encoding: 'utf8' });
  });

  test('the fixture starts with twelve riders and an empty finish', () => {
    expect(rows('select bib from public.entries order by bib')).toEqual(
      Array.from({ length: 12 }, (_, index) => String(101 + index)),
    );
    expect(rows('select role from public.event_staff_assignments order by role')).toEqual(['official', 'timer']);
    expect(applySql('select gun_ms from public.race_starts')).toBe('1000');
    expect(applySql('select preselected_for_shadow from public.races')).toBe('t');
    expect(applySql("select pg_has_role('fixture_freeze', 'race_freeze_executor', 'member')")).toBe('t');
    expect(applySql('select count(*) from public.crossings')).toBe('0');
    expect(applySql('select count(*) from public.result_snapshots')).toBe('0');
    expect(applySql('select count(*) from public.official_result_loads')).toBe('0');
    expect(applySql('select count(*) from public.device_wave_events')).toBe('0');
  });

  test('a timer capture is stored once, and the official can place the missing rider', async () => {
    const anonymous = await fetch(`${serviceOrigin}/auth/v1/user`);
    expect(anonymous.status).toBe(401);
    expect(anonymous.headers.get('access-control-allow-origin')).toBe('http://127.0.0.1:3154');
    expect(await anonymous.json()).toEqual({ message: 'Invalid credentials' });

    const clock = await fetch(`${serviceOrigin}/rest/v1/rpc/timing_server_epoch_ms`, {
      headers: fixtureHeaders('fixture-timer'),
    });
    expect(clock.status).toBe(200);
    const epoch = await clock.json();
    expect(typeof epoch).toBe('number');
    expect(epoch).toBeGreaterThan(1_000_000_000_000);

    const assignments = await fetch(`${serviceOrigin}/rest/v1/rpc/list_my_timing_assignments`, {
      headers: fixtureHeaders('fixture-timer'),
    });
    expect(await assignments.json()).toEqual([{
      race_id: waveId,
      device_id: deviceId,
      event_name: 'Fixture crit',
      wave_name: 'Fixture wave',
      active_from_ms: 1000,
    }]);
    const officialAssignments = await fetch(`${serviceOrigin}/rest/v1/rpc/list_my_timing_assignments`, {
      headers: fixtureHeaders('fixture-official'),
    });
    expect(await officialAssignments.json()).toEqual([]);

    const review = await fetch(`${serviceOrigin}/rest/v1/rpc/load_official_wave_review`, {
      method: 'POST',
      headers: fixtureHeaders('fixture-official'),
    });
    expect(review.status, serviceLog).toBe(200);
    const loaded = await review.json();
    expect(loaded).toHaveLength(1);
    expect(loaded[0].discipline).toBe('criterium');
    expect(loaded[0].gun_time_ms).toBe(1000);
    expect(loaded[0].wave_bibs).toEqual(Array.from({ length: 12 }, (_, index) => 101 + index));

    const clientId = randomUUID();
    const crossingId = randomUUID();
    const capture = {
      client_id: clientId,
      crossing_id: crossingId,
      version: 1,
      race_id: waveId,
      bib: 101,
      captured_at_ms: 5_000,
      crossed_at_ms: 5_000,
      device_id: deviceId,
      clock_offset_ms: 0,
      source: 'manual',
      state: 'accepted',
      operator_id: timerId,
      device_seq: 1,
      deleted: false,
    };
    const postCapture = (prefer = 'resolution=ignore-duplicates') => fetch(
      `${serviceOrigin}/rest/v1/crossings?on_conflict=client_id,race_id,device_id,operator_id`,
      { method: 'POST', headers: fixtureHeaders('fixture-timer', prefer), body: JSON.stringify(capture) },
    );
    const stored = await postCapture();
    expect(stored.status, serviceLog).toBe(201);
    const retry = await postCapture();
    expect(retry.status, serviceLog).toBe(201);
    expect(applySql('select count(*) from public.crossings')).toBe('1');

    const missingConflict = await fetch(`${serviceOrigin}/rest/v1/crossings`, {
      method: 'POST',
      headers: fixtureHeaders('fixture-timer', 'resolution=ignore-duplicates'),
      body: JSON.stringify(capture),
    });
    expect(missingConflict.status).toBe(500);
    const officialWrite = await fetch(
      `${serviceOrigin}/rest/v1/crossings?on_conflict=client_id,race_id,device_id,operator_id`,
      {
        method: 'POST',
        headers: fixtureHeaders('fixture-official', 'resolution=ignore-duplicates'),
        body: JSON.stringify({ ...capture, client_id: randomUUID(), crossing_id: randomUUID(), device_seq: 2 }),
      },
    );
    expect(officialWrite.status).toBe(500);
    expect(applySql('select count(*) from public.crossings')).toBe('1');

    const reportId = randomUUID();
    const report = {
      client_id: reportId,
      race_id: waveId,
      device_id: deviceId,
      kind: 'end',
      crossing_count: 11,
      last_seq: 11,
      captured_at_ms: 8_000,
      source: 'device',
      entered_by: timerId,
    };
    const filed = await fetch(`${serviceOrigin}/rest/v1/device_wave_events`, {
      method: 'POST',
      headers: fixtureHeaders('fixture-timer'),
      body: JSON.stringify(report),
    });
    expect(filed.status, serviceLog).toBe(201);
    const filedAgain = await fetch(`${serviceOrigin}/rest/v1/device_wave_events`, {
      method: 'POST',
      headers: fixtureHeaders('fixture-timer'),
      body: JSON.stringify(report),
    });
    expect(filedAgain.status, serviceLog).toBe(201);
    expect(applySql('select crossing_count from public.device_wave_events')).toBe('11');

    const placeId = randomUUID();
    const placed = await fetch(`${serviceOrigin}/rest/v1/rpc/record_unmeasured_place`, {
      method: 'POST',
      headers: fixtureHeaders('fixture-official'),
      body: JSON.stringify({
        wave_id: waveId,
        write_id: placeId,
        rider_bib: 102,
        anchor_id: crossingId,
        anchor_version: 1,
        evidence: 'video',
      }),
    });
    expect(placed.status, serviceLog).toBe(200);
    expect(await placed.json()).toBe(placeId);
    expect(applySql('select count(*) from public.crossings')).toBe('2');
    expect(applySql(`select bib || ' ' || coalesce(crossed_at_ms::text, 'none') from public.crossings order by bib`))
      .toBe('101 5000\n102 none');
  });
});
