// @covers supabase/migrations/20261201185000_crossing_device_sequence.sql
// @covers supabase/migrations/20261202140000_compare_device_finish_reports.sql
// @covers supabase/migrations/20261203113000_crossing_unresolved_sprint.sql
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { expect, test } from '@playwright/test';

const repoRoot = process.cwd();
const sequenceMigration = '20261201185000_crossing_device_sequence.sql';
const comparisonMigration = '20261202140000_compare_device_finish_reports.sql';
const sprintMigration = '20261203113000_crossing_unresolved_sprint.sql';
const waveStartMs = 1_901_808_000_000;

// Each psql call is its own session, so the catcher has to be created there.
const rejectedFunction = `
create function pg_temp.rejected(statement text) returns json
language plpgsql
as $$
declare
  err_state text;
  err_constraint text;
begin
  execute statement;
  return json_build_object('sqlstate', 'accepted');
exception when others then
  get stacked diagnostics err_state = returned_sqlstate, err_constraint = constraint_name;
  return json_build_object('sqlstate', err_state, 'constraint', err_constraint);
end;
$$;
`;

type CommandResult = {
  status: number | null;
  stdout: string;
  stderr: string;
};

let containerId = '';
let waveId = '';
let otherWaveId = '';
let phoneId = '';
let otherPhoneId = '';
let actorId = '';
let legacyCrossingId = '';
let finishReportId = '';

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

function crossingInsert(values: {
  crossingId: string;
  version: number;
  raceId: string;
  deviceId: string;
  bib: number;
  capturedAtMs: number;
  crossedAtMs: number;
  source: string;
  deviceSeq: string;
}) {
  return `insert into public.crossings (
    crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms,
    clock_offset_ms, source, state, device_id, operator_id, device_seq
  ) values (
    '${values.crossingId}', ${values.version}, '${randomUUID()}', '${values.raceId}', ${values.bib},
    ${values.capturedAtMs}, ${values.crossedAtMs}, 0, '${values.source}', 'accepted',
    '${values.deviceId}', '${actorId}', ${values.deviceSeq}
  )`;
}

test.describe('crossing device sequence', () => {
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
      .filter((name) => name.endsWith('.sql') && name < sequenceMigration)
      .sort();
    for (const migration of migrations) {
      psql(readFileSync(path.join(repoRoot, 'supabase/migrations', migration), 'utf8'));
    }

    phoneId = randomUUID();
    otherPhoneId = randomUUID();
    actorId = randomUUID();
    legacyCrossingId = randomUUID();
    const clubId = psql(`insert into public.organizations (name) values ('Fixture Club') returning id;`);
    const eventId = psql(`
      insert into public.events (organization_id, name, event_date, venue, timezone, discipline)
      values ('${clubId}', 'Fixture Streets', '2030-04-07', 'Fixture Park', 'America/Los_Angeles', 'criterium')
      returning id;
    `);
    waveId = psql(`
      insert into public.races (event_id, name, scheduled_start_ms, lap_count)
      values ('${eventId}', 'Fixture wave', ${waveStartMs}, 24)
      returning id;
    `);
    otherWaveId = psql(`
      insert into public.races (event_id, name, scheduled_start_ms, lap_count)
      values ('${eventId}', 'Later wave', ${waveStartMs + 3_600_000}, 24)
      returning id;
    `);

    expect(psql(`
      select count(*)::text from information_schema.columns
      where table_schema = 'public' and table_name = 'crossings' and column_name = 'device_seq';
    `)).toBe('0');
    psql(`
      insert into public.crossings (
        crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms,
        clock_offset_ms, source, state, device_id, operator_id
      ) values (
        '${legacyCrossingId}', 1, '${randomUUID()}', '${waveId}', 199,
        ${waveStartMs + 500}, ${waveStartMs + 500}, 0, 'manual', 'accepted',
        '${phoneId}', '${actorId}'
      );
    `);
    psql(readFileSync(path.join(repoRoot, 'supabase/migrations', sequenceMigration), 'utf8'));
    psql(readFileSync(path.join(repoRoot, 'supabase/migrations', comparisonMigration), 'utf8'));
    psql(readFileSync(path.join(repoRoot, 'supabase/migrations', sprintMigration), 'utf8'));
  });

  test.afterAll(() => {
    if (containerId) docker(['stop', containerId]);
  });

  test('a sprint disposition appends a correction and a later bib assignment clears it @smoke', () => {
    const crossingId = randomUUID();
    const time = waveStartMs + 500;
    const insert = (version: number, sprint: boolean, bib: number | null = null, source = 'manual') => `
      insert into public.crossings (
        crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms,
        clock_offset_ms, source, state, device_id, operator_id, unresolved_sprint
      ) values (
        '${crossingId}', ${version}, '${randomUUID()}', '${waveId}', ${bib}, ${time + version}, ${time},
        0, '${source}', 'accepted', '${phoneId}', '${actorId}', ${sprint}
      )
    `;
    const rejected = (statement: string) => `pg_temp.rejected($stmt$${statement}$stmt$)`;
    const observed = JSON.parse(psql(`
      begin;
      ${rejectedFunction}
      create temporary table invalid_sprints as select
        ${rejected(insert(1, true))} as original,
        ${rejected(insert(2, true, 101))} as with_bib,
        ${rejected(insert(2, true, null, 'cv'))} as camera;
      ${insert(1, false)};
      ${insert(2, true)};
      ${insert(3, false, 101)};
      select json_build_object(
        'legacy', (select unresolved_sprint from public.crossings where crossing_id = '${legacyCrossingId}'),
        'rejections', (select row_to_json(invalid_sprints) from invalid_sprints),
        'versions', (
          select json_agg(json_build_array(version, bib, unresolved_sprint, crossed_at_ms) order by version)
          from public.crossings where crossing_id = '${crossingId}'
        )
      )::text;
      rollback;
    `));

    const invalid = { sqlstate: '23514', constraint: 'crossings_unresolved_sprint_correction' };
    expect(observed).toEqual({
      legacy: false,
      rejections: { original: invalid, with_bib: invalid, camera: invalid },
      versions: [[1, null, false, time], [2, null, true, time], [3, 101, false, time]],
    });
  });

  test('a sprint flag is rejected on a deleted or not-accepted correction', () => {
    const crossingId = randomUUID();
    const time = waveStartMs + 700;
    const correction = (state: string, deleted: boolean) => `
      insert into public.crossings (
        crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms,
        clock_offset_ms, source, state, device_id, operator_id, deleted, unresolved_sprint
      ) values (
        '${crossingId}', 2, '${randomUUID()}', '${waveId}', null, ${time + 2}, ${time},
        0, 'manual', '${state}', '${phoneId}', '${actorId}', ${deleted}, true
      )
    `;
    const rejected = (statement: string) => `pg_temp.rejected($stmt$${statement}$stmt$)`;
    const observed = JSON.parse(psql(`
      begin;
      ${rejectedFunction}
      select json_build_object(
        'proposed', ${rejected(correction('proposed', false))},
        'rejected', ${rejected(correction('rejected', false))},
        'deleted', ${rejected(correction('accepted', true))},
        'stored', (select count(*) from public.crossings where crossing_id = '${crossingId}')
      )::text;
      rollback;
    `));

    const invalid = { sqlstate: '23514', constraint: 'crossings_unresolved_sprint_correction' };
    expect(observed).toEqual({ proposed: invalid, rejected: invalid, deleted: invalid, stored: 0 });
  });

  test('a finish report counts only that device and wave through the reported sequence @smoke', () => {
    const originalId = randomUUID();
    const laterId = randomUUID();
    const blankId = randomUUID();
    const cameraId = randomUUID();
    const otherDeviceId = randomUUID();
    const otherWaveCrossingId = randomUUID();
    const reportId = randomUUID();
    finishReportId = reportId;

    const observed = JSON.parse(psql(`
      ${crossingInsert({
        crossingId: originalId, version: 1, raceId: waveId, deviceId: phoneId, bib: 101,
        capturedAtMs: waveStartMs + 1000, crossedAtMs: waveStartMs + 1000, source: 'manual', deviceSeq: '1',
      })};
      ${crossingInsert({
        crossingId: laterId, version: 1, raceId: waveId, deviceId: phoneId, bib: 102,
        capturedAtMs: waveStartMs + 2000, crossedAtMs: waveStartMs + 2000, source: 'manual', deviceSeq: '3',
      })};
      ${crossingInsert({
        crossingId: blankId, version: 1, raceId: waveId, deviceId: phoneId, bib: 105,
        capturedAtMs: waveStartMs + 3500, crossedAtMs: waveStartMs + 3500, source: 'manual', deviceSeq: 'null',
      })};
      ${crossingInsert({
        crossingId: cameraId, version: 1, raceId: waveId, deviceId: phoneId, bib: 106,
        capturedAtMs: waveStartMs + 3800, crossedAtMs: waveStartMs + 3800, source: 'cv', deviceSeq: 'null',
      })};
      ${crossingInsert({
        crossingId: otherDeviceId, version: 1, raceId: waveId, deviceId: otherPhoneId, bib: 103,
        capturedAtMs: waveStartMs + 3000, crossedAtMs: waveStartMs + 3000, source: 'manual', deviceSeq: '1',
      })};
      ${crossingInsert({
        crossingId: otherWaveCrossingId, version: 1, raceId: otherWaveId, deviceId: phoneId, bib: 101,
        capturedAtMs: waveStartMs + 3_601_000, crossedAtMs: waveStartMs + 3_601_000, source: 'manual', deviceSeq: '1',
      })};
      ${crossingInsert({
        crossingId: originalId, version: 2, raceId: waveId, deviceId: phoneId, bib: 104,
        capturedAtMs: waveStartMs + 4000, crossedAtMs: waveStartMs + 1000, source: 'manual', deviceSeq: 'null',
      })};
      insert into public.race_devices (race_id, device_id, role, active_from_ms)
      values ('${waveId}', '${phoneId}', 'primary', ${waveStartMs});
      insert into public.device_wave_events (
        client_id, race_id, device_id, kind, crossing_count, last_seq, captured_at_ms, source, entered_by
      ) values ('${reportId}', '${waveId}', '${phoneId}', 'end', 2, 2, ${waveStartMs + 5000}, 'device', '${actorId}');

      select json_build_object(
        'column', (
          select json_build_object('type', data_type, 'nullable', is_nullable, 'default', column_default)
          from information_schema.columns
          where table_schema = 'public' and table_name = 'crossings' and column_name = 'device_seq'
        ),
        'legacySequence', (
          select device_seq from public.crossings where crossing_id = '${legacyCrossingId}' and version = 1
        ),
        'originalSequence', (
          select device_seq from public.crossings where crossing_id = '${originalId}' and version = 1
        ),
        'correctionSequence', (
          select device_seq from public.crossings where crossing_id = '${originalId}' and version = 2
        ),
        'phoneSequences', (
          select coalesce(json_agg(device_seq order by device_seq), '[]'::json)
          from public.crossings
          where race_id = '${waveId}' and device_id = '${phoneId}' and version = 1 and device_seq is not null
        ),
        'blankManualOriginals', (
          select count(*) from public.crossings
          where race_id = '${waveId}' and device_id = '${phoneId}'
            and version = 1 and source = 'manual' and device_seq is null
        ),
        'cameraWithoutSequence', (
          select count(*) from public.crossings
          where crossing_id = '${cameraId}' and version = 1 and source = 'cv' and device_seq is null
        ),
        'coveredThroughReportedSequence', (
          select count(*) from public.crossings
          where race_id = '${waveId}' and device_id = '${phoneId}' and device_seq <= 2
        ),
        'reportComparison', (
          select row_to_json(comparison) from public.compare_device_finish_report('${reportId}') as comparison
        ),
        'coveredThroughLaterSequence', (
          select count(*) from public.crossings
          where race_id = '${waveId}' and device_id = '${phoneId}' and device_seq <= 3
        ),
        'otherDeviceCovered', (
          select count(*) from public.crossings
          where race_id = '${waveId}' and device_id = '${otherPhoneId}' and device_seq <= 2
        ),
        'otherWaveCovered', (
          select count(*) from public.crossings
          where race_id = '${otherWaveId}' and device_id = '${phoneId}' and device_seq <= 2
        ),
        'correctionsWithSequence', (
          select count(*) from public.crossings where version > 1 and device_seq is not null
        )
      )::text;
    `));

    expect(observed).toEqual({
      column: { type: 'bigint', nullable: 'YES', default: null },
      legacySequence: null,
      originalSequence: 1,
      correctionSequence: null,
      phoneSequences: [1, 3],
      blankManualOriginals: 2,
      cameraWithoutSequence: 1,
      coveredThroughReportedSequence: 1,
      reportComparison: { reported_count: 2, stored_count: 1, counts_match: false },
      coveredThroughLaterSequence: 2,
      otherDeviceCovered: 1,
      otherWaveCovered: 1,
      correctionsWithSequence: 0,
    });
  });

  test('a synced capture matches the device finish report, and other reports stay out @smoke', () => {
    const lateId = randomUUID();
    const zeroReportId = randomUUID();
    const paperId = randomUUID();
    const resumeId = randomUUID();
    const unknownId = randomUUID();

    const observed = JSON.parse(psql(`
      insert into public.race_devices (race_id, device_id, role, active_from_ms)
      values ('${waveId}', '${phoneId}', 'primary', ${waveStartMs})
      on conflict (race_id, device_id) do nothing;
      insert into public.device_wave_events (
        client_id, race_id, device_id, kind, crossing_count, last_seq, captured_at_ms, source, entered_by
      ) values
        ('${zeroReportId}', '${waveId}', '${phoneId}', 'end', 0, 0, ${waveStartMs + 9100}, 'device', '${actorId}'),
        ('${paperId}', '${waveId}', '${phoneId}', 'end', 2, null, ${waveStartMs + 9200}, 'paper', '${actorId}'),
        ('${resumeId}', '${waveId}', '${phoneId}', 'resume', null, null, ${waveStartMs + 9300}, 'device', '${actorId}');
      ${crossingInsert({
        crossingId: lateId, version: 1, raceId: waveId, deviceId: phoneId, bib: 114,
        capturedAtMs: waveStartMs + 1500, crossedAtMs: waveStartMs + 1500, source: 'manual', deviceSeq: '2',
      })};

      select json_build_object(
        'afterLateCapture', (
          select row_to_json(comparison)
          from public.compare_device_finish_report('${finishReportId}') as comparison
        ),
        'zeroReport', (
          select row_to_json(comparison)
          from public.compare_device_finish_report('${zeroReportId}') as comparison
        ),
        'paperReport', (
          select row_to_json(comparison)
          from public.compare_device_finish_report('${paperId}') as comparison
        ),
        'resumeReport', (
          select row_to_json(comparison)
          from public.compare_device_finish_report('${resumeId}') as comparison
        ),
        'unknownReport', (
          select row_to_json(comparison)
          from public.compare_device_finish_report('${unknownId}') as comparison
        ),
        'apiExecute', (
          select count(*)
          from (values ('public'), ('anon'), ('authenticated'), ('service_role')) as roles(role_name)
          where has_function_privilege(role_name, 'public.compare_device_finish_report(uuid)', 'execute')
        )
      )::text;
    `));

    expect(observed.afterLateCapture).toEqual({ reported_count: 2, stored_count: 2, counts_match: true });
    expect(observed.zeroReport).toEqual({ reported_count: 0, stored_count: 0, counts_match: true });
    expect(observed.paperReport).toBeNull();
    expect(observed.resumeReport).toBeNull();
    expect(observed.unknownReport).toBeNull();
    expect(observed.apiExecute).toBe(0);
  });

  test('duplicate, corrected, non-positive, and non-manual sequences are rejected', () => {
    const sequencedId = randomUUID();
    const attempt = (statement: string) => `pg_temp.rejected($stmt$\n${statement}\n$stmt$)`;
    const at = waveStartMs + 8000;

    const observed = JSON.parse(psql(`
      ${rejectedFunction}
      ${crossingInsert({
        crossingId: sequencedId, version: 1, raceId: waveId, deviceId: phoneId, bib: 107,
        capturedAtMs: at, crossedAtMs: at, source: 'manual', deviceSeq: '8',
      })};

      select json_build_object(
        'duplicate', ${attempt(crossingInsert({
          crossingId: randomUUID(), version: 1, raceId: waveId, deviceId: phoneId, bib: 108,
          capturedAtMs: at + 1, crossedAtMs: at + 1, source: 'manual', deviceSeq: '8',
        }))},
        'correction', ${attempt(crossingInsert({
          crossingId: sequencedId, version: 2, raceId: waveId, deviceId: phoneId, bib: 109,
          capturedAtMs: at + 2, crossedAtMs: at, source: 'manual', deviceSeq: '9',
        }))},
        'zero', ${attempt(crossingInsert({
          crossingId: randomUUID(), version: 1, raceId: waveId, deviceId: phoneId, bib: 110,
          capturedAtMs: at + 3, crossedAtMs: at + 3, source: 'manual', deviceSeq: '0',
        }))},
        'negative', ${attempt(crossingInsert({
          crossingId: randomUUID(), version: 1, raceId: waveId, deviceId: phoneId, bib: 111,
          capturedAtMs: at + 4, crossedAtMs: at + 4, source: 'manual', deviceSeq: '-1',
        }))},
        'camera', ${attempt(crossingInsert({
          crossingId: randomUUID(), version: 1, raceId: waveId, deviceId: phoneId, bib: 112,
          capturedAtMs: at + 5, crossedAtMs: at + 5, source: 'cv', deviceSeq: '2',
        }))},
        'chip', ${attempt(crossingInsert({
          crossingId: randomUUID(), version: 1, raceId: waveId, deviceId: phoneId, bib: 113,
          capturedAtMs: at + 6, crossedAtMs: at + 6, source: 'chip', deviceSeq: '2',
        }))},
        'storedSequence', (
          select count(*) from public.crossings
          where race_id = '${waveId}' and device_id = '${phoneId}' and device_seq = 8
        ),
        'correctionVersions', (
          select count(*) from public.crossings where crossing_id = '${sequencedId}' and version > 1
        ),
        'nonPositiveStored', (select count(*) from public.crossings where device_seq <= 0),
        'nonManualStored', (
          select count(*) from public.crossings where device_seq is not null and source <> 'manual'
        ),
        'sequenceCheck', (
          select pg_get_constraintdef(oid) from pg_constraint
          where conname = 'crossings_device_sequence_original_only'
        ),
        'sequenceIndex', (
          select indexdef from pg_indexes
          where schemaname = 'public' and indexname = 'crossings_device_sequence_idx'
        )
      )::text;
    `));

    expect(observed.duplicate).toEqual({ sqlstate: '23505', constraint: 'crossings_device_sequence_idx' });
    expect(observed.correction).toEqual({
      sqlstate: '23514',
      constraint: 'crossings_device_sequence_original_only',
    });
    expect(observed.zero).toEqual({ sqlstate: '23514', constraint: 'crossings_device_sequence_original_only' });
    expect(observed.negative).toEqual({ sqlstate: '23514', constraint: 'crossings_device_sequence_original_only' });
    expect(observed.camera).toEqual({ sqlstate: '23514', constraint: 'crossings_device_sequence_original_only' });
    expect(observed.chip).toEqual({ sqlstate: '23514', constraint: 'crossings_device_sequence_original_only' });
    expect(observed.storedSequence).toBe(1);
    expect(observed.correctionVersions).toBe(0);
    expect(observed.nonPositiveStored).toBe(0);
    expect(observed.nonManualStored).toBe(0);
    expect(observed.sequenceCheck).toContain('device_seq IS NULL');
    expect(observed.sequenceCheck).toContain('device_seq > 0');
    expect(observed.sequenceCheck).toContain('version = 1');
    expect(observed.sequenceCheck).toContain("source = 'manual'");
    expect(observed.sequenceIndex).toContain('UNIQUE');
    expect(observed.sequenceIndex).toContain('(race_id, device_id, device_seq)');
    expect(observed.sequenceIndex).toContain('device_seq IS NOT NULL');
  });
});
