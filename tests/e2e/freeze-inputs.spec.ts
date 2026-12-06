// @covers supabase/migrations/20261206153000_approve_timing_device_handoff.sql
// @covers supabase/migrations/20261204135000_read_freeze_inputs.sql
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { expect, test } from '@playwright/test';

const repoRoot = process.cwd();
const waveStartMs = 1_901_808_000_000;
const handoffMs = waveStartMs + 10_000;
const laterGunMs = waveStartMs + 50;
const earlierGunMs = waveStartMs + 100;

type CommandResult = {
  status: number | null;
  stdout: string;
  stderr: string;
};

type ConfirmationRow = {
  id: string;
  matchesCurrent: boolean;
};

let containerId = '';
let officialId = '';
let timerOnlyId = '';
let outsiderId = '';
let waveId = '';
let emptyWaveId = '';
let roadWaveId = '';
let timedWaveId = '';
let categoryId = '';
let roadCategoryId = '';
let riderLowId = '';
let riderHighId = '';
let roadRiderId = '';
let entryLowId = '';
let entryHighId = '';
let roadEntryId = '';
let primaryId = '';
let replacementId = '';
let roadDeviceId = '';
let earlierCrossingId = '';
let laterCrossingId = '';
let roadCrossingId = '';
let staleConfirmationId = '';
let firstCurrentId = '';
let secondCurrentId = '';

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

function compareText(left: string, right: string) {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

test.describe('private freeze inputs', () => {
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

    officialId = randomUUID();
    timerOnlyId = randomUUID();
    outsiderId = randomUUID();
    const clubId = randomUUID();
    const critEventId = randomUUID();
    const roadEventId = randomUUID();
    const timedEventId = randomUUID();
    const otherEventId = randomUUID();
    waveId = randomUUID();
    emptyWaveId = randomUUID();
    roadWaveId = randomUUID();
    timedWaveId = randomUUID();
    categoryId = randomUUID();
    roadCategoryId = randomUUID();
    const timedCategoryId = randomUUID();
    riderLowId = randomUUID();
    riderHighId = randomUUID();
    roadRiderId = randomUUID();
    const timedRiderId = randomUUID();
    entryLowId = randomUUID();
    entryHighId = randomUUID();
    roadEntryId = randomUUID();
    const timedEntryId = randomUUID();
    primaryId = randomUUID();
    replacementId = randomUUID();
    roadDeviceId = randomUUID();
    const timedDeviceId = randomUUID();
    [earlierCrossingId, laterCrossingId] = [randomUUID(), randomUUID()].sort();
    roadCrossingId = randomUUID();
    const timedCrossingId = randomUUID();
    staleConfirmationId = randomUUID();
    firstCurrentId = randomUUID();
    secondCurrentId = randomUUID();
    const roadStartMs = waveStartMs + 7_200_000;
    const timedStartMs = waveStartMs + 10_800_000;

    psql(`
      insert into auth.users (id) values ('${officialId}'), ('${timerOnlyId}'), ('${outsiderId}');
      insert into public.organizations (id, name) values ('${clubId}', 'Fixture Club');
      insert into public.events (id, organization_id, name, event_date, venue, timezone, discipline) values
        ('${critEventId}', '${clubId}', 'Fixture Streets', '2030-04-07', 'Fixture Park', 'America/Los_Angeles', 'criterium'),
        ('${roadEventId}', '${clubId}', 'Fixture Hills', '2030-04-06', 'Fixture Park', 'America/Los_Angeles', 'road'),
        ('${timedEventId}', '${clubId}', 'Fixture Timed', '2030-04-08', 'Fixture Park', 'America/Los_Angeles', 'criterium'),
        ('${otherEventId}', '${clubId}', 'Fixture Other', '2030-04-09', 'Fixture Park', 'America/Los_Angeles', 'criterium');
      insert into public.event_staff_assignments (event_id, user_id, role) values
        ('${critEventId}', '${officialId}', 'official'),
        ('${critEventId}', '${timerOnlyId}', 'timer'),
        ('${roadEventId}', '${officialId}', 'official'),
        ('${timedEventId}', '${officialId}', 'timer'),
        ('${otherEventId}', '${outsiderId}', 'official');
      insert into public.races (id, event_id, name, scheduled_start_ms, lap_count) values
        ('${waveId}', '${critEventId}', 'Fixture crit wave', ${waveStartMs}, 24),
        ('${emptyWaveId}', '${critEventId}', 'Empty crit wave', ${waveStartMs + 3_600_000}, 12),
        ('${roadWaveId}', '${roadEventId}', 'Fixture road wave', ${roadStartMs}, 3),
        ('${timedWaveId}', '${timedEventId}', 'Timer only wave', ${timedStartMs}, 6);
      insert into public.categories (id, race_id, name) values
        ('${categoryId}', '${waveId}', 'A'),
        ('${roadCategoryId}', '${roadWaveId}', 'Road'),
        ('${timedCategoryId}', '${timedWaveId}', 'Timed');
      insert into public.riders (id, name) values
        ('${riderHighId}', 'High bib'),
        ('${riderLowId}', 'Low bib'),
        ('${roadRiderId}', 'Road rider'),
        ('${timedRiderId}', 'Timed rider');
      insert into public.entries (id, event_id, race_id, category_id, rider_id, bib) values
        ('${entryHighId}', '${critEventId}', '${waveId}', '${categoryId}', '${riderHighId}', 137),
        ('${entryLowId}', '${critEventId}', '${waveId}', '${categoryId}', '${riderLowId}', 12),
        ('${roadEntryId}', '${roadEventId}', '${roadWaveId}', '${roadCategoryId}', '${roadRiderId}', 8),
        ('${timedEntryId}', '${timedEventId}', '${timedWaveId}', '${timedCategoryId}', '${timedRiderId}', 99);

      insert into public.race_starts (race_id, version, gun_ms, source, entered_by) values
        ('${waveId}', 1, ${earlierGunMs}, 'starter_phone', '${officialId}'),
        ('${waveId}', 2, ${laterGunMs}, 'radio', '${officialId}');

      insert into public.race_devices (race_id, device_id, role, active_from_ms, active_to_ms) values
        ('${waveId}', '${replacementId}', 'replacement', ${handoffMs}, null),
        ('${waveId}', '${primaryId}', 'primary', ${waveStartMs}, ${handoffMs});
      insert into public.device_wave_events (
        client_id, race_id, device_id, kind, crossing_count, last_seq, captured_at_ms, source, entered_by
      ) values (
        '${randomUUID()}', '${waveId}', '${primaryId}', 'end', 0, 0, ${waveStartMs + 500}, 'device', '${officialId}'
      );

      insert into public.entry_rulings (
        entry_id, version, client_id, kind, laps_down, source, made_by, made_at_ms
      ) values
        ('${entryHighId}', 1, '${randomUUID()}', 'dns', null, 'judge', '${officialId}', ${waveStartMs + 1000}),
        ('${entryLowId}', 1, '${randomUUID()}', 'laps_down', 1, 'judge', '${officialId}', ${waveStartMs + 1000});
      insert into public.race_confirmations (id, race_id, observer_name, confirmed_by, ruling_watermark)
      select '${staleConfirmationId}', '${waveId}', 'Fixture Observer', '${officialId}',
        timing_private.current_ruling_watermark('${waveId}'::uuid);
      insert into public.entry_rulings (entry_id, version, client_id, kind, source, made_by, made_at_ms)
      values ('${entryLowId}', 2, '${randomUUID()}', 'clear', 'judge', '${officialId}', ${waveStartMs + 2000});
      insert into public.race_confirmations (id, race_id, observer_name, confirmed_by, ruling_watermark)
      select confirmation_id, '${waveId}', 'Fixture Observer', '${officialId}',
        timing_private.current_ruling_watermark('${waveId}'::uuid)
      from (values ('${firstCurrentId}'::uuid), ('${secondCurrentId}'::uuid)) as confirmations(confirmation_id);

      insert into public.crossings (
        crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms,
        clock_offset_ms, source, state, device_id, operator_id
      ) values (
        '${laterCrossingId}', 1, '${randomUUID()}', '${waveId}', 12, ${waveStartMs + 400}, ${waveStartMs + 400},
        5, 'manual', 'accepted', '${primaryId}', '${officialId}'
      );
      insert into public.crossings (
        crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms,
        clock_offset_ms, source, state, device_id, operator_id, unresolved_sprint
      ) values (
        '${laterCrossingId}', 2, '${randomUUID()}', '${waveId}', null, ${waveStartMs + 420}, ${waveStartMs + 400},
        20, 'manual', 'accepted', '${primaryId}', '${officialId}', true
      );
      insert into public.crossings (
        crossing_id, version, client_id, race_id, bib, captured_at_ms,
        clock_offset_ms, source, state, device_id, operator_id,
        insert_before_crossing_id, insert_before_version
      ) values (
        '${earlierCrossingId}', 1, '${randomUUID()}', '${waveId}', 137, ${waveStartMs + 500},
        0, 'manual', 'accepted', '${primaryId}', '${officialId}',
        '${laterCrossingId}', 2
      );
      insert into public.crossings (
        crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms,
        clock_offset_ms, source, state, device_id, operator_id
      ) values
        ('${roadCrossingId}', 1, '${randomUUID()}', '${roadWaveId}', 8, ${roadStartMs + 3000}, ${roadStartMs + 3000},
          0, 'manual', 'accepted', '${roadDeviceId}', '${officialId}'),
        ('${timedCrossingId}', 1, '${randomUUID()}', '${timedWaveId}', 99, ${timedStartMs + 3000}, ${timedStartMs + 3000},
          0, 'manual', 'accepted', '${timedDeviceId}', '${officialId}');
    `);
  });

  test.afterAll(() => {
    if (containerId) docker(['stop', containerId]);
  });

  test('an assigned official receives the latest inputs for that wave only @smoke', () => {
    const observed = JSON.parse(psql(`
      select jsonb_build_object(
        'assigned', timing_private.read_freeze_inputs('${waveId}', '${officialId}'),
        'empty', timing_private.read_freeze_inputs('${emptyWaveId}', '${officialId}'),
        'road', timing_private.read_freeze_inputs('${roadWaveId}', '${officialId}'),
        'timedCrossings', (select count(*) from public.crossings where race_id = '${timedWaveId}'),
        'confirmations', (
          select coalesce(jsonb_agg(jsonb_build_object(
            'id', confirmation.id,
            'matchesCurrent', confirmation.ruling_watermark = timing_private.current_ruling_watermark(confirmation.race_id)
          ) order by confirmation.confirmed_at_ms desc, confirmation.id desc), '[]'::jsonb)
          from public.race_confirmations as confirmation
          where confirmation.race_id = '${waveId}'
        )
      )::text;
    `));

    const currentConfirmations = (observed.confirmations as ConfirmationRow[])
      .filter((row) => row.matchesCurrent);
    const deviceEvidence = [
      { device_id: primaryId, status: 'matched' },
      { device_id: replacementId, status: 'missing' },
    ].sort((left, right) => compareText(left.device_id, right.device_id));
    const crossings = [
      {
        race_id: waveId,
        crossing_id: laterCrossingId,
        version: 2,
        bib: null,
        crossed_at_ms: waveStartMs + 400,
        captured_at_ms: waveStartMs + 420,
        clock_offset_ms: 20,
        device_id: primaryId,
        unresolved_sprint: true,
        state: 'accepted',
        deleted: false,
        insert_before_crossing_id: null,
        insert_before_version: null,
      },
      {
        race_id: waveId,
        crossing_id: earlierCrossingId,
        version: 1,
        bib: 137,
        crossed_at_ms: null,
        captured_at_ms: waveStartMs + 500,
        clock_offset_ms: 0,
        device_id: primaryId,
        unresolved_sprint: false,
        state: 'accepted',
        deleted: false,
        insert_before_crossing_id: laterCrossingId,
        insert_before_version: 2,
      },
    ].sort((left, right) => compareText(left.crossing_id, right.crossing_id));
    const rulings = [
      {
        entry_id: entryLowId,
        version: 2,
        kind: 'clear',
        laps_down: null,
        pull_lap: null,
        pull_order: null,
        free_lap_reason: null,
        source: 'judge',
      },
      {
        entry_id: entryHighId,
        version: 1,
        kind: 'dns',
        laps_down: null,
        pull_lap: null,
        pull_order: null,
        free_lap_reason: null,
        source: 'judge',
      },
    ].sort((left, right) => compareText(left.entry_id, right.entry_id));

    expect(currentConfirmations).toHaveLength(2);
    expect(currentConfirmations.map((row) => row.id).sort()).toEqual([firstCurrentId, secondCurrentId].sort());
    expect(observed.confirmations).toContainEqual(
      expect.objectContaining({ id: staleConfirmationId, matchesCurrent: false }),
    );
    expect(observed.timedCrossings).toBe(1);
    expect(observed.assigned).toEqual({
      raceId: waveId,
      discipline: 'criterium',
      lapCount: 24,
      gunTime: { version: 2, epochMs: laterGunMs },
      lapConfirmation: 'current',
      confirmationId: currentConfirmations[0].id,
      deviceEvidence,
      devices: [
        { device_id: primaryId, role: 'primary', active_from_ms: waveStartMs, active_to_ms: handoffMs },
        { device_id: replacementId, role: 'replacement', active_from_ms: handoffMs, active_to_ms: null },
      ],
      scoringRoster: [
        { entry_id: entryLowId, rider_id: riderLowId, category_id: categoryId, bib: 12 },
        { entry_id: entryHighId, rider_id: riderHighId, category_id: categoryId, bib: 137 },
      ],
      crossings,
      rulings,
    });
    expect(observed.assigned.confirmationId).not.toBe(staleConfirmationId);
    expect(observed.empty).toEqual({
      raceId: emptyWaveId,
      discipline: 'criterium',
      lapCount: 12,
      gunTime: null,
      lapConfirmation: 'missing',
      confirmationId: null,
      deviceEvidence: [],
      devices: [],
      scoringRoster: [],
      crossings: [],
      rulings: [],
    });
    expect(observed.road).toEqual({
      raceId: roadWaveId,
      discipline: 'road',
      lapCount: 3,
      gunTime: null,
      lapConfirmation: 'missing',
      confirmationId: null,
      deviceEvidence: [],
      devices: [],
      scoringRoster: [
        { entry_id: roadEntryId, rider_id: roadRiderId, category_id: roadCategoryId, bib: 8 },
      ],
      crossings: [
        {
          race_id: roadWaveId,
          crossing_id: roadCrossingId,
          version: 1,
          bib: 8,
          crossed_at_ms: waveStartMs + 7_200_000 + 3000,
          captured_at_ms: waveStartMs + 7_200_000 + 3000,
          clock_offset_ms: 0,
          device_id: roadDeviceId,
          unresolved_sprint: false,
          state: 'accepted',
          deleted: false,
          insert_before_crossing_id: null,
          insert_before_version: null,
        },
      ],
      rulings: [],
    });
  });

  test('handoff approval audit fields stay out of the freeze devices list', () => {
    const devices = JSON.parse(psql(`
      begin;
      update public.race_devices
        set replaces_device_id = '${primaryId}', approved_by = '${officialId}'
        where race_id = '${waveId}' and device_id = '${replacementId}';
      select (timing_private.read_freeze_inputs('${waveId}', '${officialId}') -> 'devices')::text;
      rollback;
    `));

    expect(devices).toEqual([
      { device_id: primaryId, role: 'primary', active_from_ms: waveStartMs, active_to_ms: handoffMs },
      { device_id: replacementId, role: 'replacement', active_from_ms: handoffMs, active_to_ms: null },
    ]);
  });

  test('a timer or unassigned account cannot load freeze inputs @smoke', () => {
    const observed = JSON.parse(psql(`
      select jsonb_build_object(
        'timerOnWave', timing_private.read_freeze_inputs('${waveId}', '${timerOnlyId}'),
        'timerOnOtherEvent', timing_private.read_freeze_inputs('${timedWaveId}', '${officialId}'),
        'otherOfficial', timing_private.read_freeze_inputs('${waveId}', '${outsiderId}'),
        'unknownAccount', timing_private.read_freeze_inputs('${waveId}', '${randomUUID()}'),
        'unknownWave', timing_private.read_freeze_inputs('${randomUUID()}', '${officialId}'),
        'privileges', jsonb_build_object(
          'anon', has_function_privilege('anon', 'timing_private.read_freeze_inputs(uuid, uuid)', 'execute'),
          'authenticated', has_function_privilege('authenticated', 'timing_private.read_freeze_inputs(uuid, uuid)', 'execute'),
          'serviceRole', has_function_privilege('service_role', 'timing_private.read_freeze_inputs(uuid, uuid)', 'execute'),
          'public', has_function_privilege('public', 'timing_private.read_freeze_inputs(uuid, uuid)', 'execute')
        )
      )::text;
    `));

    expect(observed.timerOnWave).toBeNull();
    expect(observed.timerOnOtherEvent).toBeNull();
    expect(observed.otherOfficial).toBeNull();
    expect(observed.unknownAccount).toBeNull();
    expect(observed.unknownWave).toBeNull();
    expect(observed.privileges).toEqual({
      anon: false,
      authenticated: false,
      serviceRole: false,
      public: false,
    });
  });
});
