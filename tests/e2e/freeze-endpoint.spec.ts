// @covers src/server/public-results.ts
// @covers supabase/migrations/20261225110000_public_series_read.sql
// @covers src/app/api/waves/**/freeze/route.ts
// @covers src/app/api/waves/**/finalize/route.ts
// @covers src/shared/results/signed-off.ts
// @covers src/server/prepare-wave-freeze.ts
// @covers supabase/migrations/20261210200000_approve_wave_defaults.sql
// @covers src/server/staff-session.ts
// @covers src/app/api/waves/**/official-results/route.ts
// @covers src/server/compare-official-wave.ts
// @covers supabase/migrations/20261205101000_record_official_results.sql
// @covers supabase/migrations/20261204136000_freeze_server_access.sql
// @covers supabase/migrations/20261204137000_replay_frozen_wave.sql
// @covers supabase/migrations/20261223200000_wave_needs_official.sql
// @covers supabase/migrations/20261226120000_public_official_label.sql
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { expect, test, type APIRequestContext } from '@playwright/test';

const repoRoot = process.cwd();
const gunMs = 1_901_808_000_000;
const finishMs = gunMs + 5_000;

type CommandResult = {
  status: number | null;
  stdout: string;
  stderr: string;
};

type OfficialLoadBody = {
  status?: string;
  error?: string;
  snapshotSeq?: number;
  officialLoad?: number;
  report?: {
    verdict: string;
    counts: {
      officialFinishers: number;
      capturedFinishers: number;
      capturedFinishRows: number;
      uncertainRows: number;
    };
    differences: { bib: number; field: string; shadow: number | null; official: number | null }[];
    explained: unknown[];
    missingBibs: number[];
    lapsNotComparable: number[];
    timesNotComparable: number[];
  };
};

type FreezeBody = {
  status?: string;
  lapRulings?: Record<string, unknown>[];
  error?: string;
  revision?: string;
  snapshotSeq?: number;
  results?: {
    bib: number;
    categoryId: string;
    lapsDown: number | null;
    finishOrder: number | null;
    elapsedMs: number | null;
    status: string;
    place: number | null;
  }[] | null;
  deviceEvidenceComplete?: boolean;
  deviceEvidence?: { device_id: string; status: string }[];
  readiness?: {
    canFreeze: boolean;
    crossingsToFix: number;
    freezeBlockers: string[];
    liveDeviceEvidenceComplete: boolean;
    matchedDeviceCount: number;
    registeredDeviceCount: number;
    steps: { devices: string; riderResults: string };
  };
  reviewState?: { gunTimeVersion: number; crossingVersions: number };
};

let containerId = '';
let driver: ChildProcess | undefined;
let driverOrigin = '';
let driverStderr = '';
const officialId = randomUUID();
const timerId = randomUUID();
const outsiderId = randomUUID();
const waveId = randomUUID();
const emptyWaveId = randomUUID();
const roadWaveId = randomUUID();
const categoryId = randomUUID();
const riderId = randomUUID();
const addedRiderId = randomUUID();
const entryId = randomUUID();
const deviceId = randomUUID();
const crossingId = randomUUID();
const confirmationId = randomUUID();
const pinnedWaveId = randomUUID();
const pinnedCategoryId = randomUUID();
const pinnedRiderId = randomUUID();
const pinnedEntryId = randomUUID();
const pinnedDeviceId = randomUUID();
const pinnedCrossingId = randomUUID();
const pinnedConfirmationId = randomUUID();
const invalidWaveId = randomUUID();
const invalidCategoryId = randomUUID();
const invalidRiderId = randomUUID();
const invalidEntryId = randomUUID();
const invalidDeviceId = randomUUID();
const invalidCrossingId = randomUUID();
const invalidConfirmationId = randomUUID();
const rulingWaveId = randomUUID();
const rulingCategoryId = randomUUID();
const rulingRiderAId = randomUUID();
const rulingRiderBId = randomUUID();
const rulingEntryAId = randomUUID();
const rulingEntryBId = randomUUID();
const rulingDeviceId = randomUUID();
const rulingCrossingAId = randomUUID();
const rulingCrossingBId = randomUUID();
const rulingConfirmationId = randomUUID();

function docker(args: string[], input?: string, env?: NodeJS.ProcessEnv): CommandResult {
  const result = spawnSync('docker', args, { input, encoding: 'utf8', env });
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

function freezeUrl(raceId: string, snapshot?: string) {
  const url = new URL(`/api/waves/${raceId}/freeze`, driverOrigin);
  if (snapshot !== undefined) url.searchParams.set('snapshot', snapshot);
  return url.toString();
}

function bearer(token: string) {
  return { authorization: `Bearer ${token}` };
}

async function officialResultsResponse(
  request: APIRequestContext,
  raceId: string,
  data: unknown,
  token = 'official',
) {
  const response = await request.post(`${driverOrigin}/api/waves/${raceId}/official-results`, {
    headers: bearer(token),
    data,
  });
  const body = await response.json() as OfficialLoadBody;
  return { status: response.status(), cacheControl: response.headers()['cache-control'], body };
}

async function freezeResponse(
  request: APIRequestContext,
  raceId: string,
  options?: { token?: string; snapshot?: string; reviewedInput?: string },
) {
  const headers = options?.token ? bearer(options.token) : undefined;
  const response = options?.reviewedInput === undefined
    ? await request.get(freezeUrl(raceId, options?.snapshot), { headers })
    : await request.post(freezeUrl(raceId), { headers, data: { reviewedInput: options.reviewedInput } });
  const body = await response.json() as FreezeBody;
  return { status: response.status(), cacheControl: response.headers()['cache-control'], body };
}

test('the freeze route requires a staff session and a reviewed revision @smoke', async ({ request }) => {
  const raceId = '11111111-1111-4111-8111-111111111111';
  const missingSession = await request.get(`/api/waves/${raceId}/freeze`);
  expect(missingSession.status()).toBe(401);
  expect(missingSession.headers()['cache-control']).toBe('private, no-store');
  expect(await missingSession.json()).toEqual({ error: 'sign-in-required' });

  const replayWithoutSession = await request.get(`/api/waves/${raceId}/freeze?snapshot=1`);
  expect(replayWithoutSession.status()).toBe(401);
  expect(await replayWithoutSession.json()).toEqual({ error: 'sign-in-required' });

  const blankBearer = await request.get(`/api/waves/${raceId}/freeze`, {
    headers: { authorization: 'Bearer' },
  });
  expect(blankBearer.status()).toBe(401);
  expect(await blankBearer.json()).toEqual({ error: 'sign-in-required' });

  const missingReview = await request.post(`/api/waves/${raceId}/freeze`, { data: {} });
  expect(missingReview.status()).toBe(400);
  expect(missingReview.headers()['cache-control']).toBe('private, no-store');
  expect(await missingReview.json()).toEqual({ error: 'review-required' });

  const shortReview = await request.post(`/api/waves/${raceId}/freeze`, {
    data: { reviewedInput: 'abc' },
  });
  expect(shortReview.status()).toBe(400);
  expect(await shortReview.json()).toEqual({ error: 'review-required' });

  const guessedReview = await request.post(`/api/waves/${raceId}/freeze`, {
    data: { reviewedInput: 'a'.repeat(64) },
  });
  expect(guessedReview.status()).toBe(401);
  expect(await guessedReview.json()).toEqual({ error: 'sign-in-required' });

  const upperReview = await request.post(`/api/waves/${raceId}/freeze`, {
    data: { reviewedInput: 'A'.repeat(64) },
  });
  expect(upperReview.status()).toBe(400);
  expect(upperReview.headers()['cache-control']).toBe('private, no-store');
  expect(await upperReview.json()).toEqual({ error: 'review-required' });

  const numericReview = await request.post(`/api/waves/${raceId}/freeze`, {
    data: { reviewedInput: 64 },
  });
  expect(numericReview.status()).toBe(400);
  expect(await numericReview.json()).toEqual({ error: 'review-required' });

  const invalidJson = await request.post(`/api/waves/${raceId}/freeze`, {
    headers: { 'content-type': 'application/json' },
    data: '{',
  });
  expect(invalidJson.status()).toBe(400);
  expect(await invalidJson.json()).toEqual({ error: 'review-required' });

  const invalidWave = await request.get('/api/waves/not-a-wave/freeze');
  expect(invalidWave.status()).toBe(400);
  expect(invalidWave.headers()['cache-control']).toBe('private, no-store');
  expect(await invalidWave.json()).toEqual({ error: 'invalid-wave' });

  const invalidWaveReview = await request.post('/api/waves/not-a-wave/freeze', {
    data: { reviewedInput: 'ab'.repeat(32) },
  });
  expect(invalidWaveReview.status()).toBe(400);
  expect(invalidWaveReview.headers()['cache-control']).toBe('private, no-store');
  expect(await invalidWaveReview.json()).toEqual({ error: 'invalid-wave' });

  const unreachableSignIn = await request.get(`/api/waves/${raceId}/freeze`, {
    headers: bearer('fixture-token'),
  });
  expect(unreachableSignIn.status()).toBe(503);
  expect(unreachableSignIn.headers()['cache-control']).toBe('private, no-store');
  expect(await unreachableSignIn.json()).toEqual({ error: 'freeze-unavailable' });
});

test('official results require a staff session before they read a wave @smoke', async ({ request }) => {
  const raceId = '11111111-1111-4111-8111-111111111111';
  const missingSession = await request.post(`/api/waves/${raceId}/official-results`, {
    data: {
      snapshotSeq: 1,
      loadId: '11111111-1111-4111-8111-111111111112',
      rows: [{ bib: 7, status: 'OK' }],
    },
  });
  expect(missingSession.status()).toBe(401);
  expect(missingSession.headers()['cache-control']).toBe('private, no-store');
  expect(await missingSession.json()).toEqual({ error: 'sign-in-required' });

  const blankBearer = await request.post(`/api/waves/${raceId}/official-results`, {
    headers: { authorization: 'Bearer' },
    data: { snapshotSeq: 1, loadId: '11111111-1111-4111-8111-111111111112', rows: [{ bib: 7 }] },
  });
  expect(blankBearer.status()).toBe(401);
  expect(blankBearer.headers()['cache-control']).toBe('private, no-store');
  expect(await blankBearer.json()).toEqual({ error: 'sign-in-required' });

  const invalidWave = await request.post('/api/waves/not-a-wave/official-results', { data: {} });
  expect(invalidWave.status()).toBe(400);
  expect(invalidWave.headers()['cache-control']).toBe('private, no-store');
  expect(await invalidWave.json()).toEqual({ error: 'invalid-wave' });

  const unreachableSignIn = await request.post(`/api/waves/${raceId}/official-results`, {
    headers: bearer('fixture-token'),
    data: {
      snapshotSeq: 1,
      loadId: '11111111-1111-4111-8111-111111111112',
      rows: [{ bib: 7, status: 'OK' }],
    },
  });
  expect(unreachableSignIn.status()).toBe(503);
  expect(unreachableSignIn.headers()['cache-control']).toBe('private, no-store');
  expect(await unreachableSignIn.json()).toEqual({ error: 'comparison-unavailable' });
});

test('ending a wave requires a signed-in staff session @smoke', async ({ request }) => {
  const raceId = '11111111-1111-4111-8111-111111111111';
  const missingSession = await request.post(`/api/waves/${raceId}/finalize`);
  expect(missingSession.status()).toBe(401);
  expect(missingSession.headers()['cache-control']).toBe('private, no-store');
  expect(await missingSession.json()).toEqual({ error: 'sign-in-required' });

  const blankBearer = await request.post(`/api/waves/${raceId}/finalize`, {
    headers: { authorization: 'Bearer' },
  });
  expect(blankBearer.status()).toBe(401);
  expect(blankBearer.headers()['cache-control']).toBe('private, no-store');
  expect(await blankBearer.json()).toEqual({ error: 'sign-in-required' });

  const invalidWave = await request.post('/api/waves/not-a-wave/finalize');
  expect(invalidWave.status()).toBe(400);
  expect(invalidWave.headers()['cache-control']).toBe('private, no-store');
  expect(await invalidWave.json()).toEqual({ error: 'invalid-wave' });

  const unavailable = await request.post(`/api/waves/${raceId}/finalize`, {
    headers: bearer('fixture-token'),
  });
  expect(unavailable.status()).toBe(503);
  expect(unavailable.headers()['cache-control']).toBe('private, no-store');
  expect(await unavailable.json()).toEqual({ error: 'approval-unavailable' });
});

test.describe('freeze endpoint', () => {
  test.describe.configure({ mode: 'serial', timeout: 120_000 });

  test.beforeAll(async () => {
    const superPassword = randomBytes(24).toString('hex');
    const loginPassword = randomBytes(24).toString('hex');
    const started = docker(
      [
        'run', '--detach', '--rm',
        '--publish', '127.0.0.1::5432',
        '--env', 'POSTGRES_PASSWORD',
        'postgres:17-alpine',
      ],
      undefined,
      { ...process.env, POSTGRES_PASSWORD: superPassword },
    );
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
    psql(`create role freeze_endpoint_login login password '${loginPassword}' in role race_freeze_executor;`);

    const clubId = randomUUID();
    const critEventId = randomUUID();
    const roadEventId = randomUUID();
    psql(`
      insert into auth.users (id) values ('${officialId}'), ('${timerId}'), ('${outsiderId}');
      insert into public.organizations (id, name) values ('${clubId}', 'Fixture Club');
      insert into public.events (id, organization_id, name, event_date, venue, timezone, discipline) values
        ('${critEventId}', '${clubId}', 'Fixture Streets', '2030-04-07', 'Fixture Park', 'America/Los_Angeles', 'criterium'),
        ('${roadEventId}', '${clubId}', 'Fixture Hills', '2030-04-06', 'Fixture Park', 'America/Los_Angeles', 'road');
      insert into public.event_staff_assignments (event_id, user_id, role) values
        ('${critEventId}', '${officialId}', 'official'),
        ('${critEventId}', '${timerId}', 'timer'),
        ('${roadEventId}', '${officialId}', 'official'),
        ('${roadEventId}', '${outsiderId}', 'official');
      insert into public.races (id, event_id, name, scheduled_start_ms, lap_count, distance_meters) values
        ('${waveId}', '${critEventId}', 'Fixture crit wave', ${gunMs}, 1, null),
        ('${emptyWaveId}', '${critEventId}', 'Empty crit wave', ${gunMs}, 12, null),
        ('${roadWaveId}', '${roadEventId}', 'Fixture road wave', ${gunMs}, null, 1000);
      update public.races set preselected_for_shadow = true where id = '${waveId}';
      insert into public.categories (id, race_id, name) values ('${categoryId}', '${waveId}', 'A');
      insert into public.riders (id, name) values ('${riderId}', 'Fixture rider'), ('${addedRiderId}', 'Added rider');
      insert into public.entries (id, event_id, race_id, category_id, rider_id, bib) values
        ('${entryId}', '${critEventId}', '${waveId}', '${categoryId}', '${riderId}', 7);
      insert into public.race_starts (race_id, version, gun_ms, source, entered_by) values
        ('${waveId}', 1, ${gunMs}, 'starter_phone', '${officialId}');
      insert into public.race_devices (race_id, device_id, role, active_from_ms, active_to_ms) values
        ('${waveId}', '${deviceId}', 'primary', ${gunMs}, null);
      insert into public.crossings (
        crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms,
        clock_offset_ms, source, state, device_id, operator_id
      ) values (
        '${crossingId}', 1, '${randomUUID()}', '${waveId}', 7, ${finishMs}, ${finishMs},
        0, 'manual', 'accepted', '${deviceId}', '${officialId}'
      );
      insert into public.race_confirmations (id, race_id, observer_name, confirmed_by, ruling_watermark)
      select '${confirmationId}', '${waveId}', 'Fixture Observer', '${officialId}',
        timing_private.current_ruling_watermark('${waveId}'::uuid);
      insert into public.races (id, event_id, name, scheduled_start_ms, lap_count, distance_meters) values
        ('${pinnedWaveId}', '${critEventId}', 'Pinned crit wave', ${gunMs}, 1, null),
        ('${invalidWaveId}', '${critEventId}', 'Invalid crit wave', ${gunMs}, 1, null);
      insert into public.categories (id, race_id, name) values
        ('${pinnedCategoryId}', '${pinnedWaveId}', 'A'),
        ('${invalidCategoryId}', '${invalidWaveId}', 'A');
      insert into public.riders (id, name) values
        ('${pinnedRiderId}', 'Pinned rider'),
        ('${invalidRiderId}', 'Invalid rider');
      insert into public.entries (id, event_id, race_id, category_id, rider_id, bib) values
        ('${pinnedEntryId}', '${critEventId}', '${pinnedWaveId}', '${pinnedCategoryId}', '${pinnedRiderId}', 11),
        ('${invalidEntryId}', '${critEventId}', '${invalidWaveId}', '${invalidCategoryId}', '${invalidRiderId}', 12);
      insert into public.race_starts (race_id, version, gun_ms, source, entered_by) values
        ('${pinnedWaveId}', 1, ${gunMs}, 'starter_phone', '${officialId}'),
        ('${invalidWaveId}', 1, ${gunMs}, 'starter_phone', '${officialId}');
      insert into public.race_devices (race_id, device_id, role, active_from_ms, active_to_ms) values
        ('${pinnedWaveId}', '${pinnedDeviceId}', 'primary', ${gunMs}, null),
        ('${invalidWaveId}', '${invalidDeviceId}', 'primary', ${gunMs}, null);
      insert into public.crossings (
        crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms,
        clock_offset_ms, source, state, device_id, operator_id
      ) values
        ('${pinnedCrossingId}', 1, '${randomUUID()}', '${pinnedWaveId}', 11, ${finishMs}, ${finishMs},
          0, 'manual', 'accepted', '${pinnedDeviceId}', '${officialId}'),
        ('${invalidCrossingId}', 1, '${randomUUID()}', '${invalidWaveId}', 12, ${finishMs}, ${finishMs},
          0, 'manual', 'accepted', '${invalidDeviceId}', '${officialId}');
      insert into public.entry_rulings (
        entry_id, version, client_id, kind, laps_down, source, made_by, made_at_ms
      ) values (
        '${invalidEntryId}', 1, '${randomUUID()}', 'laps_down', 1, 'judge', '${officialId}', ${gunMs}
      );
      insert into public.race_confirmations (id, race_id, observer_name, confirmed_by, ruling_watermark)
      select confirmation.id, confirmation.race_id, 'Fixture Observer', '${officialId}',
        timing_private.current_ruling_watermark(confirmation.race_id)
      from (values
        ('${pinnedConfirmationId}'::uuid, '${pinnedWaveId}'::uuid),
        ('${invalidConfirmationId}'::uuid, '${invalidWaveId}'::uuid)
      ) as confirmation(id, race_id);
      insert into public.races (id, event_id, name, scheduled_start_ms, lap_count, distance_meters) values
        ('${rulingWaveId}', '${critEventId}', 'Ruling crit wave', ${gunMs}, 1, null);
      insert into public.categories (id, race_id, name) values
        ('${rulingCategoryId}', '${rulingWaveId}', 'A');
      insert into public.riders (id, name) values
        ('${rulingRiderAId}', 'Ruling finisher'),
        ('${rulingRiderBId}', 'Ruling non-finisher');
      insert into public.entries (id, event_id, race_id, category_id, rider_id, bib) values
        ('${rulingEntryAId}', '${critEventId}', '${rulingWaveId}', '${rulingCategoryId}', '${rulingRiderAId}', 21),
        ('${rulingEntryBId}', '${critEventId}', '${rulingWaveId}', '${rulingCategoryId}', '${rulingRiderBId}', 22);
      insert into public.race_starts (race_id, version, gun_ms, source, entered_by) values
        ('${rulingWaveId}', 1, ${gunMs}, 'starter_phone', '${officialId}');
      insert into public.race_devices (race_id, device_id, role, active_from_ms, active_to_ms) values
        ('${rulingWaveId}', '${rulingDeviceId}', 'primary', ${gunMs}, null);
      insert into public.crossings (
        crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms,
        clock_offset_ms, source, state, device_id, operator_id
      ) values
        ('${rulingCrossingAId}', 1, '${randomUUID()}', '${rulingWaveId}', 21, ${finishMs}, ${finishMs},
          0, 'manual', 'accepted', '${rulingDeviceId}', '${officialId}'),
        ('${rulingCrossingBId}', 1, '${randomUUID()}', '${rulingWaveId}', 22, ${gunMs + 8_000}, ${gunMs + 8_000},
          0, 'manual', 'accepted', '${rulingDeviceId}', '${officialId}');
      insert into public.race_confirmations (id, race_id, observer_name, confirmed_by, ruling_watermark)
      select '${rulingConfirmationId}', '${rulingWaveId}', 'Fixture Observer', '${officialId}',
        timing_private.current_ruling_watermark('${rulingWaveId}'::uuid);
    `);

    const listed = docker(['port', containerId, '5432/tcp']);
    expect(listed.status, listed.stderr).toBe(0);
    const published = listed.stdout.trim().split('\n')[0] ?? '';
    const port = published.slice(published.lastIndexOf(':') + 1);
    const databaseUrl = `postgresql://freeze_endpoint_login:${loginPassword}@127.0.0.1:${port}/postgres?sslmode=disable`;

    driver = spawn(process.execPath, [
      '--conditions=react-server',
      '--experimental-strip-types',
      '--disable-warning=MODULE_TYPELESS_PACKAGE_JSON',
      '--import', './tests/e2e/freeze-endpoint-register.mjs',
      'tests/e2e/freeze-endpoint-driver.mjs',
    ], {
      env: {
        ...process.env,
        RACE_FREEZE_DATABASE_URL: databaseUrl,
        OFFICIAL_ID: officialId,
        TIMER_ID: timerId,
        OUTSIDER_ID: outsiderId,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    driver.stderr?.on('data', (chunk: Buffer) => {
      driverStderr += chunk.toString();
    });
    driverOrigin = await new Promise<string>((resolve, reject) => {
      let output = '';
      const timer = setTimeout(() => reject(new Error(`The freeze driver did not start.\n${driverStderr}\n${output}`)), 20_000);
      driver?.stdout?.on('data', (chunk: Buffer) => {
        output += chunk.toString();
        const match = output.match(/READY (\S+)/);
        if (!match) return;
        clearTimeout(timer);
        resolve(match[1]);
      });
      driver?.on('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`The freeze driver exited ${code}.\n${driverStderr}\n${output}`));
      });
    });
  });

  test.afterAll(() => {
    if (driver && driver.exitCode === null) driver.kill();
    if (containerId) docker(['stop', containerId]);
  });

  test('public series standings use released results only and keep places when a rider is hidden @smoke', async ({ request }) => {
    const clubId = psql(`select id from public.organizations where name = 'Fixture Club'`);
    const seriesId = randomUUID();
    const earlyEventId = randomUUID();
    const scoringEventId = randomUUID();
    const scoringWaveId = randomUUID();
    const scoringCategoryId = randomUUID();
    const winnerId = randomUUID();
    const secondId = randomUUID();
    const winnerEntryId = randomUUID();
    const secondEntryId = randomUUID();
    const scoringDeviceId = randomUUID();
    const winnerCrossingId = randomUUID();
    const secondCrossingId = randomUUID();
    const scoringConfirmationId = randomUUID();
    const secondFinishMs = finishMs + 1_000;
    const winnerLicence = 'SERIES-LICENCE-WIN';
    const secondLicence = 'SERIES-LICENCE-TWO';
    psql(`
      insert into public.events (id, organization_id, name, event_date, venue, timezone, discipline) values
        ('${earlyEventId}', '${clubId}', 'Early public race', '2030-05-01', 'Fixture Park', 'America/Los_Angeles', 'criterium'),
        ('${scoringEventId}', '${clubId}', 'Scoring race', '2030-06-02', 'Fixture Park', 'America/Los_Angeles', 'criterium');
      insert into public.event_staff_assignments (event_id, user_id, role) values
        ('${scoringEventId}', '${officialId}', 'official');
      insert into public.races (id, event_id, name, scheduled_start_ms, lap_count) values
        ('${scoringWaveId}', '${scoringEventId}', 'Scoring wave', ${gunMs}, 1);
      insert into public.categories (id, race_id, name) values ('${scoringCategoryId}', '${scoringWaveId}', 'Series A');
      insert into public.riders (id, organization_id, name, licence_number, birth_year) values
        ('${winnerId}', '${clubId}', 'Series winner', '${winnerLicence}', 1991),
        ('${secondId}', '${clubId}', 'Series second', '${secondLicence}', 1992);
      insert into public.entries (id, event_id, race_id, category_id, rider_id, bib, team) values
        ('${winnerEntryId}', '${scoringEventId}', '${scoringWaveId}', '${scoringCategoryId}', '${winnerId}', 21, 'Red team'),
        ('${secondEntryId}', '${scoringEventId}', '${scoringWaveId}', '${scoringCategoryId}', '${secondId}', 22, 'Blue team');
      insert into public.race_starts (race_id, version, gun_ms, source, entered_by) values
        ('${scoringWaveId}', 1, ${gunMs}, 'starter_phone', '${officialId}');
      insert into public.race_devices (race_id, device_id, role, active_from_ms, active_to_ms) values
        ('${scoringWaveId}', '${scoringDeviceId}', 'primary', ${gunMs}, null);
      insert into public.crossings (
        crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms,
        clock_offset_ms, source, state, device_id, operator_id
      ) values
        ('${winnerCrossingId}', 1, '${randomUUID()}', '${scoringWaveId}', 21, ${finishMs}, ${finishMs},
          0, 'manual', 'accepted', '${scoringDeviceId}', '${officialId}'),
        ('${secondCrossingId}', 1, '${randomUUID()}', '${scoringWaveId}', 22, ${secondFinishMs}, ${secondFinishMs},
          0, 'manual', 'accepted', '${scoringDeviceId}', '${officialId}');
      insert into public.race_confirmations (id, race_id, observer_name, confirmed_by, ruling_watermark)
      select '${scoringConfirmationId}', '${scoringWaveId}', 'Fixture Observer', '${officialId}',
        timing_private.current_ruling_watermark('${scoringWaveId}'::uuid);
      insert into public.series (id, organization_id, name) values ('${seriesId}', '${clubId}', 'Public series');
      insert into public.series_points (series_id, place, points) values
        ('${seriesId}', 1, 20), ('${seriesId}', 2, 17);
      insert into public.series_events (series_id, event_id, organization_id, points_multiplier) values
        ('${seriesId}', '${earlyEventId}', '${clubId}', 1),
        ('${seriesId}', '${scoringEventId}', '${clubId}', 2);
    `);

    const seriesUrl = `${driverOrigin}/public-series?series=${seriesId}`;
    const readSeries = async () => {
      const response = await request.get(seriesUrl);
      return { status: response.status(), body: await response.json() };
    };

    expect((await request.get(`${driverOrigin}/public-series?series=${randomUUID()}`)).status()).toBe(404);
    expect((await readSeries()).status).toBe(404);

    const preview = await freezeResponse(request, scoringWaveId, { token: 'official' });
    expect(preview.status).toBe(200);
    expect(preview.body.results).toEqual([
      {
        bib: 21, categoryId: scoringCategoryId, lapsDown: 0, finishOrder: 1,
        elapsedMs: 5_000, status: 'OK', place: 1,
      },
      {
        bib: 22, categoryId: scoringCategoryId, lapsDown: 0, finishOrder: 2,
        elapsedMs: 6_000, status: 'OK', place: 2,
      },
    ]);
    const frozen = await freezeResponse(request, scoringWaveId, {
      token: 'official',
      reviewedInput: preview.body.revision,
    });
    expect(frozen.status).toBe(201);
    // A frozen snapshot on a draft event is not a public result.
    expect((await readSeries()).status).toBe(404);

    psql(`update public.events set published = true where id = '${scoringEventId}';`);
    const unreleased = await readSeries();
    expect(unreleased.status).toBe(200);
    expect(unreleased.body).toEqual({
      id: seriesId,
      name: 'Public series',
      club: 'Fixture Club',
      events: [{
        id: scoringEventId,
        name: 'Scoring race',
        event_date: '2030-06-02',
        venue: 'Fixture Park',
        discipline: 'criterium',
        points_multiplier: 2,
        has_results: false,
      }],
      categories: [],
    });

    psql(`update public.races set published_snapshot_seq = 1 where id = '${scoringWaveId}';`);
    const released = await readSeries();
    expect(released.status).toBe(200);
    expect(released.body).toEqual({
      id: seriesId,
      name: 'Public series',
      club: 'Fixture Club',
      events: [{
        id: scoringEventId,
        name: 'Scoring race',
        event_date: '2030-06-02',
        venue: 'Fixture Park',
        discipline: 'criterium',
        points_multiplier: 2,
        has_results: true,
      }],
      categories: [{
        name: 'Series A',
        standings: [
          { place: 1, points: 40, name: 'Series winner', team: 'Red team' },
          { place: 2, points: 34, name: 'Series second', team: 'Blue team' },
        ],
      }],
    });
    const releasedText = JSON.stringify(released.body);
    expect(releasedText).not.toContain(winnerId);
    expect(releasedText).not.toContain(secondId);
    expect(releasedText).not.toContain(winnerLicence);
    expect(releasedText).not.toContain(secondLicence);

    psql(`update public.events set published = true where id = '${earlyEventId}';`);
    const bothEvents = await readSeries();
    expect(bothEvents.body.events).toEqual([
      {
        id: earlyEventId,
        name: 'Early public race',
        event_date: '2030-05-01',
        venue: 'Fixture Park',
        discipline: 'criterium',
        points_multiplier: 1,
        has_results: false,
      },
      {
        id: scoringEventId,
        name: 'Scoring race',
        event_date: '2030-06-02',
        venue: 'Fixture Park',
        discipline: 'criterium',
        points_multiplier: 2,
        has_results: true,
      },
    ]);
    expect(bothEvents.body.categories).toEqual(released.body.categories);

    psql(`update public.riders set hide_from_public_results = true where id = '${winnerId}';`);
    expect((await readSeries()).body.categories).toEqual([{
      name: 'Series A',
      standings: [{ place: 2, points: 34, name: 'Series second', team: 'Blue team' }],
    }]);

    psql(`update public.events set public_visibility = false where id = '${scoringEventId}';`);
    const privateScoringEvent = await readSeries();
    expect(privateScoringEvent.body).toEqual({
      id: seriesId,
      name: 'Public series',
      club: 'Fixture Club',
      events: [{
        id: earlyEventId,
        name: 'Early public race',
        event_date: '2030-05-01',
        venue: 'Fixture Park',
        discipline: 'criterium',
        points_multiplier: 1,
        has_results: false,
      }],
      categories: [],
    });
    psql(`update public.events set published = false where id = '${earlyEventId}';`);
    expect((await readSeries()).status).toBe(404);
  });

  test('a preview reports the missing device report and a stale review writes nothing @smoke', async ({ request }) => {
    const first = await freezeResponse(request, waveId, { token: 'official' });
    const second = await freezeResponse(request, waveId, { token: 'official' });
    expect(first.status).toBe(200);
    expect(first.cacheControl).toBe('private, no-store');
    expect(first.body.status).toBe('preview');
    expect(first.body.revision).toMatch(/^[0-9a-f]{64}$/);
    expect(second.body.revision).toBe(first.body.revision);
    expect(first.body.snapshotSeq).toBe(0);
    expect(first.body.readiness).toMatchObject({
      canFreeze: false,
      crossingsToFix: 0,
      freezeBlockers: ['rider_results'],
      liveDeviceEvidenceComplete: false,
      matchedDeviceCount: 0,
      registeredDeviceCount: 1,
      steps: { devices: 'blocked', riderResults: 'next' },
    });
    expect(first.body.results).toEqual([{
      bib: 7,
      categoryId,
      lapsDown: 0,
      finishOrder: 1,
      elapsedMs: 5_000,
      status: 'OK',
      place: 1,
    }]);
    // One gun-time version and one crossing at version 1. The sum grows when either history grows.
    expect(first.body.reviewState).toEqual({ gunTimeVersion: 1, crossingVersions: 1 });

    const staleReview = '0'.repeat(64);
    expect(staleReview).not.toBe(first.body.revision);
    const rejected = await freezeResponse(request, waveId, { token: 'official', reviewedInput: staleReview });
    expect(rejected.status).toBe(409);
    expect(rejected.cacheControl).toBe('private, no-store');
    expect(rejected.body).toEqual({ status: 'changed' });
    expect(psql(`select count(*) from public.result_snapshots where race_id = '${waveId}'`)).toBe('0');

    const missingSnapshot = await freezeResponse(request, waveId, { token: 'official', snapshot: '1' });
    expect(missingSnapshot.status).toBe(404);
    expect(missingSnapshot.body).toEqual({ status: 'missing-snapshot' });
  });

  test('replay keeps the frozen places after the live roster changes @smoke', async ({ request }) => {
    const preview = await freezeResponse(request, waveId, { token: 'official' });
    expect(preview.status).toBe(200);
    const frozen = await freezeResponse(request, waveId, {
      token: 'official',
      reviewedInput: preview.body.revision,
    });
    expect(frozen.status).toBe(201);
    expect(frozen.cacheControl).toBe('private, no-store');
    expect(frozen.body).toEqual({
      status: 'frozen',
      snapshotSeq: 1,
      deviceEvidenceComplete: false,
      results: [{
        bib: 7,
        categoryId,
        lapsDown: 0,
        finishOrder: 1,
        elapsedMs: 5_000,
        status: 'OK',
        place: 1,
      }],
    });

    const repeated = await freezeResponse(request, waveId, {
      token: 'official',
      reviewedInput: preview.body.revision,
    });
    expect(repeated.status).toBe(409);
    expect(repeated.body).toEqual({ status: 'changed' });

    psql(`update public.races set published_snapshot_seq = 1, official_snapshot_seq = 1 where id = '${waveId}'`);
    const signedPreview = await freezeResponse(request, waveId, { token: 'official' });
    const signed = await freezeResponse(request, waveId, { token: 'official', reviewedInput: signedPreview.body.revision });
    expect(signed.status).toBe(409);
    expect(signed.body).toEqual({ status: 'signed-off' });
    psql(`update public.races set official_snapshot_seq = null where id = '${waveId}'`);
    psql(`update public.races set published_snapshot_seq = null where id = '${waveId}'`);
    expect(psql(`select count(*) from public.result_snapshots where race_id = '${waveId}'`)).toBe('1');

    psql(`
      update public.entries set bib = 70 where id = '${entryId}';
      insert into public.entries (id, event_id, race_id, category_id, rider_id, bib)
      select '${randomUUID()}', race.event_id, race.id, '${categoryId}', '${addedRiderId}', 8
      from public.races as race
      where race.id = '${waveId}';
    `);
    const stored = JSON.parse(psql(`
      select jsonb_build_object(
        'liveBibs', (select jsonb_agg(entry.bib order by entry.bib) from public.entries as entry where entry.race_id = '${waveId}'),
        'frozenBibs', (
          select jsonb_agg(roster.bib order by roster.bib)
          from public.result_snapshots as snapshot
          cross join lateral jsonb_to_recordset(snapshot.scoring_roster) as roster(bib integer)
          where snapshot.race_id = '${waveId}' and snapshot.seq = 1
        )
      )::text;
    `)) as { liveBibs: number[]; frozenBibs: number[] };
    expect(stored.liveBibs).toEqual([8, 70]);
    expect(stored.frozenBibs).toEqual([7]);

    const eventId = psql(`select event_id from public.races where id = '${waveId}'`);
    const publicUrl = `${driverOrigin}/public-wave?event=${eventId}&wave=${waveId}`;
    expect((await request.get(publicUrl)).status()).toBe(404);
    psql(`update public.events set published = true where id = '${eventId}';`);
    const unreleased = await request.get(publicUrl);
    expect(unreleased.status()).toBe(200);
    const unreleasedBody = await unreleased.json();
    expect(unreleasedBody.rows).toBeNull();
    expect(unreleasedBody.wave).toMatchObject({ id: waveId, has_results: false, official: false });
    expect(JSON.stringify(unreleasedBody)).not.toContain('Fixture rider');
    expect((await request.get(`${driverOrigin}/public-wave?event=${eventId}&wave=${randomUUID()}`)).status()).toBe(404);
    psql(`update public.races set published_snapshot_seq = 1 where id = '${waveId}';`);
    const publicResult = await request.get(publicUrl);
    expect(publicResult.status()).toBe(200);
    const releasedBody = await publicResult.json();
    expect(releasedBody.rows).toEqual([{
      bib: 7, name: 'Fixture rider', team: null, place: 1, categoryId, status: 'OK',
      time: 5_000, gap: null, lapsDown: 0, laps: 1,
    }]);
    // A signed pilot stays provisional. After the pilot, the same sign-off is official until it reopens.
    expect(releasedBody.wave).toMatchObject({ id: waveId, has_results: true, official: false });
    psql(`update public.races set official_snapshot_seq = 1 where id = '${waveId}'`);
    const pilotSigned = await (await request.get(publicUrl)).json();
    expect(pilotSigned.wave).toMatchObject({ has_results: true, official: false });
    expect(pilotSigned.rows).toEqual(releasedBody.rows);
    psql(`update public.events set pilot = false where id = '${eventId}'`);
    const official = await (await request.get(publicUrl)).json();
    expect(official.wave).toMatchObject({ has_results: true, official: true });
    expect(official.rows).toEqual(releasedBody.rows);
    psql(`update public.races set official_snapshot_seq = null where id = '${waveId}'`);
    const reopened = await (await request.get(publicUrl)).json();
    expect(reopened.wave).toMatchObject({ has_results: true, official: false });
    psql(`update public.events set pilot = true where id = '${eventId}'`);
    // The same released result earns series points, times the event's multiplier.
    const seriesId = randomUUID();
    psql(`
      insert into public.series (id, organization_id, name)
        select '${seriesId}', organization_id, 'Fixture Series' from public.events where id = '${eventId}';
      insert into public.series_points (series_id, place, points) values ('${seriesId}', 1, 20);
      insert into public.series_events (series_id, event_id, organization_id, points_multiplier)
        select '${seriesId}', id, organization_id, 2 from public.events where id = '${eventId}';
    `);
    const seriesUrl = `${driverOrigin}/public-series?series=${seriesId}`;
    const publicSeries = await (await request.get(seriesUrl)).json();
    expect(publicSeries).toMatchObject({ name: 'Fixture Series', events: [{ id: eventId, points_multiplier: 2, has_results: true }] });
    expect(publicSeries.categories).toEqual([
      { name: 'A', standings: [{ place: 1, points: 40, name: 'Fixture rider', team: null }] },
    ]);
    expect(JSON.stringify(publicSeries)).not.toContain(riderId);
    psql(`update public.riders set hide_from_public_results = true where id = '${riderId}';`);
    expect((await (await request.get(publicUrl)).json()).rows).toEqual([]);
    expect((await (await request.get(seriesUrl)).json()).categories).toEqual([{ name: 'A', standings: [] }]);
    psql(`update public.events set public_visibility = false where id = '${eventId}';`);
    expect((await request.get(publicUrl)).status()).toBe(404);
    expect((await request.get(seriesUrl)).status()).toBe(404);
    psql(`
      update public.events set published = false, public_visibility = true where id = '${eventId}';
      update public.races set published_snapshot_seq = null where id = '${waveId}';
      update public.riders set hide_from_public_results = false where id = '${riderId}';
    `);

    const live = await freezeResponse(request, waveId, { token: 'official' });
    expect(live.status).toBe(200);
    expect(live.body.snapshotSeq).toBe(1);
    expect(live.body.results).toBeNull();
    expect(live.body.readiness?.crossingsToFix).toBe(1);
    expect(live.body.readiness?.freezeBlockers).toContain('crossings');

    const replay = await freezeResponse(request, waveId, { token: 'official', snapshot: '1' });
    expect(replay.status).toBe(200);
    expect(replay.cacheControl).toBe('private, no-store');
    expect(replay.body.status).toBe('replayed');
    expect(replay.body.snapshotSeq).toBe(1);
    expect(replay.body.results).toEqual([{
      bib: 7,
      categoryId,
      lapsDown: 0,
      finishOrder: 1,
      elapsedMs: 5_000,
      status: 'OK',
      place: 1,
    }]);
    expect(replay.body.deviceEvidence).toEqual([{ device_id: deviceId, status: 'missing' }]);

    const officialResultsUrl = `${driverOrigin}/api/waves/${waveId}/official-results`;
    const data = {
      snapshotSeq: 1,
      loadId: randomUUID(),
      rows: [{ bib: 7, status: 'OK', place: 1, laps_down: 0, elapsed_ms: 5_000, finish: 'solo' }],
    };
    const timerLoad = await request.post(officialResultsUrl, { headers: bearer('timer'), data });
    expect(timerLoad.status()).toBe(404);
    const officialLoad = await request.post(officialResultsUrl, { headers: bearer('official'), data });
    expect(officialLoad.status()).toBe(201);
    expect(officialLoad.headers()['cache-control']).toBe('private, no-store');
    const report = await officialLoad.json();
    expect(report).toEqual({
      status: 'compared',
      snapshotSeq: 1,
      officialLoad: 1,
      report: { verdict: 'UNVERIFIED', reason: 'device-evidence' },
    });
    const retry = await request.post(officialResultsUrl, { headers: bearer('official'), data });
    expect(retry.status()).toBe(201);
    expect(await retry.json()).toEqual(report);
    const differentLoad = await request.post(officialResultsUrl, {
      headers: bearer('official'),
      data: { ...data, rows: [{ ...data.rows[0], elapsed_ms: 5_001 }] },
    });
    expect(differentLoad.status()).toBe(409);
    expect(psql(`select count(*) from public.official_result_loads where race_id = '${waveId}'`)).toBe('1');

    const laterSnapshot = await freezeResponse(request, waveId, { token: 'official', snapshot: '2' });
    expect(laterSnapshot.status).toBe(404);
    expect(laterSnapshot.body).toEqual({ status: 'missing-snapshot' });
  });

  test('a timer, outsider, or malformed session cannot freeze the wave', async ({ request }) => {
    const timer = await freezeResponse(request, waveId, { token: 'timer' });
    expect(timer.status).toBe(403);
    expect(timer.body).toEqual({ status: 'forbidden' });

    const outsider = await freezeResponse(request, waveId, { token: 'outsider' });
    expect(outsider.status).toBe(403);
    expect(outsider.body).toEqual({ status: 'forbidden' });

    const outsiderReplay = await freezeResponse(request, waveId, { token: 'outsider', snapshot: '1' });
    expect(outsiderReplay.status).toBe(404);
    expect(outsiderReplay.body).toEqual({ status: 'missing-snapshot' });

    const unsigned = await freezeResponse(request, waveId);
    expect(unsigned.status).toBe(401);
    expect(unsigned.body).toEqual({ error: 'sign-in-required' });

    const unknown = await freezeResponse(request, waveId, { token: 'unknown' });
    expect(unknown.status).toBe(401);
    expect(unknown.body).toEqual({ error: 'sign-in-required' });

    const malformed = await freezeResponse(request, waveId, { token: 'malformed-id' });
    expect(malformed.status).toBe(401);
    expect(malformed.body).toEqual({ error: 'sign-in-required' });

    const rejected = await freezeResponse(request, waveId, { token: 'rejected' });
    expect(rejected.status).toBe(401);
    expect(rejected.cacheControl).toBe('private, no-store');
    expect(rejected.body).toEqual({ error: 'sign-in-required' });

    const badRequest = await freezeResponse(request, waveId, { token: 'bad-request' });
    expect(badRequest.status).toBe(401);
    expect(badRequest.body).toEqual({ error: 'sign-in-required' });

    const unavailable = await freezeResponse(request, waveId, { token: 'down' });
    expect(unavailable.status).toBe(503);
    expect(unavailable.body).toEqual({ error: 'freeze-unavailable' });

    const preview = await freezeResponse(request, waveId, { token: 'official' });
    expect(preview.status).toBe(200);
    const timerPost = await freezeResponse(request, waveId, {
      token: 'timer',
      reviewedInput: preview.body.revision,
    });
    expect(timerPost.status).toBe(403);
    expect(timerPost.cacheControl).toBe('private, no-store');
    expect(timerPost.body).toEqual({ status: 'forbidden' });

    const timerReplay = await freezeResponse(request, waveId, { token: 'timer', snapshot: '1' });
    expect(timerReplay.status).toBe(404);
    expect(timerReplay.body).toEqual({ status: 'missing-snapshot' });

    const lowercase = await request.get(freezeUrl(waveId), {
      headers: { authorization: 'bearer official' },
    });
    expect(lowercase.status()).toBe(200);
    expect(lowercase.headers()['cache-control']).toBe('private, no-store');
    expect(await lowercase.json()).toMatchObject({ status: 'preview', snapshotSeq: 1 });
  });

  test('an empty wave stays blocked and a road wave can load its preview', async ({ request }) => {
    for (const snapshot of ['', '0', '01', '1.5', '-1', '2147483648']) {
      const invalid = await freezeResponse(request, waveId, { token: 'official', snapshot });
      expect(invalid.status, snapshot).toBe(400);
      expect(invalid.body).toEqual({ error: 'invalid-snapshot' });
    }

    const maxSnapshot = await freezeResponse(request, waveId, { token: 'official', snapshot: '2147483647' });
    expect(maxSnapshot.status).toBe(404);
    expect(maxSnapshot.cacheControl).toBe('private, no-store');
    expect(maxSnapshot.body).toEqual({ status: 'missing-snapshot' });

    const preview = await freezeResponse(request, emptyWaveId, { token: 'official' });
    expect(preview.status).toBe(200);
    expect(preview.body.status).toBe('preview');
    expect(preview.body.results).toBeNull();
    expect(preview.body.snapshotSeq).toBe(0);
    // Approving confirms criterium laps as shown, so lap confirmation no longer blocks.
    expect(preview.body.readiness?.freezeBlockers).toEqual(['gun_time', 'rider_results']);
    expect(preview.body.lapRulings).toEqual([]);

    const blocked = await freezeResponse(request, emptyWaveId, {
      token: 'official',
      reviewedInput: preview.body.revision,
    });
    expect(blocked.status).toBe(409);
    expect(blocked.cacheControl).toBe('private, no-store');
    expect(blocked.body.status).toBe('blocked');
    expect(blocked.body.results).toBeNull();
    expect(blocked.body.readiness?.canFreeze).toBe(false);
    expect(blocked.body.readiness?.freezeBlockers).toEqual(['gun_time']);
    expect(blocked.body.lapRulings).toEqual([]);
    expect(psql(`select count(*) from public.result_snapshots where race_id = '${emptyWaveId}'`)).toBe('0');

    const road = await freezeResponse(request, roadWaveId, { token: 'official' });
    expect(road.status).toBe(200);
    expect(road.body).toMatchObject({ status: 'preview', results: null, snapshotSeq: 0, lapRulings: [] });
    const roadReplay = await freezeResponse(request, roadWaveId, { token: 'official', snapshot: '1' });
    expect(roadReplay.status).toBe(404);
    expect(roadReplay.body).toEqual({ status: 'missing-snapshot' });
  });

  test('replay keeps the frozen time after the gun and crossing change', async ({ request }) => {
    const preview = await freezeResponse(request, pinnedWaveId, { token: 'official' });
    expect(preview.status).toBe(200);
    const frozen = await freezeResponse(request, pinnedWaveId, {
      token: 'official',
      reviewedInput: preview.body.revision,
    });
    expect(frozen.status).toBe(201);
    expect(frozen.body.snapshotSeq).toBe(1);
    expect(frozen.body.results).toEqual([{
      bib: 11,
      categoryId: pinnedCategoryId,
      lapsDown: 0,
      finishOrder: 1,
      elapsedMs: 5_000,
      status: 'OK',
      place: 1,
    }]);

    const stored = JSON.parse(psql(`
      select jsonb_build_object(
        'lapCount', scoring_context -> 'lapCount',
        'deviceId', scoring_context #>> '{devices,0,device_id}',
        'crossingVersion', crossings_watermark ->> '${pinnedCrossingId}',
        'gunVersion', gun_time_version
      )::text
      from public.result_snapshots
      where race_id = '${pinnedWaveId}' and seq = 1;
    `)) as { lapCount: number; deviceId: string; crossingVersion: string; gunVersion: number };
    expect(stored).toEqual({
      lapCount: 1,
      deviceId: pinnedDeviceId,
      crossingVersion: '1',
      gunVersion: 1,
    });

    const laterFinishMs = gunMs + 30_000;
    const correctedGunMs = gunMs + 1_000;
    psql(`
      insert into public.crossings (
        crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms,
        clock_offset_ms, source, state, device_id, operator_id
      ) values (
        '${pinnedCrossingId}', 2, '${randomUUID()}', '${pinnedWaveId}', 11, ${laterFinishMs}, ${laterFinishMs},
        0, 'manual', 'accepted', '${pinnedDeviceId}', '${officialId}'
      );
      insert into public.race_starts (race_id, version, gun_ms, source, entered_by) values
        ('${pinnedWaveId}', 2, ${correctedGunMs}, 'radio', '${officialId}');
    `);

    const live = await freezeResponse(request, pinnedWaveId, { token: 'official' });
    expect(live.status).toBe(200);
    expect(live.body.results).toEqual([{
      bib: 11,
      categoryId: pinnedCategoryId,
      lapsDown: 0,
      finishOrder: 1,
      elapsedMs: laterFinishMs - correctedGunMs,
      status: 'OK',
      place: 1,
    }]);

    // The review screen counts every saved crossing version, so the preview’s number must match the rows.
    expect(live.body.reviewState).toEqual({ gunTimeVersion: 2, crossingVersions: 2 });
    expect(psql(`select count(*) from public.crossings where race_id = '${pinnedWaveId}'`)).toBe('2');

    const replay = await freezeResponse(request, pinnedWaveId, { token: 'official', snapshot: '1' });
    expect(replay.status).toBe(200);
    expect(replay.cacheControl).toBe('private, no-store');
    expect(replay.body.status).toBe('replayed');
    expect(replay.body.snapshotSeq).toBe(1);
    expect(replay.body.results).toEqual([{
      bib: 11,
      categoryId: pinnedCategoryId,
      lapsDown: 0,
      finishOrder: 1,
      elapsedMs: 5_000,
      status: 'OK',
      place: 1,
    }]);

    psql(`
      insert into public.result_snapshots (
        race_id, seq, frozen_by, engine_version, gun_time_version, crossings_watermark,
        rulings_watermark, created_after_official_load, device_evidence
      )
      select race_id, 2, frozen_by, engine_version, gun_time_version, '{}'::jsonb, '{}'::jsonb, false, '[]'::jsonb
      from public.result_snapshots
      where race_id = '${pinnedWaveId}' and seq = 1;

      insert into public.result_snapshots (
        race_id, seq, frozen_by, engine_version, gun_time_version, crossings_watermark,
        rulings_watermark, created_after_official_load, device_evidence, scoring_context
      )
      select race_id, 3, frozen_by, 'legacy-engine', gun_time_version, crossings_watermark,
        rulings_watermark, false, device_evidence,
        jsonb_build_object('lapCount', scoring_context -> 'lapCount', 'devices', scoring_context -> 'devices')
      from public.result_snapshots
      where race_id = '${pinnedWaveId}' and seq = 1;
    `);

    const emptyContext = await freezeResponse(request, pinnedWaveId, { token: 'official', snapshot: '2' });
    expect(emptyContext.status).toBe(409);
    expect(emptyContext.cacheControl).toBe('private, no-store');
    expect(emptyContext.body).toEqual({ status: 'unsupported' });

    const otherEngine = await freezeResponse(request, pinnedWaveId, { token: 'official', snapshot: '3' });
    expect(otherEngine.status).toBe(409);
    expect(otherEngine.body).toEqual({ status: 'unsupported' });

    const stillPinned = await freezeResponse(request, pinnedWaveId, { token: 'official', snapshot: '1' });
    expect(stillPinned.status).toBe(200);
    expect(stillPinned.body.status).toBe('replayed');
    expect(stillPinned.body.results).toEqual([{
      bib: 11,
      categoryId: pinnedCategoryId,
      lapsDown: 0,
      finishOrder: 1,
      elapsedMs: 5_000,
      status: 'OK',
      place: 1,
    }]);

    const pinnedRows = [{ bib: 11, status: 'OK', place: 1, laps_down: 0, elapsed_ms: 5_000, finish: 'solo' }];
    expect(psql(`
      select scoring_context ->> 'preselected'
      from public.result_snapshots where race_id = '${pinnedWaveId}' and seq = 1;
    `)).toBe('false');
    psql(`update public.races set preselected_for_shadow = true where id = '${pinnedWaveId}'`);
    const notPreselected = await officialResultsResponse(request, pinnedWaveId, {
      snapshotSeq: 1,
      loadId: randomUUID(),
      rows: pinnedRows,
    });
    expect(notPreselected.status).toBe(409);
    expect(notPreselected.cacheControl).toBe('private, no-store');
    expect(notPreselected.body).toEqual({ status: 'ineligible' });

    const unsupported = await officialResultsResponse(request, pinnedWaveId, {
      snapshotSeq: 3,
      loadId: randomUUID(),
      rows: pinnedRows,
    });
    expect(unsupported.status).toBe(409);
    expect(unsupported.cacheControl).toBe('private, no-store');
    expect(unsupported.body).toEqual({ status: 'unsupported' });

    psql(`
      insert into public.result_snapshots (
        race_id, seq, frozen_by, engine_version, gun_time_version, crossings_watermark,
        rulings_watermark, confirmation_id, device_evidence, scoring_context
      )
      select race_id, 4, frozen_by, engine_version, gun_time_version, crossings_watermark,
        rulings_watermark, null, device_evidence, jsonb_set(scoring_context, '{preselected}', 'true'::jsonb)
      from public.result_snapshots
      where race_id = '${pinnedWaveId}' and seq = 1;
    `);
    const unconfirmed = await officialResultsResponse(request, pinnedWaveId, {
      snapshotSeq: 4,
      loadId: randomUUID(),
      rows: pinnedRows,
    });
    expect(unconfirmed.status).toBe(409);
    expect(unconfirmed.cacheControl).toBe('private, no-store');
    expect(unconfirmed.body).toEqual({ status: 'ineligible' });
    expect(psql(`select count(*) from public.official_result_loads where race_id = '${pinnedWaveId}'`)).toBe('0');
  });

  test('a finisher beyond the lap count is invalid and writes nothing', async ({ request }) => {
    const rejected = await freezeResponse(request, invalidWaveId, { token: 'official' });
    expect(rejected.status).toBe(409);
    expect(rejected.cacheControl).toBe('private, no-store');
    expect(rejected.body).toEqual({ status: 'invalid-results' });
    expect(psql(`select count(*) from public.result_snapshots where race_id = '${invalidWaveId}'`)).toBe('0');
  });

  test('approving records DNF for a rider with no finish and no ruling, and confirms the laps', async ({ request }) => {
    const wave = randomUUID();
    const category = randomUUID();
    const finisher = randomUUID();
    const missing = randomUUID();
    const removed = randomUUID();
    const removedCrossing = randomUUID();
    const device = randomUUID();
    psql(`
      insert into public.races (id, event_id, name, scheduled_start_ms, lap_count)
      select '${wave}', event_id, 'Approval crit wave', ${gunMs}, 1 from public.races where id = '${rulingWaveId}';
      insert into public.categories (id, race_id, name) values ('${category}', '${wave}', 'A');
      with riders as (
        insert into public.riders (name) values ('Fixture Finisher'), ('Fixture Missing'), ('Fixture Removed')
        returning id, name
      )
      insert into public.entries (id, event_id, race_id, category_id, rider_id, bib)
      select case riders.name when 'Fixture Finisher' then '${finisher}'::uuid
          when 'Fixture Missing' then '${missing}'::uuid else '${removed}'::uuid end,
        wave.event_id, wave.id, '${category}', riders.id,
        case riders.name when 'Fixture Finisher' then 31 when 'Fixture Missing' then 32 else 33 end
      from riders cross join public.races as wave where wave.id = '${wave}';
      insert into public.race_starts (race_id, version, gun_ms, source, entered_by)
      values ('${wave}', 1, ${gunMs}, 'starter_phone', '${officialId}');
      insert into public.race_devices (race_id, device_id, role, active_from_ms) values ('${wave}', '${device}', 'primary', ${gunMs});
      insert into public.crossings (
        crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms,
        clock_offset_ms, source, state, device_id, operator_id
      ) values ('${randomUUID()}', 1, '${randomUUID()}', '${wave}', 31, ${gunMs + 5_000}, ${gunMs + 5_000},
        0, 'manual', 'accepted', '${device}', '${officialId}'),
        ('${removedCrossing}', 1, '${randomUUID()}', '${wave}', 33, ${gunMs + 6_000}, ${gunMs + 6_000},
        0, 'manual', 'accepted', '${device}', '${officialId}');
      -- Bib 33's only crossing is removed by an official, so it has no finish either.
      insert into public.crossings (
        crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms,
        clock_offset_ms, source, state, device_id, operator_id, deleted, official_removal_reason
      ) values ('${removedCrossing}', 2, '${randomUUID()}', '${wave}', 33, ${gunMs + 6_000}, ${gunMs + 6_000},
        0, 'manual', 'accepted', '${device}', '${officialId}', true, 'Fixture duplicate');
      -- Bib 31 has a free lap, which approving confirms with the laps.
      insert into public.entry_rulings (entry_id, version, client_id, kind, free_lap_reason, source, made_by, made_at_ms)
      values ('${finisher}', 1, '${randomUUID()}', 'free_lap', 'Fixture crash', 'judge', '${officialId}', ${gunMs});
      -- Laps already confirmed before approval: the new DNF makes this confirmation stale.
      insert into public.race_confirmations (race_id, observer_name, confirmed_by, ruling_watermark)
      select '${wave}', 'Fixture Observer', '${officialId}', timing_private.current_ruling_watermark('${wave}'::uuid);
    `);

    const preview = await freezeResponse(request, wave, { token: 'official' });
    expect(preview.status).toBe(200);
    expect(preview.body.readiness?.freezeBlockers).toEqual(['rider_results']);
    expect(preview.body.results).toContainEqual(expect.objectContaining({ bib: 32, status: 'DNF' }));
    expect(preview.body.results).toContainEqual(expect.objectContaining({ bib: 33, status: 'DNF' }));
    expect(preview.body.lapRulings).toEqual([
      { bib: 31, kind: 'free_lap', laps_down: null, pull_lap: null, pull_order: null, free_lap_reason: 'Fixture crash' },
    ]);
    expect(psql(`select count(*) from public.entry_rulings where entry_id in ('${missing}', '${removed}')`)).toBe('0');

    const frozen = await freezeResponse(request, wave, { token: 'official', reviewedInput: preview.body.revision });
    expect(frozen.status).toBe(201);
    expect(frozen.body.results).toEqual(preview.body.results);
    expect(psql(`
      select string_agg(entry.bib || ' ' || ruling.version || ' ' || ruling.kind || ' ' || ruling.source
        || ' ' || (ruling.made_by = '${officialId}')::text, ',' order by entry.bib)
      from public.entry_rulings as ruling join public.entries as entry on entry.id = ruling.entry_id
      where entry.race_id = '${wave}';
    `)).toBe('31 1 free_lap judge true,32 1 dnf approval true,33 1 dnf approval true');
    expect(psql(`
      select (snapshot.rulings_watermark ->> '${missing}') || ' ' || confirmation.observer_name
      from public.result_snapshots as snapshot
      join public.race_confirmations as confirmation on confirmation.id = snapshot.confirmation_id
      where snapshot.race_id = '${wave}' and snapshot.seq = 1;
    `)).toBe('1 Confirmed by approving the results');
    expect(psql(`select count(*) from public.race_confirmations where race_id = '${wave}'`)).toBe('2');

    // Bib 32's finish syncs late: the next approval clears its approval DNF and places it.
    psql(`
      insert into public.crossings (
        crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms,
        clock_offset_ms, source, state, device_id, operator_id
      ) values ('${randomUUID()}', 1, '${randomUUID()}', '${wave}', 32, ${gunMs + 7_000}, ${gunMs + 7_000},
        0, 'manual', 'accepted', '${device}', '${officialId}');
    `);
    const later = await freezeResponse(request, wave, { token: 'official' });
    expect(later.body.results).toContainEqual(expect.objectContaining({ bib: 32, status: 'OK' }));
    // Approval DNFs are not lap rulings, so the next preview still lists only the free lap.
    expect(later.body.lapRulings).toEqual([
      { bib: 31, kind: 'free_lap', laps_down: null, pull_lap: null, pull_order: null, free_lap_reason: 'Fixture crash' },
    ]);
    expect(later.body.results).toContainEqual(expect.objectContaining({ bib: 33, status: 'DNF' }));
    const again = await freezeResponse(request, wave, { token: 'official', reviewedInput: later.body.revision });
    expect(again.status).toBe(201);
    expect(again.body.results).toEqual(later.body.results);
    expect(psql(`
      select string_agg(entry.bib || ' ' || ruling.version || ' ' || ruling.kind, ',' order by entry.bib, ruling.version)
      from public.entry_rulings as ruling join public.entries as entry on entry.id = ruling.entry_id
      where entry.race_id = '${wave}';
    `)).toBe('31 1 free_lap,32 1 dnf,32 2 clear,33 1 dnf');
    // Each criterium approval records its own confirmation, and the snapshot points to it.
    expect(psql(`
      select count(*) || ' ' || bool_and(confirmation.confirmed_by = '${officialId}')::text
        || ' ' || (select snapshot.confirmation_id = (
          select id from public.race_confirmations where race_id = '${wave}' order by confirmed_at_ms desc, id desc limit 1)
          from public.result_snapshots as snapshot where snapshot.race_id = '${wave}' and snapshot.seq = 2)::text
      from public.race_confirmations as confirmation where confirmation.race_id = '${wave}';
    `)).toBe('3 true true');
  });

  test('a criterium preview lists only the current lap rulings, in bib order, and a road preview lists none', async ({ request }) => {
    const crit = randomUUID();
    const road = randomUUID();
    const critCategory = randomUUID();
    const roadCategory = randomUUID();
    const pulled = randomUUID();
    const laps = randomUUID();
    const freeLap = randomUUID();
    const replaced = randomUUID();
    const didNotFinish = randomUUID();
    const disqualified = randomUUID();
    const roadEntry = randomUUID();
    psql(`
      insert into public.races (id, event_id, name, scheduled_start_ms, lap_count)
      select '${crit}', event_id, 'Lap ruling preview', ${gunMs}, 10 from public.races where id = '${rulingWaveId}';
      insert into public.races (id, event_id, name, scheduled_start_ms, lap_count, distance_meters)
      select '${road}', event_id, 'Road lap ruling preview', ${gunMs}, null, 1000 from public.races where id = '${roadWaveId}';
      insert into public.categories (id, race_id, name) values
        ('${critCategory}', '${crit}', 'A'),
        ('${roadCategory}', '${road}', 'A');
      insert into public.riders (id, name) values
        ('${pulled}', 'Pulled'), ('${laps}', 'Laps down'), ('${freeLap}', 'Free lap'),
        ('${replaced}', 'Replaced lap'), ('${didNotFinish}', 'DNF'), ('${disqualified}', 'DQ'),
        ('${roadEntry}', 'Road laps');
      insert into public.entries (id, event_id, race_id, category_id, rider_id, bib)
      select rider.id, wave.event_id, wave.id, '${critCategory}', rider.id, rider.bib
      from (values
        ('${pulled}'::uuid, 802), ('${laps}'::uuid, 810), ('${freeLap}'::uuid, 790),
        ('${replaced}'::uuid, 801), ('${didNotFinish}'::uuid, 830), ('${disqualified}'::uuid, 820)
      ) as rider(id, bib)
      cross join public.races as wave where wave.id = '${crit}';
      insert into public.entries (id, event_id, race_id, category_id, rider_id, bib)
      select '${roadEntry}', wave.event_id, wave.id, '${roadCategory}', '${roadEntry}', 301
      from public.races as wave where wave.id = '${road}';
      insert into public.entry_rulings (
        entry_id, version, client_id, kind, laps_down, pull_lap, pull_order, free_lap_reason, source, made_by, made_at_ms
      ) values
        ('${replaced}', 1, '${randomUUID()}', 'laps_down', 2, null, null, null, 'judge', '${officialId}', ${gunMs}),
        ('${replaced}', 2, '${randomUUID()}', 'dns', null, null, null, null, 'judge', '${officialId}', ${gunMs}),
        ('${pulled}', 1, '${randomUUID()}', 'pulled', null, 4, 2, null, 'judge', '${officialId}', ${gunMs}),
        ('${laps}', 1, '${randomUUID()}', 'laps_down', 2, null, null, null, 'video', '${officialId}', ${gunMs}),
        ('${freeLap}', 1, '${randomUUID()}', 'free_lap', null, null, null, 'Fixture crash', 'timer', '${officialId}', ${gunMs}),
        ('${didNotFinish}', 1, '${randomUUID()}', 'dnf', null, null, null, null, 'judge', '${officialId}', ${gunMs}),
        ('${disqualified}', 1, '${randomUUID()}', 'dq', null, null, null, null, 'judge', '${officialId}', ${gunMs}),
        ('${roadEntry}', 1, '${randomUUID()}', 'laps_down', 1, null, null, null, 'judge', '${officialId}', ${gunMs});
    `);

    const preview = await freezeResponse(request, crit, { token: 'official' });
    expect(preview.status).toBe(200);
    expect(preview.body.results).toBeNull();
    expect(preview.body.lapRulings).toEqual([
      { bib: 790, kind: 'free_lap', laps_down: null, pull_lap: null, pull_order: null, free_lap_reason: 'Fixture crash' },
      { bib: 802, kind: 'pulled', laps_down: null, pull_lap: 4, pull_order: 2, free_lap_reason: null },
      { bib: 810, kind: 'laps_down', laps_down: 2, pull_lap: null, pull_order: null, free_lap_reason: null },
    ]);

    const roadPreview = await freezeResponse(request, road, { token: 'official' });
    expect(roadPreview.status).toBe(200);
    expect(roadPreview.body.lapRulings).toEqual([]);
  });

  test('approving keeps an official DNS and records DNF for a rider whose ruling was cleared', async ({ request }) => {
    const wave = randomUUID();
    const category = randomUUID();
    const dns = randomUUID();
    const cleared = randomUUID();
    const finisher = randomUUID();
    const device = randomUUID();
    psql(`
      insert into public.races (id, event_id, name, scheduled_start_ms, lap_count)
      select '${wave}', event_id, 'Cleared ruling wave', ${gunMs}, 1 from public.races where id = '${rulingWaveId}';
      insert into public.categories (id, race_id, name) values ('${category}', '${wave}', 'A');
      with riders as (
        insert into public.riders (name) values ('Fixture DNS'), ('Fixture Cleared'), ('Fixture Present')
        returning id, name
      )
      insert into public.entries (id, event_id, race_id, category_id, rider_id, bib)
      select case riders.name when 'Fixture DNS' then '${dns}'::uuid
          when 'Fixture Cleared' then '${cleared}'::uuid else '${finisher}'::uuid end,
        wave.event_id, wave.id, '${category}', riders.id,
        case riders.name when 'Fixture DNS' then 41 when 'Fixture Cleared' then 42 else 43 end
      from riders cross join public.races as wave where wave.id = '${wave}';
      insert into public.race_starts (race_id, version, gun_ms, source, entered_by)
      values ('${wave}', 1, ${gunMs}, 'starter_phone', '${officialId}');
      insert into public.race_devices (race_id, device_id, role, active_from_ms)
      values ('${wave}', '${device}', 'primary', ${gunMs});
      insert into public.crossings (
        crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms,
        clock_offset_ms, source, state, device_id, operator_id
      ) values ('${randomUUID()}', 1, '${randomUUID()}', '${wave}', 43, ${gunMs + 5_000}, ${gunMs + 5_000},
        0, 'manual', 'accepted', '${device}', '${officialId}');
      insert into public.entry_rulings (entry_id, version, client_id, kind, source, made_by, made_at_ms)
      values ('${dns}', 1, '${randomUUID()}', 'dns', 'judge', '${officialId}', ${gunMs}),
        ('${cleared}', 1, '${randomUUID()}', 'dq', 'judge', '${officialId}', ${gunMs}),
        ('${cleared}', 2, '${randomUUID()}', 'clear', 'judge', '${officialId}', ${gunMs + 1});
    `);
    const before = '41 1 dns judge,42 1 dq judge,42 2 clear judge';

    const preview = await freezeResponse(request, wave, { token: 'official' });
    expect(preview.status).toBe(200);
    expect(preview.body.readiness?.freezeBlockers).toEqual(['rider_results']);
    expect(preview.body.results).toHaveLength(3);
    expect(preview.body.results).toContainEqual(expect.objectContaining({ bib: 41, status: 'DNS', place: null }));
    expect(preview.body.results).toContainEqual(expect.objectContaining({ bib: 42, status: 'DNF', place: null }));
    expect(preview.body.results).toContainEqual(expect.objectContaining({ bib: 43, status: 'OK', place: 1 }));
    expect(psql(`
      select string_agg(entry.bib || ' ' || ruling.version || ' ' || ruling.kind || ' ' || ruling.source, ','
        order by entry.bib, ruling.version)
      from public.entry_rulings as ruling join public.entries as entry on entry.id = ruling.entry_id
      where entry.race_id = '${wave}';
    `)).toBe(before);

    const frozen = await freezeResponse(request, wave, { token: 'official', reviewedInput: preview.body.revision });
    expect(frozen.status).toBe(201);
    expect(frozen.body.results).toEqual(preview.body.results);
    expect(psql(`
      select string_agg(entry.bib || ' ' || ruling.version || ' ' || ruling.kind || ' ' || ruling.source, ','
        order by entry.bib, ruling.version)
      from public.entry_rulings as ruling join public.entries as entry on entry.id = ruling.entry_id
      where entry.race_id = '${wave}';
    `)).toBe(`${before},42 3 dnf approval`);
  });

  test('approving a road wave records a missing finisher as DNF and writes no lap confirmation', async ({ request }) => {
    const wave = randomUUID();
    const category = randomUUID();
    const finisher = randomUUID();
    const missing = randomUUID();
    const device = randomUUID();
    psql(`
      insert into public.races (id, event_id, name, scheduled_start_ms, lap_count, distance_meters)
      select '${wave}', event_id, 'Approval road wave', ${gunMs}, null, distance_meters
      from public.races where id = '${roadWaveId}';
      insert into public.categories (id, race_id, name) values ('${category}', '${wave}', 'A');
      with riders as (
        insert into public.riders (name) values ('Road Finisher'), ('Road Missing') returning id, name
      )
      insert into public.entries (id, event_id, race_id, category_id, rider_id, bib)
      select case riders.name when 'Road Finisher' then '${finisher}'::uuid else '${missing}'::uuid end,
        wave.event_id, wave.id, '${category}', riders.id,
        case riders.name when 'Road Finisher' then 51 else 52 end
      from riders cross join public.races as wave where wave.id = '${wave}';
      insert into public.race_starts (race_id, version, gun_ms, source, entered_by)
      values ('${wave}', 1, ${gunMs}, 'radio', '${officialId}');
      insert into public.race_devices (race_id, device_id, role, active_from_ms)
      values ('${wave}', '${device}', 'primary', ${gunMs});
      insert into public.crossings (
        crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms,
        clock_offset_ms, source, state, device_id, operator_id
      ) values ('${randomUUID()}', 1, '${randomUUID()}', '${wave}', 51, ${gunMs + 5_000}, ${gunMs + 5_000},
        0, 'manual', 'accepted', '${device}', '${officialId}');
    `);

    const preview = await freezeResponse(request, wave, { token: 'official' });
    expect(preview.status).toBe(200);
    expect(preview.body.readiness?.freezeBlockers).toEqual(['rider_results']);
    expect(preview.body.readiness?.liveDeviceEvidenceComplete).toBe(false);
    expect(preview.body.results).toContainEqual(expect.objectContaining({ bib: 51, status: 'OK', place: 1 }));
    expect(preview.body.results).toContainEqual(expect.objectContaining({ bib: 52, status: 'DNF', place: null }));
    expect(psql(`select count(*) from public.entry_rulings where entry_id in ('${finisher}', '${missing}')`)).toBe('0');

    const frozen = await freezeResponse(request, wave, { token: 'official', reviewedInput: preview.body.revision });
    expect(frozen.status).toBe(201);
    expect(frozen.body.results).toEqual(preview.body.results);
    expect(psql(`
      select string_agg(entry.bib || ' ' || ruling.version || ' ' || ruling.kind || ' ' || ruling.source, ','
        order by entry.bib)
      from public.entry_rulings as ruling join public.entries as entry on entry.id = ruling.entry_id
      where entry.race_id = '${wave}';
    `)).toBe('52 1 dnf approval');
    expect(psql(`select count(*) from public.race_confirmations where race_id = '${wave}'`)).toBe('0');
    expect(psql(`select count(*) from public.result_snapshots where race_id = '${wave}'`)).toBe('1');
  });

  test('a clean wave is approved automatically when its timer ends it, and only once', async ({ request }) => {
    const category = randomUUID();
    const device = randomUUID();
    const clean = randomUUID();
    const unreported = randomUUID();
    const unreportedDevice = randomUUID();
    const setup = (id: string, phone: string) => `
      insert into public.races (id, event_id, name, scheduled_start_ms, lap_count)
      select '${id}', event_id, 'Automatic wave', ${gunMs}, 1 from public.races where id = '${rulingWaveId}';
      insert into public.race_starts (race_id, version, gun_ms, source, entered_by)
      values ('${id}', 1, ${gunMs}, 'starter_phone', '${timerId}');
      insert into public.race_devices (race_id, device_id, role, active_from_ms) values ('${id}', '${phone}', 'primary', ${gunMs});
      insert into public.crossings (
        crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms,
        clock_offset_ms, source, state, device_id, operator_id, device_seq
      ) values ('${randomUUID()}', 1, '${randomUUID()}', '${id}', 61, ${gunMs + 5_000}, ${gunMs + 5_000},
        0, 'manual', 'accepted', '${phone}', '${timerId}', 1);
    `;
    psql(`
      ${setup(clean, device)}
      ${setup(unreported, unreportedDevice)}
      insert into public.categories (id, race_id, name) values ('${category}', '${clean}', 'A');
      with riders as (insert into public.riders (name) values ('Auto Finisher'), ('Auto Missing') returning id, name)
      insert into public.entries (event_id, race_id, category_id, rider_id, bib)
      select wave.event_id, wave.id, '${category}', riders.id, case riders.name when 'Auto Finisher' then 61 else 62 end
      from riders cross join public.races as wave where wave.id = '${clean}';
      insert into public.device_wave_events (
        client_id, race_id, device_id, kind, crossing_count, last_seq, captured_at_ms, source, entered_by
      ) values ('${randomUUID()}', '${clean}', '${device}', 'end', 1, 1, ${gunMs + 9_000}, 'device', '${timerId}');
    `);
    const finalize = (raceId: string, token: string) =>
      request.post(`${driverOrigin}/api/waves/${raceId}/finalize`, { headers: bearer(token) });

    // Someone not assigned to the event can't trigger it.
    expect((await finalize(clean, 'outsider')).status()).toBe(403);

    // A wave whose phone hasn't reported its end waits for an official.
    const waiting = await finalize(unreported, 'timer');
    expect(waiting.status()).toBe(200);
    const waitingBody = await waiting.json();
    expect(waitingBody.status).toBe('needs-attention');
    expect(waitingBody.reasons).toContain('device_reports');
    expect(psql(`select count(*) from public.result_snapshots where race_id = '${unreported}'`)).toBe('0');

    const approved = await finalize(clean, 'timer');
    expect(approved.status()).toBe(201);
    expect(approved.headers()['cache-control']).toBe('private, no-store');
    expect(await approved.json()).toEqual({ status: 'approved', snapshotSeq: 1 });
    expect(psql(`
      select snapshot.approval || ' ' || (snapshot.frozen_by = '${timerId}')::text || ' '
        || (select string_agg(entry.bib || ':' || ruling.kind || ':' || ruling.source, ',')
            from public.entry_rulings as ruling join public.entries as entry on entry.id = ruling.entry_id
            where entry.race_id = '${clean}')
        || ' ' || (confirmation.confirmed_by = '${timerId}')::text
      from public.result_snapshots as snapshot
      join public.race_confirmations as confirmation on confirmation.id = snapshot.confirmation_id
      where snapshot.race_id = '${clean}';
    `)).toBe('automatic true 62:dnf:approval true');

    // Ending it again on another phone doesn't approve it twice.
    const again = await finalize(clean, 'timer');
    expect(await again.json()).toEqual({ status: 'already-approved', snapshotSeq: 1 });
    expect(psql(`select count(*) from public.result_snapshots where race_id = '${clean}'`)).toBe('1');

    // The official path still records an official approval.
    const replay = await freezeResponse(request, clean, { token: 'official', snapshot: '1' });
    expect(replay.status).toBe(200);
    expect(replay.body.results).toContainEqual(expect.objectContaining({ bib: 62, status: 'DNF' }));

    // Signing the release does not approve the wave again.
    psql(`update public.races set published_snapshot_seq = 1, official_snapshot_seq = 1 where id = '${clean}'`);
    const signedAgain = await finalize(clean, 'timer');
    expect(signedAgain.status()).toBe(200);
    expect(signedAgain.headers()['cache-control']).toBe('private, no-store');
    expect(await signedAgain.json()).toEqual({ status: 'already-approved', snapshotSeq: 1 });
    expect(psql(`select count(*) from public.result_snapshots where race_id = '${clean}'`)).toBe('1');
    psql(`update public.races set official_snapshot_seq = null where id = '${clean}'`);
    psql(`update public.races set published_snapshot_seq = null where id = '${clean}'`);
  });

  test('ending a signed wave tells the timer the results are signed off @smoke', async ({ request }) => {
    const wave = randomUUID();
    const category = randomUUID();
    const device = randomUUID();
    const finisher = randomUUID();
    const missing = randomUUID();
    psql(`
      insert into public.races (id, event_id, name, scheduled_start_ms, lap_count)
      select '${wave}', event_id, 'Signed automatic wave', ${gunMs}, 1 from public.races where id = '${rulingWaveId}';
      insert into public.race_starts (race_id, version, gun_ms, source, entered_by)
      values ('${wave}', 1, ${gunMs}, 'starter_phone', '${timerId}');
      insert into public.race_devices (race_id, device_id, role, active_from_ms) values ('${wave}', '${device}', 'primary', ${gunMs});
      insert into public.categories (id, race_id, name) values ('${category}', '${wave}', 'A');
      insert into public.riders (id, name) values ('${finisher}', 'Signed finisher'), ('${missing}', 'Signed missing');
      insert into public.entries (id, event_id, race_id, category_id, rider_id, bib)
      select '${randomUUID()}', wave.event_id, wave.id, '${category}', '${finisher}', 71
      from public.races as wave where wave.id = '${wave}';
      insert into public.entries (id, event_id, race_id, category_id, rider_id, bib)
      select '${randomUUID()}', wave.event_id, wave.id, '${category}', '${missing}', 72
      from public.races as wave where wave.id = '${wave}';
      insert into public.crossings (
        crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms,
        clock_offset_ms, source, state, device_id, operator_id, device_seq
      ) values (
        '${randomUUID()}', 1, '${randomUUID()}', '${wave}', 71, ${gunMs + 5_000}, ${gunMs + 5_000},
        0, 'manual', 'accepted', '${device}', '${timerId}', 1
      );
      insert into public.device_wave_events (
        client_id, race_id, device_id, kind, crossing_count, last_seq, captured_at_ms, source, entered_by
      ) values (
        '${randomUUID()}', '${wave}', '${device}', 'end', 1, 1, ${gunMs + 9_000}, 'device', '${timerId}'
      );
    `);
    // A signature normally points at a saved snapshot, so the timer is told the wave is already
    // approved. Dropping the snapshot link leaves the signature in place while the approval write
    // still runs, which is when the database refuses it.
    const publicationKey = psql(`
      select conname from pg_constraint
      where conrelid = 'public.races'::regclass and contype = 'f'
        and pg_get_constraintdef(oid) like '%published_snapshot_seq%';
    `);
    expect(publicationKey).toMatch(/^[a-z0-9_]+$/);
    psql(`alter table public.races drop constraint ${publicationKey}`);
    try {
      psql(`update public.races set published_snapshot_seq = 1, official_snapshot_seq = 1 where id = '${wave}'`);
      const signed = await request.post(`${driverOrigin}/api/waves/${wave}/finalize`, { headers: bearer('timer') });
      expect(signed.status()).toBe(409);
      expect(signed.headers()['cache-control']).toBe('private, no-store');
      expect(await signed.json()).toEqual({ status: 'signed-off' });
      expect(psql(`select count(*) from public.result_snapshots where race_id = '${wave}'`)).toBe('0');
      expect(psql(`
        select count(*) from public.entry_rulings as ruling
        join public.entries as entry on entry.id = ruling.entry_id
        where entry.race_id = '${wave}';
      `)).toBe('0');
    } finally {
      psql(`update public.races set official_snapshot_seq = null where id = '${wave}'`);
      psql(`update public.races set published_snapshot_seq = null where id = '${wave}'`);
      psql(`alter table public.races add constraint ${publicationKey}
        foreign key (id, published_snapshot_seq) references public.result_snapshots (race_id, seq)`);
    }
  });

  test('a deadlock while saving an approval, a freeze, or an official load tells the client the wave changed', async ({ request }) => {
    const crit = randomUUID();
    const road = randomUUID();
    const critCategory = randomUUID();
    const roadCategory = randomUUID();
    const critPhone = randomUUID();
    const roadPhone = randomUUID();
    const critFinisher = randomUUID();
    const critMissing = randomUUID();
    const roadFinisher = randomUUID();
    const roadMissing = randomUUID();
    const waveSetup = (
      id: string, eventWaveId: string, phone: string, category: string,
      finisher: string, missingRider: string, lapCount: string, distance: string, gunSource: string, actor: string,
    ) => `
      insert into public.races (id, event_id, name, scheduled_start_ms, lap_count, distance_meters)
      select '${id}', event_id, 'Deadlock wave', ${gunMs}, ${lapCount}, ${distance}
      from public.races where id = '${eventWaveId}';
      insert into public.race_starts (race_id, version, gun_ms, source, entered_by)
      values ('${id}', 1, ${gunMs}, '${gunSource}', '${actor}');
      insert into public.race_devices (race_id, device_id, role, active_from_ms)
      values ('${id}', '${phone}', 'primary', ${gunMs});
      insert into public.categories (id, race_id, name) values ('${category}', '${id}', 'A');
      insert into public.riders (id, name) values ('${finisher}', 'Deadlock finisher ${id}'), ('${missingRider}', 'Deadlock missing ${id}');
      insert into public.entries (id, event_id, race_id, category_id, rider_id, bib)
      select '${randomUUID()}', wave.event_id, wave.id, '${category}', '${finisher}', 81
      from public.races as wave where wave.id = '${id}';
      insert into public.entries (id, event_id, race_id, category_id, rider_id, bib)
      select '${randomUUID()}', wave.event_id, wave.id, '${category}', '${missingRider}', 82
      from public.races as wave where wave.id = '${id}';
      insert into public.crossings (
        crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms,
        clock_offset_ms, source, state, device_id, operator_id, device_seq
      ) values (
        '${randomUUID()}', 1, '${randomUUID()}', '${id}', 81, ${gunMs + 5_000}, ${gunMs + 5_000},
        0, 'manual', 'accepted', '${phone}', '${actor}', 1
      );
      insert into public.device_wave_events (
        client_id, race_id, device_id, kind, crossing_count, last_seq, captured_at_ms, source, entered_by
      ) values (
        '${randomUUID()}', '${id}', '${phone}', 'end', 1, 1, ${gunMs + 9_000}, 'device', '${actor}'
      );
    `;
    psql(`
      ${waveSetup(crit, rulingWaveId, critPhone, critCategory, critFinisher, critMissing, '1', 'null', 'starter_phone', timerId)}
      ${waveSetup(road, roadWaveId, roadPhone, roadCategory, roadFinisher, roadMissing, 'null', '1000', 'radio', officialId)}
      update public.races set preselected_for_shadow = true where id = '${road}';
    `);
    const approved = await request.post(`${driverOrigin}/api/waves/${road}/finalize`, { headers: bearer('official') });
    expect(approved.status()).toBe(201);
    expect(await approved.json()).toEqual({ status: 'approved', snapshotSeq: 1 });

    psql(`
      create function public.raise_approval_deadlock() returns trigger
      language plpgsql as $fn$
      begin
        raise exception 'deadlock detected' using errcode = '40P01';
      end
      $fn$;
      create trigger raise_approval_deadlock before update on public.races
      for each row when (new.id = '${crit}'::uuid or new.id = '${road}'::uuid)
      execute function public.raise_approval_deadlock();
    `);
    try {
      const ended = await request.post(`${driverOrigin}/api/waves/${crit}/finalize`, { headers: bearer('timer') });
      expect(ended.status()).toBe(409);
      expect(ended.headers()['cache-control']).toBe('private, no-store');
      expect(await ended.json()).toEqual({ status: 'changed' });
      expect(psql(`select count(*) from public.result_snapshots where race_id = '${crit}'`)).toBe('0');

      const preview = await freezeResponse(request, crit, { token: 'official' });
      expect(preview.status).toBe(200);
      const frozen = await freezeResponse(request, crit, { token: 'official', reviewedInput: preview.body.revision });
      expect(frozen.status).toBe(409);
      expect(frozen.cacheControl).toBe('private, no-store');
      expect(frozen.body).toEqual({ status: 'changed' });
      expect(psql(`select count(*) from public.result_snapshots where race_id = '${crit}'`)).toBe('0');

      const compared = await officialResultsResponse(request, road, {
        snapshotSeq: 1,
        loadId: randomUUID(),
        rows: [{ bib: 81, status: 'OK', place: 1, laps_down: 0, elapsed_ms: 5_000, finish: 'solo' }],
      });
      expect(compared.status).toBe(409);
      expect(compared.cacheControl).toBe('private, no-store');
      expect(compared.body).toEqual({ error: 'wave-changed' });
      expect(psql(`select count(*) from public.official_result_loads where race_id = '${road}'`)).toBe('0');
    } finally {
      psql(`
        drop trigger if exists raise_approval_deadlock on public.races;
        drop function if exists public.raise_approval_deadlock();
      `);
    }
  });

  test('a wave with a problem is left for an official', async ({ request }) => {
    const noGun = randomUUID();
    const close = randomUUID();
    const mismatch = randomUUID();
    const early = randomUUID();
    const unsupported = randomUUID();
    const startedByStarter = randomUUID();
    const late = randomUUID();
    const earlyUnreported = randomUUID();
    const failedRequest = randomUUID();
    const endedAgain = randomUUID();
    const problemWave = (
      id: string,
      spec: {
        gun: boolean;
        activeFrom: number;
        finisherBib: number;
        missingBib: number;
        marks: { elapsed: number; seq: number }[];
        reported: number | null;
      },
    ) => {
      const phone = randomUUID();
      const marks = spec.marks.map((mark) => {
        const at = gunMs + mark.elapsed;
        return `('${randomUUID()}', 1, '${randomUUID()}', '${id}', ${spec.finisherBib}, ${at}, ${at}, 0, 'manual', 'accepted', '${phone}', '${timerId}', ${mark.seq})`;
      }).join(',');
      const lastSeq = Math.max(...spec.marks.map((mark) => mark.seq));
      return `
        insert into public.races (id, event_id, name, scheduled_start_ms, lap_count)
        select '${id}', event_id, 'Problem wave', ${gunMs}, 1 from public.races where id = '${rulingWaveId}';
        ${spec.gun ? `insert into public.race_starts (race_id, version, gun_ms, source, entered_by)
          values ('${id}', 1, ${gunMs}, 'starter_phone', '${timerId}');` : ''}
        insert into public.race_devices (race_id, device_id, role, active_from_ms)
        values ('${id}', '${phone}', 'primary', ${spec.activeFrom});
        insert into public.crossings (
          crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms,
          clock_offset_ms, source, state, device_id, operator_id, device_seq
        ) values ${marks};
        insert into public.categories (id, race_id, name) values ('${randomUUID()}', '${id}', 'A');
        with riders as (
          insert into public.riders (name) values ('Problem finisher ${id}'), ('Problem missing ${id}') returning id, name
        )
        insert into public.entries (event_id, race_id, category_id, rider_id, bib)
        select wave.event_id, wave.id, category.id, riders.id,
          case when riders.name like 'Problem finisher%' then ${spec.finisherBib} else ${spec.missingBib} end
        from riders
        cross join public.races as wave
        join public.categories as category on category.race_id = wave.id
        where wave.id = '${id}';
        ${spec.reported === null ? '' : `insert into public.device_wave_events (
          client_id, race_id, device_id, kind, crossing_count, last_seq, captured_at_ms, source, entered_by
        ) values ('${randomUUID()}', '${id}', '${phone}', 'end', ${spec.reported}, ${lastSeq}, ${gunMs + 9_000}, 'device', '${timerId}');`}
      `;
    };
    psql(`
      ${problemWave(noGun, { gun: false, activeFrom: gunMs, finisherBib: 501, missingBib: 502, marks: [{ elapsed: 5_000, seq: 1 }], reported: 1 })}
      ${problemWave(close, {
        gun: true,
        activeFrom: gunMs,
        finisherBib: 503,
        missingBib: 504,
        marks: [{ elapsed: 5_000, seq: 1 }, { elapsed: 6_000, seq: 2 }],
        reported: 2,
      })}
      ${problemWave(mismatch, { gun: true, activeFrom: gunMs, finisherBib: 505, missingBib: 506, marks: [{ elapsed: 5_000, seq: 1 }], reported: 0 })}
      ${problemWave(early, { gun: true, activeFrom: gunMs - 60_000, finisherBib: 507, missingBib: 508, marks: [{ elapsed: -1_000, seq: 1 }], reported: 1 })}
      ${problemWave(startedByStarter, { gun: true, activeFrom: gunMs, finisherBib: 509, missingBib: 510, marks: [{ elapsed: 5_000, seq: 1 }], reported: 1 })}
      ${problemWave(late, { gun: true, activeFrom: gunMs, finisherBib: 511, missingBib: 512, marks: [{ elapsed: 5_000, seq: 1 }], reported: null })}
      ${problemWave(earlyUnreported, { gun: true, activeFrom: gunMs - 60_000, finisherBib: 513, missingBib: 514, marks: [{ elapsed: -1_000, seq: 1 }], reported: null })}
      ${problemWave(failedRequest, { gun: true, activeFrom: gunMs, finisherBib: 515, missingBib: 516, marks: [{ elapsed: 5_000, seq: 1 }, { elapsed: 6_000, seq: 2 }], reported: 2 })}
      ${problemWave(endedAgain, { gun: true, activeFrom: gunMs, finisherBib: 517, missingBib: 518, marks: [{ elapsed: 5_000, seq: 1 }], reported: 0 })}
      insert into public.races (id, event_id, name, scheduled_start_ms, lap_count, distance_meters)
      select '${unsupported}', event_id, 'No lap count', ${gunMs}, null, 1000 from public.races where id = '${rulingWaveId}';
      insert into public.event_staff_assignments (event_id, user_id, role)
      select event_id, '${outsiderId}', 'starter' from public.races where id = '${rulingWaveId}';
    `);
    const finalize = async (raceId: string, token: string) => {
      const response = await request.post(`${driverOrigin}/api/waves/${raceId}/finalize`, { headers: bearer(token) });
      return {
        status: response.status(),
        cacheControl: response.headers()['cache-control'],
        body: await response.json(),
      };
    };
    const kept = { status: 200, cacheControl: 'private, no-store' };

    expect(await finalize(noGun, 'timer')).toEqual({ ...kept, body: { status: 'needs-attention', reasons: ['gun_time'] } });
    expect(await finalize(close, 'timer')).toEqual({ ...kept, body: { status: 'needs-attention', reasons: ['crossings'] } });
    expect(await finalize(mismatch, 'timer')).toEqual({
      ...kept,
      body: { status: 'needs-attention', reasons: ['device_reports'] },
    });
    expect(await finalize(early, 'timer')).toEqual({
      ...kept,
      body: { status: 'needs-attention', reasons: ['invalid_results'] },
    });

    // A request before any phone ends the wave reports the problem but doesn't hold the wave.
    const notMatched = {
      ...kept,
      body: { status: 'needs-attention', reasons: ['invalid_results', 'device_reports'] },
    };
    expect(await finalize(earlyUnreported, 'timer')).toEqual(notMatched);
    expect(psql(`select needs_official from public.races where id = '${earlyUnreported}'`)).toBe('f');

    // Once one phone ends it, the problem holds the wave even while another phone is still timing.
    psql(`
      insert into public.device_wave_events (client_id, race_id, device_id, kind, crossing_count, last_seq, captured_at_ms, source, entered_by)
      select gen_random_uuid(), race_id, device_id, 'end', 1, 1, ${gunMs + 9_000}, 'device', '${timerId}'
      from public.race_devices where race_id = '${earlyUnreported}';
      update public.race_devices set active_to_ms = ${gunMs + 10_000} where race_id = '${earlyUnreported}';
      insert into public.race_devices (race_id, device_id, role, active_from_ms)
      values ('${earlyUnreported}', '${randomUUID()}', 'replacement', ${gunMs + 10_000});
    `);
    expect(await finalize(earlyUnreported, 'timer')).toEqual(notMatched);
    expect(psql(`select needs_official from public.races where id = '${earlyUnreported}'`)).toBe('t');

    // Once a wave needs an official, fixing it doesn't let a later phone approve it under them.
    // That holds even for a wave whose phone's first request never reached the server.
    psql(`
      insert into public.crossings (
        crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms,
        clock_offset_ms, source, state, device_id, operator_id, deleted, official_removal_reason
      )
      select crossing_id, 2, gen_random_uuid(), race_id, bib, captured_at_ms, crossed_at_ms,
        clock_offset_ms, source, state, device_id, operator_id, true, 'Fixture duplicate'
      from public.crossings where race_id in ('${close}', '${failedRequest}') and device_seq = 2;
    `);
    expect(await finalize(close, 'timer')).toEqual({ ...kept, body: { status: 'needs-attention', reasons: [] } });
    expect(await finalize(failedRequest, 'timer')).toEqual({ ...kept, body: { status: 'needs-attention', reasons: [] } });
    expect(psql(`select count(*) from public.result_snapshots where race_id in ('${close}', '${failedRequest}')`)).toBe('0');

    // A phone still timing is only waited for, so its report lets the wave be approved.
    expect(await finalize(late, 'timer')).toEqual({ ...kept, body: { status: 'waiting-for-reports' } });
    psql(`
      insert into public.device_wave_events (client_id, race_id, device_id, kind, crossing_count, last_seq, captured_at_ms, source, entered_by)
      select gen_random_uuid(), race_id, device_id, 'end', 1, 1, ${gunMs + 9_000}, 'device', '${timerId}'
      from public.race_devices where race_id = '${late}';
    `);
    expect((await finalize(late, 'timer')).body).toEqual({ status: 'approved', snapshotSeq: 1 });

    // Before the server has checked a wave, a timer can reopen it and end it again with a report that matches.
    psql(`
      insert into public.device_wave_events (client_id, race_id, device_id, kind, crossing_count, last_seq, captured_at_ms, source, entered_by)
      select gen_random_uuid(), race_id, device_id, 'end', 1, 1, ${gunMs + 10_000}, 'device', '${timerId}'
      from public.race_devices where race_id = '${endedAgain}';
    `);
    expect((await finalize(endedAgain, 'timer')).body).toEqual({ status: 'approved', snapshotSeq: 1 });

    expect(await finalize(unsupported, 'timer')).toEqual({ ...kept, body: { status: 'unsupported' } });
    expect(await finalize(randomUUID(), 'timer')).toEqual({
      status: 403,
      cacheControl: 'private, no-store',
      body: { status: 'forbidden' },
    });
    expect(await finalize(startedByStarter, 'outsider')).toEqual({
      status: 403,
      cacheControl: 'private, no-store',
      body: { status: 'forbidden' },
    });
    expect(psql(`
      select count(*) from public.result_snapshots
      where race_id in ('${noGun}', '${close}', '${mismatch}', '${early}', '${unsupported}', '${startedByStarter}');
    `)).toBe('0');

    // The same clean wave still approves for its timer.
    expect(await finalize(startedByStarter, 'timer')).toEqual({
      status: 201,
      cacheControl: 'private, no-store',
      body: { status: 'approved', snapshotSeq: 1 },
    });
    expect(psql(`select count(*) from public.result_snapshots where race_id = '${startedByStarter}'`)).toBe('1');
  });

  test('a roster change holds an ended wave, and a reopened phone does not @smoke', async ({ request }) => {
    const added = randomUUID();
    const changed = randomUUID();
    const stillOpen = randomUUID();
    const moved = randomUUID();
    const destination = randomUUID();
    const split = randomUUID();
    const reopened = randomUUID();
    const addedPhone = randomUUID();
    const changedPhone = randomUUID();
    const openPhone = randomUUID();
    const movedPhone = randomUUID();
    const firstPhone = randomUUID();
    const resumedPhone = randomUUID();
    const reopenedPhone = randomUUID();
    const movedEntry = randomUUID();
    const destinationCategory = randomUUID();
    const lateRider = randomUUID();
    const wave = (
      id: string,
      phone: string,
      finisherBib: number,
      missingBib: number,
      extra?: { entryId: string; bib: number },
    ) => {
      const extraRider = randomUUID();
      return `
      insert into public.races (id, event_id, name, scheduled_start_ms, lap_count)
      select '${id}', event_id, 'Roster wave', ${gunMs}, 1 from public.races where id = '${rulingWaveId}';
      insert into public.race_starts (race_id, version, gun_ms, source, entered_by)
      values ('${id}', 1, ${gunMs}, 'starter_phone', '${timerId}');
      insert into public.race_devices (race_id, device_id, role, active_from_ms)
      values ('${id}', '${phone}', 'primary', ${gunMs});
      insert into public.categories (id, race_id, name) values ('${randomUUID()}', '${id}', 'A');
      with riders as (
        insert into public.riders (name) values ('Roster finisher ${id}'), ('Roster missing ${id}') returning id, name
      )
      insert into public.entries (event_id, race_id, category_id, rider_id, bib)
      select wave.event_id, wave.id, category.id, riders.id,
        case when riders.name like 'Roster finisher%' then ${finisherBib} else ${missingBib} end
      from riders
      cross join public.races as wave
      join public.categories as category on category.race_id = wave.id
      where wave.id = '${id}';
      ${extra ? `insert into public.riders (id, name) values ('${extraRider}', 'Roster extra ${id}');
      insert into public.entries (id, event_id, race_id, category_id, rider_id, bib)
      select '${extra.entryId}', wave.event_id, wave.id, category.id, '${extraRider}', ${extra.bib}
      from public.races as wave
      join public.categories as category on category.race_id = wave.id
      where wave.id = '${id}';` : ''}
      insert into public.crossings (
        crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms,
        clock_offset_ms, source, state, device_id, operator_id, device_seq
      ) values ('${randomUUID()}', 1, '${randomUUID()}', '${id}', ${finisherBib}, ${gunMs + 5_000}, ${gunMs + 5_000},
        0, 'manual', 'accepted', '${phone}', '${timerId}', 1);
    `;
    };
    const endReport = (id: string, phone: string, at: string) => `
      insert into public.device_wave_events (
        client_id, race_id, device_id, kind, crossing_count, last_seq, captured_at_ms, received_at, source, entered_by
      ) values ('${randomUUID()}', '${id}', '${phone}', 'end', 1, 1, ${gunMs + 9_000}, '${at}', 'device', '${timerId}');
    `;
    psql(`
      ${wave(added, addedPhone, 701, 702)}
      ${wave(changed, changedPhone, 704, 705)}
      ${wave(stillOpen, openPhone, 707, 708)}
      ${wave(moved, movedPhone, 710, 711, { entryId: movedEntry, bib: 712 })}
      ${wave(split, firstPhone, 713, 714)}
      ${wave(reopened, reopenedPhone, 715, 716)}
      ${endReport(added, addedPhone, '2030-04-07 16:00:00+00')}
      ${endReport(changed, changedPhone, '2030-04-07 16:00:00+00')}
      ${endReport(moved, movedPhone, '2030-04-07 16:00:00+00')}
      ${endReport(split, firstPhone, '2030-04-07 16:00:00+00')}
      ${endReport(reopened, reopenedPhone, '2030-04-07 16:00:00+00')}
      insert into public.races (id, event_id, name, scheduled_start_ms, lap_count)
      select '${destination}', event_id, 'Open destination', ${gunMs}, 1 from public.races where id = '${rulingWaveId}';
      insert into public.categories (id, race_id, name) values ('${destinationCategory}', '${destination}', 'A');
      update public.race_devices set active_to_ms = ${gunMs + 10_000} where race_id = '${split}' and device_id = '${firstPhone}';
      insert into public.race_devices (race_id, device_id, role, active_from_ms)
      values ('${split}', '${resumedPhone}', 'replacement', ${gunMs + 10_000});
      insert into public.device_wave_events (
        client_id, race_id, device_id, kind, captured_at_ms, received_at, source, entered_by
      ) values (
        '${randomUUID()}', '${split}', '${resumedPhone}', 'resume', ${gunMs + 11_000},
        '2030-04-07 16:00:02+00', 'device', '${timerId}'
      );
      insert into public.device_wave_events (
        client_id, race_id, device_id, kind, captured_at_ms, received_at, source, entered_by
      ) values (
        '${randomUUID()}', '${reopened}', '${reopenedPhone}', 'resume', ${gunMs + 11_000},
        '2030-04-07 16:00:01+00', 'device', '${timerId}'
      );
    `);
    const held = (id: string) => psql(`select needs_official from public.races where id = '${id}'`);
    const finalize = async (raceId: string) => {
      const response = await request.post(`${driverOrigin}/api/waves/${raceId}/finalize`, { headers: bearer('timer') });
      return { status: response.status(), cacheControl: response.headers()['cache-control'], body: await response.json() };
    };
    const kept = { status: 200, cacheControl: 'private, no-store' };

    // A phone's own end does not hold the wave. The mark waits for a roster change or the server.
    expect([added, changed, moved, split, reopened].map(held).join(' ')).toBe('f f f f f');

    // A rider added after a phone ended it, or a bib change, leaves the wave for an official.
    psql(`
      insert into public.riders (id, name) values ('${lateRider}', 'Late roster rider');
      insert into public.entries (event_id, race_id, category_id, rider_id, bib)
      select wave.event_id, wave.id, category.id, '${lateRider}', 703
      from public.races as wave
      join public.categories as category on category.race_id = wave.id
      where wave.id = '${added}';
      update public.entries set bib = 706 where race_id = '${changed}' and bib = 705;
    `);
    expect(held(added)).toBe('t');
    expect(held(changed)).toBe('t');
    expect(await finalize(added)).toEqual({ ...kept, body: { status: 'needs-attention', reasons: [] } });
    expect(psql(`select count(*) from public.result_snapshots where race_id = '${added}'`)).toBe('0');

    // The same bib change before any phone has ended does not hold it, so the matching end can approve.
    psql(`update public.entries set bib = 709 where race_id = '${stillOpen}' and bib = 708`);
    expect(held(stillOpen)).toBe('f');
    psql(endReport(stillOpen, openPhone, '2030-04-07 16:00:03+00'));
    expect((await finalize(stillOpen)).body).toEqual({ status: 'approved', snapshotSeq: 1 });

    // Moving a rider holds the ended wave they left, and not the wave no phone has ended.
    psql(`
      update public.entries set race_id = '${destination}', category_id = '${destinationCategory}'
      where id = '${movedEntry}';
    `);
    expect(`${held(moved)} ${held(destination)}`).toBe('t f');
    expect(await finalize(moved)).toEqual({ ...kept, body: { status: 'needs-attention', reasons: [] } });
    expect(psql(`select count(*) from public.result_snapshots where race_id = '${moved}'`)).toBe('0');

    // One phone's latest report still ends the wave when another phone has reopened.
    psql(`update public.entries set bib = 719 where race_id = '${split}' and bib = 714`);
    expect(held(split)).toBe('t');

    // While every phone's latest report has reopened the wave, a roster change does not hold it.
    psql(`update public.entries set bib = 717 where race_id = '${reopened}' and bib = 716`);
    expect(held(reopened)).toBe('f');
    expect(await finalize(reopened)).toEqual({ ...kept, body: { status: 'waiting-for-reports' } });
    psql(endReport(reopened, reopenedPhone, '2030-04-07 16:00:04+00'));
    expect((await finalize(reopened)).body).toEqual({ status: 'approved', snapshotSeq: 1 });
  });

  test('an official change after a phone ends the wave holds it', async ({ request }) => {
    const corrected = randomUUID();
    const ruled = randomUUID();
    const counted = randomUUID();
    const replaced = randomUUID();
    const correctedPhone = randomUUID();
    const ruledPhone = randomUUID();
    const countedPhone = randomUUID();
    const replacedPhone = randomUUID();
    const replacementPhone = randomUUID();
    const pastGun = 1_700_000_000_000;
    const wave = (id: string, phone: string, finisherBib: number, missingBib: number, gun: number, source: string) => `
      insert into public.races (id, event_id, name, scheduled_start_ms, lap_count)
      select '${id}', event_id, 'Official change wave', ${gun}, 1 from public.races where id = '${rulingWaveId}';
      insert into public.race_starts (race_id, version, gun_ms, source, entered_by)
      values ('${id}', 1, ${gun}, '${source}', '${timerId}');
      insert into public.race_devices (race_id, device_id, role, active_from_ms)
      values ('${id}', '${phone}', 'primary', ${gun});
      insert into public.categories (id, race_id, name) values ('${randomUUID()}', '${id}', 'A');
      with riders as (
        insert into public.riders (name) values ('Change finisher ${id}'), ('Change missing ${id}') returning id, name
      )
      insert into public.entries (event_id, race_id, category_id, rider_id, bib)
      select wave.event_id, wave.id, category.id, riders.id,
        case when riders.name like 'Change finisher%' then ${finisherBib} else ${missingBib} end
      from riders
      cross join public.races as wave
      join public.categories as category on category.race_id = wave.id
      where wave.id = '${id}';
      insert into public.crossings (
        crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms,
        clock_offset_ms, source, state, device_id, operator_id, device_seq
      ) values ('${randomUUID()}', 1, '${randomUUID()}', '${id}', ${finisherBib}, ${gun + 5_000}, ${gun + 5_000},
        0, 'manual', 'accepted', '${phone}', '${timerId}', 1);
    `;
    const endReport = (id: string, phone: string, at: string) => `
      insert into public.device_wave_events (
        client_id, race_id, device_id, kind, crossing_count, last_seq, captured_at_ms, received_at, source, entered_by
      ) values ('${randomUUID()}', '${id}', '${phone}', 'end', 1, 1, ${gunMs + 9_000}, '${at}', 'device', '${timerId}');
    `;
    psql(`
      ${wave(corrected, correctedPhone, 721, 722, gunMs, 'radio')}
      ${wave(ruled, ruledPhone, 723, 724, gunMs, 'starter_phone')}
      ${wave(counted, countedPhone, 725, 726, gunMs, 'starter_phone')}
      ${wave(replaced, replacedPhone, 727, 728, pastGun, 'starter_phone')}
      ${endReport(ruled, ruledPhone, '2030-04-07 16:10:00+00')}
      ${endReport(counted, countedPhone, '2030-04-07 16:10:00+00')}
      ${endReport(replaced, replacedPhone, '2030-04-07 16:10:00+00')}
    `);
    const held = (id: string) => psql(`select needs_official from public.races where id = '${id}'`);
    const finalize = async (raceId: string) => {
      const response = await request.post(`${driverOrigin}/api/waves/${raceId}/finalize`, { headers: bearer('timer') });
      return { status: response.status(), cacheControl: response.headers()['cache-control'], body: await response.json() };
    };
    const kept = { status: 200, cacheControl: 'private, no-store' };

    // A radio gun saved before the wave ends does not hold it, and the phone's end does not either.
    expect(held(corrected)).toBe('f');
    psql(endReport(corrected, correctedPhone, '2030-04-07 16:10:01+00'));
    expect(held(corrected)).toBe('f');
    psql(`
      insert into public.race_starts (race_id, version, gun_ms, source, entered_by)
      values ('${corrected}', 2, ${gunMs}, 'radio', '${officialId}');
    `);
    expect(held(corrected)).toBe('t');
    expect(await finalize(corrected)).toEqual({ ...kept, body: { status: 'needs-attention', reasons: [] } });

    psql(`
      insert into public.entry_rulings (entry_id, version, client_id, kind, source, made_by, made_at_ms)
      select id, 1, '${randomUUID()}', 'dns', 'judge', '${officialId}', ${gunMs}
      from public.entries where race_id = '${ruled}' and bib = 724;
    `);
    expect(held(ruled)).toBe('t');
    expect(await finalize(ruled)).toEqual({ ...kept, body: { status: 'needs-attention', reasons: [] } });

    psql(`
      insert into public.device_wave_events (
        client_id, race_id, device_id, kind, crossing_count, captured_at_ms, received_at, source, entered_by
      ) values (
        '${randomUUID()}', '${counted}', '${countedPhone}', 'end', 1, ${gunMs + 9_000},
        '2030-04-07 16:10:02+00', 'paper', '${officialId}'
      );
    `);
    expect(held(counted)).toBe('t');
    expect(await finalize(counted)).toEqual({ ...kept, body: { status: 'needs-attention', reasons: [] } });

    // Replacing the phone is the official's change, so the new phone cannot approve the wave underneath them.
    expect(held(replaced)).toBe('f');
    psql(`
      begin;
      insert into public.race_device_timers (race_id, device_id, event_id, timer_id)
      select id, '${replacedPhone}', event_id, '${timerId}' from public.races where id = '${replaced}';
      select set_config('request.jwt.claims', json_build_object('sub', '${officialId}'::text)::text, true);
      set local role authenticated;
      select public.approve_timing_device_handoff('${replaced}', '${replacedPhone}', '${replacementPhone}');
      commit;
    `);
    expect(held(replaced)).toBe('t');
    expect(await finalize(replaced)).toEqual({
      ...kept,
      body: { status: 'needs-attention', reasons: ['device_reports'] },
    });
    expect(psql(`
      select count(*) from public.result_snapshots
      where race_id in ('${corrected}', '${ruled}', '${counted}', '${replaced}');
    `)).toBe('0');
  });

  test('an official approves a clean road wave once, without a lap confirmation', async ({ request }) => {
    const road = randomUUID();
    const phone = randomUUID();
    const category = randomUUID();
    psql(`
      insert into public.races (id, event_id, name, scheduled_start_ms, lap_count, distance_meters)
      select '${road}', event_id, 'Automatic road', ${gunMs}, null, 1000 from public.races where id = '${roadWaveId}';
      insert into public.race_starts (race_id, version, gun_ms, source, entered_by)
      values ('${road}', 1, ${gunMs}, 'radio', '${officialId}');
      insert into public.race_devices (race_id, device_id, role, active_from_ms)
      values ('${road}', '${phone}', 'primary', ${gunMs});
      insert into public.categories (id, race_id, name) values ('${category}', '${road}', 'A');
      with riders as (
        insert into public.riders (name) values ('Road auto finisher'), ('Road auto missing') returning id, name
      )
      insert into public.entries (event_id, race_id, category_id, rider_id, bib)
      select wave.event_id, wave.id, '${category}', riders.id, case riders.name when 'Road auto finisher' then 61 else 62 end
      from riders cross join public.races as wave where wave.id = '${road}';
      insert into public.crossings (
        crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms,
        clock_offset_ms, source, state, device_id, operator_id, device_seq
      ) values (
        '${randomUUID()}', 1, '${randomUUID()}', '${road}', 61, ${gunMs + 5_000}, ${gunMs + 5_000},
        0, 'manual', 'accepted', '${phone}', '${officialId}', 1
      );
      insert into public.device_wave_events (
        client_id, race_id, device_id, kind, crossing_count, last_seq, captured_at_ms, source, entered_by
      ) values (
        '${randomUUID()}', '${road}', '${phone}', 'end', 1, 1, ${gunMs + 9_000}, 'device', '${officialId}'
      );
    `);
    const finalize = async (token: string) => {
      const response = await request.post(`${driverOrigin}/api/waves/${road}/finalize`, { headers: bearer(token) });
      return {
        status: response.status(),
        cacheControl: response.headers()['cache-control'],
        body: await response.json(),
      };
    };

    // A timer assigned to another event cannot end this one.
    expect(await finalize('timer')).toEqual({
      status: 403,
      cacheControl: 'private, no-store',
      body: { status: 'forbidden' },
    });
    expect(psql(`select count(*) from public.result_snapshots where race_id = '${road}'`)).toBe('0');

    const approved = await finalize('official');
    expect(approved).toEqual({
      status: 201,
      cacheControl: 'private, no-store',
      body: { status: 'approved', snapshotSeq: 1 },
    });
    expect(psql(`
      select snapshot.approval || ' ' || snapshot.engine_version || ' '
        || (snapshot.frozen_by = '${officialId}')::text || ' '
        || (snapshot.confirmation_id is null)::text || ' '
        || (select string_agg(entry.bib::text || ':' || ruling.kind || ':' || ruling.source, ',' order by entry.bib)
            from public.entry_rulings as ruling
            join public.entries as entry on entry.id = ruling.entry_id
            where entry.race_id = '${road}')
      from public.result_snapshots as snapshot
      where snapshot.race_id = '${road}';
    `)).toBe('automatic road-finish-v1 true true 62:dnf:approval');
    expect(psql(`select count(*) from public.race_confirmations where race_id = '${road}'`)).toBe('0');

    expect(await finalize('official')).toEqual({
      status: 200,
      cacheControl: 'private, no-store',
      body: { status: 'already-approved', snapshotSeq: 1 },
    });
    expect(psql(`select count(*) from public.result_snapshots where race_id = '${road}'`)).toBe('1');
  });

  test('approving renews a stale lap confirmation and replay keeps the ruled result', async ({ request }) => {
    const ruledResults = [
      {
        bib: 21,
        categoryId: rulingCategoryId,
        lapsDown: 0,
        finishOrder: 1,
        elapsedMs: 5_000,
        status: 'OK',
        place: 1,
      },
      {
        bib: 22,
        categoryId: rulingCategoryId,
        lapsDown: null,
        finishOrder: null,
        elapsedMs: null,
        status: 'DNF',
        place: null,
      },
    ];
    const clearedResults = [
      ruledResults[0],
      {
        bib: 22,
        categoryId: rulingCategoryId,
        lapsDown: 0,
        finishOrder: 2,
        elapsedMs: 8_000,
        status: 'OK',
        place: 2,
      },
    ];

    psql(`
      insert into public.entry_rulings (
        entry_id, version, client_id, kind, source, made_by, made_at_ms
      ) values (
        '${rulingEntryBId}', 1, '${randomUUID()}', 'dnf', 'judge', '${officialId}', ${gunMs}
      );
    `);

    const stalePreview = await freezeResponse(request, rulingWaveId, { token: 'official' });
    expect(stalePreview.status).toBe(200);
    expect(stalePreview.body.status).toBe('preview');
    expect(stalePreview.body.results).toEqual(ruledResults);
    // Approving renews a stale lap confirmation, so only the official's review is still needed.
    expect(stalePreview.body.readiness?.canFreeze).toBe(false);
    expect(stalePreview.body.readiness?.freezeBlockers).toEqual(['rider_results']);

    const frozen = await freezeResponse(request, rulingWaveId, {
      token: 'official',
      reviewedInput: stalePreview.body.revision,
    });
    expect(frozen.status).toBe(201);
    expect(frozen.cacheControl).toBe('private, no-store');
    expect(frozen.body.snapshotSeq).toBe(1);
    expect(frozen.body.results).toEqual(ruledResults);
    expect(psql(`
      select rulings_watermark ->> '${rulingEntryBId}'
        || ' ' || confirmation.observer_name
        || ' ' || (confirmation.confirmed_by = '${officialId}')::text
        || ' ' || created_after_official_load::text
        || ' ' || engine_version
      from public.result_snapshots as snapshot
      join public.race_confirmations as confirmation on confirmation.id = snapshot.confirmation_id
      where snapshot.race_id = '${rulingWaveId}' and snapshot.seq = 1;
    `)).toBe('1 Confirmed by approving the results true false criterium-finish-v1');

    psql(`
      insert into public.entry_rulings (
        entry_id, version, client_id, kind, source, made_by, made_at_ms
      ) values (
        '${rulingEntryBId}', 2, '${randomUUID()}', 'clear', 'judge', '${officialId}', ${gunMs}
      );
      insert into public.race_confirmations (id, race_id, observer_name, confirmed_by, ruling_watermark)
      select '${randomUUID()}', '${rulingWaveId}', 'Fixture Observer', '${officialId}',
        timing_private.current_ruling_watermark('${rulingWaveId}'::uuid);
    `);

    const live = await freezeResponse(request, rulingWaveId, { token: 'official' });
    expect(live.status).toBe(200);
    expect(live.body.snapshotSeq).toBe(1);
    expect(live.body.results).toEqual(clearedResults);

    const replay = await freezeResponse(request, rulingWaveId, { token: 'official', snapshot: '1' });
    expect(replay.status).toBe(200);
    expect(replay.cacheControl).toBe('private, no-store');
    expect(replay.body.status).toBe('replayed');
    expect(replay.body.snapshotSeq).toBe(1);
    expect(replay.body.results).toEqual(ruledResults);
    expect(replay.body.deviceEvidence).toEqual([{ device_id: rulingDeviceId, status: 'missing' }]);

    const again = await freezeResponse(request, rulingWaveId, {
      token: 'official',
      reviewedInput: live.body.revision,
    });
    expect(again.status).toBe(201);
    expect(again.body.snapshotSeq).toBe(2);
    expect(again.body.results).toEqual(clearedResults);
    expect(psql(`
      select rulings_watermark ->> '${rulingEntryBId}'
      from public.result_snapshots
      where race_id = '${rulingWaveId}' and seq = 2;
    `)).toBe('2');

    const stillRuled = await freezeResponse(request, rulingWaveId, { token: 'official', snapshot: '1' });
    expect(stillRuled.status).toBe(200);
    expect(stillRuled.body.results).toEqual(ruledResults);
    const cleared = await freezeResponse(request, rulingWaveId, { token: 'official', snapshot: '2' });
    expect(cleared.status).toBe(200);
    expect(cleared.body.status).toBe('replayed');
    expect(cleared.body.results).toEqual(clearedResults);
  });

  test('an official result load must name a snapshot, a request, and scoring rows', async ({ request }) => {
    const loadId = randomUUID();
    const row = { bib: 7, status: 'OK' };
    const rejected = [
      {},
      { snapshotSeq: 0, loadId, rows: [row] },
      { snapshotSeq: 1.5, loadId, rows: [row] },
      { snapshotSeq: 2147483648, loadId, rows: [row] },
      { snapshotSeq: 1, loadId: 'load', rows: [row] },
      { snapshotSeq: 1, loadId, rows: [] },
      { snapshotSeq: 1, loadId, rows: [null] },
      { snapshotSeq: 1, loadId, rows: [7] },
      { snapshotSeq: 1, loadId, rows: [[row]] },
    ];
    for (const data of rejected) {
      const response = await officialResultsResponse(request, waveId, data);
      expect(response.status, JSON.stringify(data)).toBe(400);
      expect(response.cacheControl).toBe('private, no-store');
      expect(response.body).toEqual({ error: 'invalid-official-results' });
    }

    const invalidJson = await request.post(`${driverOrigin}/api/waves/${waveId}/official-results`, {
      headers: { ...bearer('official'), 'content-type': 'application/json' },
      data: '{',
    });
    expect(invalidJson.status()).toBe(400);
    expect(invalidJson.headers()['cache-control']).toBe('private, no-store');
    expect(await invalidJson.json()).toEqual({ error: 'invalid-official-results' });
    expect(psql(`select count(*) from public.official_result_loads where race_id = '${waveId}'`)).toBe('1');
  });

  test('a matched preselected wave passes official rows and fails a solo time beyond one second @smoke', async ({ request }) => {
    const compareWaveId = randomUUID();
    const compareCategoryId = randomUUID();
    const compareDeviceId = randomUUID();
    const compareConfirmationId = randomUUID();
    const finisherCount = 12;
    const finishers = Array.from({ length: finisherCount }, (_, index) => ({
      riderId: randomUUID(),
      entryId: randomUUID(),
      crossingId: randomUUID(),
      clientId: randomUUID(),
      bib: 101 + index,
      elapsedMs: 4_000 + index * 200,
    }));
    const riderValues = finishers.map(({ riderId, bib }) => `('${riderId}', 'Fixture Rider ${bib}')`).join(',\n');
    const entryValues = finishers.map(({ entryId, riderId, bib }) =>
      `('${entryId}'::uuid, '${riderId}'::uuid, ${bib})`).join(',\n');
    const crossingValues = finishers.map(({ crossingId, clientId, bib, elapsedMs }, index) => {
      const at = gunMs + elapsedMs;
      return `('${crossingId}', 1, '${clientId}', '${compareWaveId}', ${bib}, ${at}, ${at}, 0, 'manual', 'accepted', '${compareDeviceId}', '${officialId}', ${index + 1})`;
    }).join(',\n');

    psql(`
      insert into public.races (id, event_id, name, scheduled_start_ms, lap_count, distance_meters)
      select '${compareWaveId}', event_id, 'Compared crit wave', ${gunMs}, 1, null
      from public.races where id = '${waveId}';
      update public.races set preselected_for_shadow = true where id = '${compareWaveId}';
      insert into public.categories (id, race_id, name) values ('${compareCategoryId}', '${compareWaveId}', 'A');
      insert into public.riders (id, name) values ${riderValues};
      insert into public.entries (id, event_id, race_id, category_id, rider_id, bib)
      select entry.entry_id, race.event_id, race.id, '${compareCategoryId}', entry.rider_id, entry.bib
      from public.races as race
      join (values ${entryValues}) as entry(entry_id, rider_id, bib) on true
      where race.id = '${compareWaveId}';
      insert into public.race_starts (race_id, version, gun_ms, source, entered_by) values
        ('${compareWaveId}', 1, ${gunMs}, 'starter_phone', '${officialId}');
      insert into public.race_devices (race_id, device_id, role, active_from_ms, active_to_ms) values
        ('${compareWaveId}', '${compareDeviceId}', 'primary', ${gunMs}, null);
      insert into public.crossings (
        crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms,
        clock_offset_ms, source, state, device_id, operator_id, device_seq
      ) values ${crossingValues};
      insert into public.device_wave_events (
        client_id, race_id, device_id, kind, crossing_count, captured_at_ms, source, entered_by
      ) values (
        '${randomUUID()}', '${compareWaveId}', '${compareDeviceId}', 'end', ${finisherCount},
        ${gunMs}, 'paper', '${officialId}'
      );
      insert into public.race_confirmations (id, race_id, observer_name, confirmed_by, ruling_watermark)
      select '${compareConfirmationId}', '${compareWaveId}', 'Fixture Observer', '${officialId}',
        timing_private.current_ruling_watermark('${compareWaveId}'::uuid);
    `);

    const firstPreview = await freezeResponse(request, compareWaveId, { token: 'official' });
    expect(firstPreview.status).toBe(200);
    const firstFreeze = await freezeResponse(request, compareWaveId, {
      token: 'official',
      reviewedInput: firstPreview.body.revision,
    });
    expect(firstFreeze.status).toBe(201);
    expect(firstFreeze.body.snapshotSeq).toBe(1);
    expect(firstFreeze.body.deviceEvidenceComplete).toBe(true);
    expect(firstFreeze.body.results).toHaveLength(finisherCount);

    const secondPreview = await freezeResponse(request, compareWaveId, { token: 'official' });
    expect(secondPreview.status).toBe(200);
    const secondFreeze = await freezeResponse(request, compareWaveId, {
      token: 'official',
      reviewedInput: secondPreview.body.revision,
    });
    expect(secondFreeze.status).toBe(201);
    expect(secondFreeze.body.snapshotSeq).toBe(2);
    expect(psql(`
      select string_agg(seq::text || ':' || created_after_official_load::text, ',' order by seq)
      from public.result_snapshots where race_id = '${compareWaveId}';
    `)).toBe('1:false,2:false');
    expect(psql(`
      select string_agg(seq::text || ':' || (scoring_context ->> 'preselected'), ',' order by seq)
      from public.result_snapshots where race_id = '${compareWaveId}';
    `)).toBe('1:true,2:true');
    psql(`update public.races set preselected_for_shadow = false where id = '${compareWaveId}'`);

    const shadow = firstFreeze.body.results ?? [];
    const rows = shadow.map((row) => ({
      bib: row.bib,
      status: row.status,
      place: row.place,
      laps_down: row.lapsDown,
      elapsed_ms: row.elapsedMs,
      finish: 'solo',
    }));
    const passLoadId = randomUUID();
    const passData = { snapshotSeq: 1, loadId: passLoadId, rows };
    const passed = await officialResultsResponse(request, compareWaveId, passData);
    const passReport = {
      verdict: 'PASS',
      counts: {
        officialFinishers: finisherCount,
        capturedFinishers: finisherCount,
        capturedFinishRows: finisherCount,
        uncertainRows: 0,
      },
      differences: [],
      explained: [],
      missingBibs: [],
      lapsNotComparable: [],
      timesNotComparable: [],
    };
    expect(passed.status).toBe(201);
    expect(passed.cacheControl).toBe('private, no-store');
    expect(passed.body).toEqual({ status: 'compared', snapshotSeq: 1, officialLoad: 1, report: passReport });

    const passRetry = await officialResultsResponse(request, compareWaveId, passData);
    expect(passRetry.status).toBe(201);
    expect(passRetry.body).toEqual(passed.body);
    expect(psql(`select count(*) from public.official_result_loads where race_id = '${compareWaveId}'`)).toBe('1');

    const slowBib = rows[0]?.bib;
    const slowShadow = rows[0]?.elapsed_ms;
    const failedRows = rows.map((row, index) => (
      index === 0 ? { ...row, elapsed_ms: (row.elapsed_ms ?? 0) + 1_001 } : row
    ));
    const failData = { snapshotSeq: 1, loadId: randomUUID(), rows: failedRows };
    const failed = await officialResultsResponse(request, compareWaveId, failData);
    expect(failed.status).toBe(201);
    expect(failed.cacheControl).toBe('private, no-store');
    expect(failed.body).toEqual({
      status: 'compared',
      snapshotSeq: 1,
      officialLoad: 2,
      report: {
        ...passReport,
        verdict: 'FAIL',
        differences: [{ bib: slowBib, field: 'elapsedMs', shadow: slowShadow, official: (slowShadow ?? 0) + 1_001 }],
      },
    });
    const failRetry = await officialResultsResponse(request, compareWaveId, failData);
    expect(failRetry.status).toBe(201);
    expect(failRetry.body).toEqual(failed.body);
    expect(psql(`select count(*) from public.official_result_loads where race_id = '${compareWaveId}'`)).toBe('2');

    const reusedRequest = await officialResultsResponse(request, compareWaveId, { ...passData, snapshotSeq: 2 });
    expect(reusedRequest.status).toBe(409);
    expect(reusedRequest.cacheControl).toBe('private, no-store');
    expect(reusedRequest.body).toEqual({ error: 'wave-changed' });

    const unknownBib = await officialResultsResponse(request, compareWaveId, {
      snapshotSeq: 1,
      loadId: randomUUID(),
      rows: [{ bib: 999, status: 'OK', place: 1, laps_down: 0, elapsed_ms: 4_000, finish: 'solo' }],
    });
    expect(unknownBib.status).toBe(422);
    expect(unknownBib.cacheControl).toBe('private, no-store');
    expect(unknownBib.body).toEqual({ error: 'invalid-official-results' });

    const missingSnapshot = await officialResultsResponse(request, compareWaveId, { ...passData, snapshotSeq: 9, loadId: randomUUID() });
    expect(missingSnapshot.status).toBe(404);
    expect(missingSnapshot.body).toEqual({ status: 'missing-snapshot' });
    expect(psql(`select count(*) from public.official_result_loads where race_id = '${compareWaveId}'`)).toBe('2');

    const thirdPreview = await freezeResponse(request, compareWaveId, { token: 'official' });
    expect(thirdPreview.status).toBe(200);
    const thirdFreeze = await freezeResponse(request, compareWaveId, {
      token: 'official',
      reviewedInput: thirdPreview.body.revision,
    });
    expect(thirdFreeze.status).toBe(201);
    expect(thirdFreeze.body.snapshotSeq).toBe(3);
    expect(psql(`
      select string_agg(seq::text || ':' || created_after_official_load::text, ',' order by seq)
      from public.result_snapshots where race_id = '${compareWaveId}';
    `)).toBe('1:false,2:false,3:true');
    expect(psql(`
      select scoring_context ->> 'preselected'
      from public.result_snapshots where race_id = '${compareWaveId}' and seq = 3;
    `)).toBe('false');

    const afterLoad = await officialResultsResponse(request, compareWaveId, {
      snapshotSeq: 3,
      loadId: randomUUID(),
      rows,
    });
    expect(afterLoad.status).toBe(409);
    expect(afterLoad.cacheControl).toBe('private, no-store');
    expect(afterLoad.body).toEqual({ status: 'ineligible' });

    const outsiderLoad = await officialResultsResponse(request, compareWaveId, {
      snapshotSeq: 1,
      loadId: randomUUID(),
      rows,
    }, 'outsider');
    expect(outsiderLoad.status).toBe(404);
    expect(outsiderLoad.cacheControl).toBe('private, no-store');
    expect(outsiderLoad.body).toEqual({ status: 'missing-snapshot' });

    expect(psql(`select count(*) from public.official_result_loads where race_id = '${compareWaveId}'`)).toBe('2');
  });

  test('a road freeze replays the group times and original roster', async ({ request }) => {
    const category = randomUUID();
    const phone = randomUUID();
    psql(`
      update public.races set preselected_for_shadow = true where id = '${roadWaveId}';
      insert into public.race_starts (race_id, version, gun_ms, source, entered_by)
      values ('${roadWaveId}', 1, ${gunMs}, 'radio', '${officialId}');
      insert into public.categories (id, race_id, name) values ('${category}', '${roadWaveId}', 'A');
      insert into public.race_devices (race_id, device_id, role, active_from_ms)
      values ('${roadWaveId}', '${phone}', 'primary', ${gunMs});

      with riders as (
        insert into public.riders (name) values ('Road fixture A'), ('Road fixture B'), ('Road fixture C') returning id
      )
      insert into public.entries (event_id, race_id, category_id, rider_id, bib)
      select wave.event_id, wave.id, '${category}', rider.id, 100 + row_number() over (order by rider.id)
      from riders as rider cross join public.races as wave where wave.id = '${roadWaveId}';
      insert into public.crossings (crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms,
        clock_offset_ms, source, state, device_id, operator_id, device_seq)
      select gen_random_uuid(), 1, gen_random_uuid(), '${roadWaveId}', bib, ${gunMs} + elapsed, ${gunMs} + elapsed,
        0, 'manual', 'accepted', '${phone}', '${officialId}', bib - 100
      from (values (101, 5000), (102, 5999), (103, 6999)) as marks(bib, elapsed);
      insert into public.device_wave_events (client_id, race_id, device_id, kind, crossing_count,
        last_seq, captured_at_ms, source, entered_by)
      values (gen_random_uuid(), '${roadWaveId}', '${phone}', 'end', 3, 3, ${gunMs + 8_000}, 'device', '${officialId}');
    `);
    const preview = await freezeResponse(request, roadWaveId, { token: 'official' });
    expect(preview.status).toBe(200);
    const frozen = await freezeResponse(request, roadWaveId, { token: 'official', reviewedInput: preview.body.revision });
    expect(frozen.status).toBe(201);
    expect(frozen.body).toMatchObject({
      discipline: 'road',
      snapshotSeq: 1,
      results: [
        { bib: 101, place: 1, elapsedMs: 5_000, groupElapsedMs: 5_000 },
        { bib: 102, place: 2, elapsedMs: 5_999, groupElapsedMs: 5_000 },
        { bib: 103, place: 3, elapsedMs: 6_999, groupElapsedMs: 6_999 },
      ],
    });
    psql(`update public.entries set bib = 199 where race_id = '${roadWaveId}' and bib = 102;`);
    const replayed = await freezeResponse(request, roadWaveId, { token: 'official', snapshot: '1' });
    expect(replayed.status).toBe(200);
    expect(replayed.body).toMatchObject({ discipline: 'road', results: frozen.body.results });

    const rows = [
      { bib: 101, status: 'OK', place: 1, elapsed_ms: 5_000, group_elapsed_ms: 5_000, finish: 'bunch' },
      { bib: 102, status: 'OK', place: 2, elapsed_ms: 5_999, group_elapsed_ms: 5_000, finish: 'bunch' },
      { bib: 103, status: 'OK', place: 3, elapsed_ms: 6_999, finish: 'solo' },
    ];
    const compared = await officialResultsResponse(request, roadWaveId, { snapshotSeq: 1, loadId: randomUUID(), rows });
    expect(compared.status).toBe(201);
    expect(compared.body).toMatchObject({ report: { verdict: 'PASS', counts: { capturedFinishers: 3 } } });
  });

  test('a road comparison explains a group-time disagreement inside the cutoff and fails one outside it', async ({ request }) => {
    const gapWaveId = randomUUID();
    const category = randomUUID();
    const phone = randomUUID();
    const leader = randomUUID();
    const close = randomUUID();
    const far = randomUUID();
    psql(`
      insert into public.races (id, event_id, name, scheduled_start_ms, lap_count, distance_meters)
      select '${gapWaveId}', event_id, 'Road group boundary', ${gunMs}, null, 1000
      from public.races where id = '${roadWaveId}';
      update public.races set preselected_for_shadow = true where id = '${gapWaveId}';
      insert into public.categories (id, race_id, name) values ('${category}', '${gapWaveId}', 'A');
      insert into public.riders (id, name) values
        ('${leader}', 'Gap leader'), ('${close}', 'Gap close'), ('${far}', 'Gap far');
      insert into public.entries (id, event_id, race_id, category_id, rider_id, bib)
      select gen_random_uuid(), race.event_id, race.id, '${category}', entry.rider_id, entry.bib
      from public.races as race
      join (values ('${leader}'::uuid, 201), ('${close}'::uuid, 202), ('${far}'::uuid, 203)) as entry(rider_id, bib) on true
      where race.id = '${gapWaveId}';
      insert into public.race_starts (race_id, version, gun_ms, source, entered_by)
      values ('${gapWaveId}', 1, ${gunMs}, 'radio', '${officialId}');
      insert into public.race_devices (race_id, device_id, role, active_from_ms)
      values ('${gapWaveId}', '${phone}', 'primary', ${gunMs});
      insert into public.crossings (crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms,
        clock_offset_ms, source, state, device_id, operator_id, device_seq)
      select gen_random_uuid(), 1, gen_random_uuid(), '${gapWaveId}', bib, ${gunMs} + elapsed, ${gunMs} + elapsed,
        0, 'manual', 'accepted', '${phone}', '${officialId}', seq
      from (values (201, 10000, 1), (202, 10700, 2), (203, 12001, 3)) as marks(bib, elapsed, seq);
      insert into public.device_wave_events (client_id, race_id, device_id, kind, crossing_count,
        last_seq, captured_at_ms, source, entered_by)
      values (gen_random_uuid(), '${gapWaveId}', '${phone}', 'end', 3, 3, ${gunMs + 13_000}, 'device', '${officialId}');
    `);

    const preview = await freezeResponse(request, gapWaveId, { token: 'official' });
    expect(preview.status).toBe(200);
    const frozen = await freezeResponse(request, gapWaveId, { token: 'official', reviewedInput: preview.body.revision });
    expect(frozen.status).toBe(201);
    expect(frozen.body).toMatchObject({
      discipline: 'road',
      results: [
        { bib: 201, place: 1, elapsedMs: 10_000, groupElapsedMs: 10_000, nearGroupBoundary: false },
        { bib: 202, place: 2, elapsedMs: 10_700, groupElapsedMs: 10_000, nearGroupBoundary: true },
        { bib: 203, place: 3, elapsedMs: 12_001, groupElapsedMs: 12_001, nearGroupBoundary: false },
      ],
    });

    const rows = [
      { bib: 201, status: 'OK', place: 1, elapsed_ms: 10_000, group_elapsed_ms: 10_000, finish: 'bunch' },
      { bib: 202, status: 'OK', place: 2, elapsed_ms: 10_700, group_elapsed_ms: 10_700, finish: 'bunch' },
      { bib: 203, status: 'OK', place: 3, elapsed_ms: 12_001, group_elapsed_ms: 13_000, finish: 'bunch' },
    ];
    const compared = await officialResultsResponse(request, gapWaveId, { snapshotSeq: 1, loadId: randomUUID(), rows });
    expect(compared.status).toBe(201);
    expect(compared.body).toEqual({
      status: 'compared',
      snapshotSeq: 1,
      officialLoad: 1,
      report: {
        verdict: 'FAIL',
        counts: { officialFinishers: 3, capturedFinishers: 3, capturedFinishRows: 3, uncertainRows: 0 },
        differences: [{ bib: 203, field: 'groupElapsedMs', shadow: 12_001, official: 13_000 }],
        explained: [{ bib: 202, field: 'groupElapsedMs', reason: 'close-group-gap' }],
        missingBibs: [],
        lapsNotComparable: [],
        timesNotComparable: [],
      },
    });
  });
});
