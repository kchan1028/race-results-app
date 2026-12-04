// @covers supabase/migrations/20261204135500_official_result_loads.sql
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { expect, test } from '@playwright/test';

const repoRoot = process.cwd();
const waveStartMs = 1_901_808_000_000;
const officialStatuses = ['OK', 'PULLED', 'OTL', 'DNF', 'DNS', 'DQ'] as const;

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

type CommandResult = {
  status: number | null;
  stdout: string;
  stderr: string;
};

type OfficialRow = {
  bib: number;
  status: string;
  place: number | null;
  laps_down: number | null;
  elapsed_ms: number | null;
  finish: string | null;
  group_elapsed_ms: number | null;
  place_changed_after_protest: boolean | null;
};

let containerId = '';
let officialId = '';
let eventId = '';
let waveId = '';
let editWaveId = '';
let bareWaveId = '';
let earlyEntryId = '';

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

function scoringRow(fields: { bib: number; status: string } & Partial<OfficialRow>): OfficialRow {
  return {
    bib: fields.bib,
    status: fields.status,
    place: fields.place ?? null,
    laps_down: fields.laps_down ?? null,
    elapsed_ms: fields.elapsed_ms ?? null,
    finish: fields.finish ?? null,
    group_elapsed_ms: fields.group_elapsed_ms ?? null,
    place_changed_after_protest: fields.place_changed_after_protest ?? null,
  };
}

function snapshotInsert(raceId: string, seq: number, createdAfterOfficialLoad = true) {
  return `
    insert into public.result_snapshots (
      race_id, seq, frozen_by, engine_version, gun_time_version, crossings_watermark,
      rulings_watermark, created_after_official_load, device_evidence
    ) values (
      '${raceId}', ${seq}, '${officialId}', 'fixture-engine', 1, '{}', '{}',
      ${createdAfterOfficialLoad ? 'true' : 'false'}, '[]'
    )
  `;
}

function loadInsert(raceId: string, seq: number, snapshotSeq: number, rows: unknown, extras?: {
  requestId?: string;
  loadedAtMs?: number;
}) {
  const columns = ['race_id', 'seq', 'snapshot_seq', 'loaded_by', 'rows'];
  const values = [
    `'${raceId}'`,
    String(seq),
    String(snapshotSeq),
    `'${officialId}'`,
    `'${JSON.stringify(rows)}'::jsonb`,
  ];
  if (extras?.requestId) {
    columns.push('request_id');
    values.push(`'${extras.requestId}'`);
  }
  if (extras?.loadedAtMs !== undefined) {
    columns.push('loaded_at_ms');
    values.push(String(extras.loadedAtMs));
  }
  return `insert into public.official_result_loads (${columns.join(', ')}) values (${values.join(', ')})`;
}

test.describe('official result loads', () => {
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
    const clubId = psql(`insert into public.organizations (name) values ('Fixture Club') returning id;`);
    eventId = psql(`
      insert into public.events (organization_id, name, event_date, venue, timezone, discipline)
      values ('${clubId}', 'Fixture Streets', '2030-04-07', 'Fixture Park', 'America/Los_Angeles', 'criterium')
      returning id;
    `);
    const wave = (name: string, startMs: number) => psql(`
      insert into public.races (event_id, name, scheduled_start_ms, lap_count)
      values ('${eventId}', '${name}', ${startMs}, 24)
      returning id;
    `);
    waveId = wave('Fixture wave', waveStartMs);
    editWaveId = wave('Edited wave', waveStartMs + 3_600_000);
    bareWaveId = wave('Bare wave', waveStartMs + 7_200_000);

    const category = (raceId: string) => psql(`
      insert into public.categories (race_id, name) values ('${raceId}', 'A') returning id;
    `);
    const waveCategoryId = category(waveId);
    const editCategoryId = category(editWaveId);
    const bareCategoryId = category(bareWaveId);

    const rider = (name: string) => psql(`insert into public.riders (name) values ('${name}') returning id;`);
    const earlyRiderId = rider('Early Rider');
    const lateRiderId = rider('Late Rider');
    const editedRiderId = rider('Edited Rider');
    const bareRiderId = rider('Bare Rider');

    psql(`
      insert into public.entries (event_id, race_id, category_id, rider_id, bib)
      values ('${eventId}', '${waveId}', '${waveCategoryId}', '${lateRiderId}', 12)
      returning id;
    `);
    earlyEntryId = psql(`
      insert into public.entries (event_id, race_id, category_id, rider_id, bib, team)
      values ('${eventId}', '${waveId}', '${waveCategoryId}', '${earlyRiderId}', 101, 'Fixture Team')
      returning id;
    `);
    psql(`
      insert into public.entries (event_id, race_id, category_id, rider_id, bib)
      values ('${eventId}', '${editWaveId}', '${editCategoryId}', '${editedRiderId}', 55)
      returning id;
    `);
    psql(`
      insert into public.entries (event_id, race_id, category_id, rider_id, bib)
      values ('${eventId}', '${bareWaveId}', '${bareCategoryId}', '${bareRiderId}', 7)
      returning id;
    `);
    for (const raceId of [waveId, editWaveId, bareWaveId]) {
      psql(`
        insert into public.race_starts (race_id, version, gun_ms, source, entered_by)
        values ('${raceId}', 1, ${waveStartMs}, 'radio', '${officialId}');
      `);
    }
    // The caller asks to mark these freezes as post-load. No load exists yet, so the database clears that flag.
    psql(`${snapshotInsert(waveId, 1)};`);
    psql(`${snapshotInsert(editWaveId, 1)};`);
  });

  test.afterAll(() => {
    if (containerId) docker(['stop', containerId]);
  });

  test('an official load keeps the frozen roster scoring fields and drops other source fields @smoke', () => {
    const firstLoad = [
      scoringRow({ bib: 12, status: 'DNF' }),
      scoringRow({
        bib: 101,
        status: 'OK',
        place: 1,
        laps_down: 0,
        elapsed_ms: 3_600_000,
        finish: 'solo',
        group_elapsed_ms: 3_600_000,
        place_changed_after_protest: false,
      }),
    ];
    const secondLoad = [
      scoringRow({
        bib: 12,
        status: 'OK',
        place: 2,
        laps_down: 1,
        elapsed_ms: 3_700_000,
        finish: 'bunch',
        group_elapsed_ms: 3_601_000,
        place_changed_after_protest: true,
      }),
      scoringRow({
        bib: 101,
        status: 'OK',
        place: 1,
        finish: 'bunch',
        group_elapsed_ms: 3_601_000,
        place_changed_after_protest: false,
      }),
    ];
    const attempt = (statement: string) => `pg_temp.rejected($stmt$${statement}$stmt$)`;
    const beforeMs = Number(psql(`select floor(extract(epoch from clock_timestamp()) * 1000)::bigint;`));
    const observed = JSON.parse(psql(`
      ${rejectedFunction}
      ${loadInsert(waveId, 1, 1, [
        {
          bib: 101,
          status: 'OK',
          place: 1,
          laps_down: 0,
          elapsed_ms: 3_600_000,
          finish: 'solo',
          group_elapsed_ms: 3_600_000,
          place_changed_after_protest: false,
          name: 'Early Rider',
          email: 'early@example.com',
          team: 'Fixture Team',
        },
        { bib: 12, status: 'DNF', name: 'Late Rider', email: 'late@example.com' },
      ])};
      update public.entries set bib = 303 where id = '${earlyEntryId}';
      ${loadInsert(waveId, 2, 1, [
        {
          bib: 101,
          status: 'OK',
          place: 1,
          finish: 'bunch',
          group_elapsed_ms: 3_601_000,
          place_changed_after_protest: false,
          name: 'Early Rider',
        },
        {
          bib: 12,
          status: 'OK',
          place: 2,
          laps_down: 1,
          elapsed_ms: 3_700_000,
          finish: 'bunch',
          group_elapsed_ms: 3_601_000,
          place_changed_after_protest: true,
          name: 'Late Rider',
        },
      ])};
      ${snapshotInsert(waveId, 2, false)};
      update public.races set preselected_for_shadow = true where id = '${waveId}';
      select json_build_object(
        'flagBeforeLoad', (
          select created_after_official_load from public.result_snapshots
          where race_id = '${waveId}' and seq = 1
        ),
        'first', (select rows from public.official_result_loads where race_id = '${waveId}' and seq = 1),
        'second', (select rows from public.official_result_loads where race_id = '${waveId}' and seq = 2),
        'snapshotSeqs', (
          select json_agg(snapshot_seq order by seq)
          from public.official_result_loads where race_id = '${waveId}'
        ),
        'requestIds', (
          select json_agg(request_id order by seq)
          from public.official_result_loads where race_id = '${waveId}'
        ),
        'loadedAt', (
          select loaded_at_ms from public.official_result_loads where race_id = '${waveId}' and seq = 1
        ),
        'flagAfterLoad', (
          select created_after_official_load from public.result_snapshots
          where race_id = '${waveId}' and seq = 2
        ),
        'laterSnapshot', ${attempt(loadInsert(waveId, 3, 2, [{ bib: 303, status: 'OK', place: 1 }]))},
        'liveBib', ${attempt(loadInsert(waveId, 3, 1, [{ bib: 303, status: 'OK', place: 1 }]))},
        'preselected', (select preselected_for_shadow from public.races where id = '${waveId}'),
        'firstAfter', (select rows from public.official_result_loads where race_id = '${waveId}' and seq = 1)
      )::text;
    `));
    const afterMs = Number(psql(`select floor(extract(epoch from clock_timestamp()) * 1000)::bigint;`));

    expect(observed.flagBeforeLoad).toBe(false);
    expect(observed.first).toEqual(firstLoad);
    expect(observed.firstAfter).toEqual(firstLoad);
    expect(observed.second).toEqual(secondLoad);
    expect(observed.snapshotSeqs).toEqual([1, 1]);
    expect(observed.requestIds).toHaveLength(2);
    expect(new Set(observed.requestIds).size).toBe(2);
    for (const requestId of observed.requestIds) {
      expect(requestId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    }
    expect(observed.loadedAt).toBeGreaterThanOrEqual(beforeMs);
    expect(observed.loadedAt).toBeLessThanOrEqual(afterMs);
    expect(observed.flagAfterLoad).toBe(true);
    expect(observed.laterSnapshot).toBe('23514');
    expect(observed.liveBib).toBe('23514');
    expect(observed.preselected).toBe(true);
    expect(psql(`select preselected_for_shadow from public.races where id = '${editWaveId}';`)).toBe('f');
  });

  test('a load is refused before a pre-import snapshot or when a row is not a roster result', () => {
    const requestId = randomUUID();
    const attempt = (statement: string) => `pg_temp.rejected($stmt$${statement}$stmt$)`;
    const statusLoads = officialStatuses.map((status, index) => loadInsert(
      editWaveId,
      index + 1,
      1,
      [{ bib: 55, status, name: 'Edited Rider', email: 'edited@example.com' }],
      index === 0 ? { requestId } : undefined,
    ).concat(';'));
    const observed = JSON.parse(psql(`
      ${rejectedFunction}
      update public.entries set bib = 56 where race_id = '${editWaveId}';
      select json_build_object(
        'clearedFlag', (
          select created_after_official_load from public.result_snapshots
          where race_id = '${editWaveId}' and seq = 1
        ),
        'beforeFreeze', ${attempt(loadInsert(bareWaveId, 1, 1, [{ bib: 7, status: 'OK', place: 1 }]))},
        'liveBib', ${attempt(loadInsert(editWaveId, 1, 1, [{ bib: 56, status: 'OK' }]))},
        'otherWaveBib', ${attempt(loadInsert(editWaveId, 1, 1, [{ bib: 12, status: 'OK' }]))},
        'duplicateBibs', ${attempt(loadInsert(editWaveId, 1, 1, [
          { bib: 55, status: 'OK' },
          { bib: 55, status: 'DNF' },
        ]))},
        'missingBib', ${attempt(loadInsert(editWaveId, 1, 1, [{ status: 'OK', place: 1 }]))},
        'badStatus', ${attempt(loadInsert(editWaveId, 1, 1, [{ bib: 55, status: 'ok' }]))},
        'placeZero', ${attempt(loadInsert(editWaveId, 1, 1, [{ bib: 55, status: 'OK', place: 0 }]))},
        'negativeLaps', ${attempt(loadInsert(editWaveId, 1, 1, [{ bib: 55, status: 'OK', laps_down: -1 }]))},
        'negativeElapsed', ${attempt(loadInsert(editWaveId, 1, 1, [{ bib: 55, status: 'OK', elapsed_ms: -1 }]))},
        'negativeGroup', ${attempt(loadInsert(editWaveId, 1, 1, [{ bib: 55, status: 'OK', group_elapsed_ms: -1 }]))},
        'badFinish', ${attempt(loadInsert(editWaveId, 1, 1, [{ bib: 55, status: 'OK', finish: 'SOLO' }]))},
        'emptyRows', ${attempt(loadInsert(editWaveId, 1, 1, []))},
        'objectRows', ${attempt(`insert into public.official_result_loads (race_id, seq, snapshot_seq, loaded_by, rows) values ('${editWaveId}', 1, 1, '${officialId}', '{}'::jsonb)`)},
        'seqZero', ${attempt(loadInsert(editWaveId, 0, 1, [{ bib: 55, status: 'OK' }]))},
        'negativeLoadedAt', ${attempt(loadInsert(editWaveId, 1, 1, [{ bib: 55, status: 'OK' }], { loadedAtMs: -1 }))},
        'unknownSnapshot', ${attempt(loadInsert(editWaveId, 1, 9, [{ bib: 55, status: 'OK' }]))},
        'nullPreselected', ${attempt(`update public.races set preselected_for_shadow = null where id = '${editWaveId}'`)}
      )::text;
    `));
    expect(observed).toEqual({
      clearedFlag: false,
      beforeFreeze: '23514',
      liveBib: '23514',
      otherWaveBib: '23514',
      duplicateBibs: '23514',
      missingBib: '23514',
      badStatus: '23514',
      placeZero: '23514',
      negativeLaps: '23514',
      negativeElapsed: '23514',
      negativeGroup: '23514',
      badFinish: '23514',
      emptyRows: '23514',
      objectRows: '23514',
      seqZero: '23514',
      negativeLoadedAt: '23514',
      unknownSnapshot: '23514',
      nullPreselected: '23502',
    });

    const stored = JSON.parse(psql(`
      ${rejectedFunction}
      ${statusLoads.join('\n')}
      select json_build_object(
        'rows', (
          select json_agg(rows order by seq)
          from public.official_result_loads where race_id = '${editWaveId}'
        ),
        'duplicateSeq', ${attempt(loadInsert(editWaveId, 1, 1, [{ bib: 55, status: 'DQ' }]))},
        'duplicateRequest', ${attempt(loadInsert(editWaveId, 7, 1, [{ bib: 55, status: 'DQ' }], { requestId }))},
        'bareCount', (select count(*) from public.official_result_loads where race_id = '${bareWaveId}'),
        'stillPreselected', (select preselected_for_shadow from public.races where id = '${editWaveId}')
      )::text;
    `));

    expect(stored.rows).toEqual(officialStatuses.map((status) => [scoringRow({ bib: 55, status })]));
    expect(stored.duplicateSeq).toBe('23505');
    expect(stored.duplicateRequest).toBe('23505');
    expect(stored.bareCount).toBe(0);
    expect(stored.stillPreselected).toBe(false);
    expect(psql(`
      select count(*) from public.official_result_loads
      where race_id = '${editWaveId}' and rows::text like '%name%';
    `)).toBe('0');
  });

  test('official result loads are append-only and hidden from API roles @smoke', () => {
    const attempt = (statement: string) => `pg_temp.rejected($stmt$${statement}$stmt$)`;
    const before = psql(`
      select rows::text from public.official_result_loads where race_id = '${waveId}' and seq = 1;
    `);
    const observed = JSON.parse(psql(`
      ${rejectedFunction}
      select json_build_object(
        'update', ${attempt(`update public.official_result_loads set rows = '[{"bib":12,"status":"DQ"}]'::jsonb`)},
        'delete', ${attempt('delete from public.official_result_loads')},
        'rowSecurity', (
          select relrowsecurity from pg_class where oid = 'public.official_result_loads'::regclass
        ),
        'apiTableGrants', (
          select count(*)
          from (values ('public'), ('anon'), ('authenticated'), ('service_role')) as roles(role_name)
          cross join (values
            ('select'), ('insert'), ('update'), ('delete'), ('truncate'), ('references'), ('trigger')
          ) as privileges(privilege)
          where has_table_privilege(role_name, 'public.official_result_loads', privilege)
        ),
        'apiFunctionExecute', (
          select count(*)
          from (values ('public'), ('anon'), ('authenticated'), ('service_role')) as roles(role_name)
          cross join (values
            ('timing_private.normalize_official_rows(jsonb)'),
            ('timing_private.check_official_result_load()'),
            ('timing_private.reject_official_result_mutation()'),
            ('timing_private.mark_snapshot_official_load()')
          ) as functions(signature)
          where has_function_privilege(role_name, signature, 'execute')
        ),
        'kept', (
          select rows::text from public.official_result_loads where race_id = '${waveId}' and seq = 1
        )
      )::text;
    `));

    expect(observed.update).toBe('55000');
    expect(observed.delete).toBe('55000');
    expect(observed.rowSecurity).toBe(true);
    expect(observed.apiTableGrants).toBe(0);
    expect(observed.apiFunctionExecute).toBe(0);
    expect(observed.kept).toBe(before);
    // Truncate conflicts with an open read of the same table, so it has to be its own statement.
    expect(psql(`
      ${rejectedFunction}
      select pg_temp.rejected('truncate public.official_result_loads');
    `)).toBe('55000');
    expect(psql(`
      select rows::text from public.official_result_loads where race_id = '${waveId}' and seq = 1;
    `)).toBe(before);
  });

  test('a load marks later snapshots on that wave only', () => {
    const sharedRequestId = psql(`
      select request_id from public.official_result_loads where race_id = '${waveId}' and seq = 1;
    `);
    const waveRowsBefore = psql(`
      select rows::text from public.official_result_loads where race_id = '${waveId}' and seq = 1;
    `);
    const attempt = (statement: string) => `pg_temp.rejected($stmt$${statement}$stmt$)`;
    const observed = JSON.parse(psql(`
      ${rejectedFunction}
      ${snapshotInsert(bareWaveId, 1)};
      ${snapshotInsert(waveId, 3, false)};
      select json_build_object(
        'bareFlag', (
          select created_after_official_load from public.result_snapshots
          where race_id = '${bareWaveId}' and seq = 1
        ),
        'loadedWaveFlag', (
          select created_after_official_load from public.result_snapshots
          where race_id = '${waveId}' and seq = 3
        ),
        'missingStatus', ${attempt(loadInsert(bareWaveId, 1, 1, [{ bib: 7 }]))},
        'postLoadSnapshot', ${attempt(loadInsert(waveId, 4, 3, [{ bib: 12, status: 'OK', place: 1 }]))},
        'reusedRequest', ${attempt(loadInsert(
          bareWaveId,
          1,
          1,
          [{ bib: 7, status: 'DNS', name: 'Bare Rider', email: 'bare@example.com' }],
          { requestId: sharedRequestId },
        ))}
      )::text;
    `));

    expect(observed.bareFlag).toBe(false);
    expect(observed.loadedWaveFlag).toBe(true);
    expect(observed.missingStatus).toBe('23514');
    expect(observed.postLoadSnapshot).toBe('23514');
    expect(observed.reusedRequest).toBe('accepted');

    const stored = JSON.parse(psql(`
      select json_build_object(
        'bareFlag', (
          select created_after_official_load from public.result_snapshots
          where race_id = '${bareWaveId}' and seq = 1
        ),
        'bareRows', (select rows from public.official_result_loads where race_id = '${bareWaveId}' and seq = 1),
        'bareRequest', (select request_id from public.official_result_loads where race_id = '${bareWaveId}' and seq = 1),
        'waveRows', (select rows::text from public.official_result_loads where race_id = '${waveId}' and seq = 1),
        'waveLoads', (select count(*) from public.official_result_loads where race_id = '${waveId}'),
        'wavePreselected', (select preselected_for_shadow from public.races where id = '${waveId}'),
        'barePreselected', (select preselected_for_shadow from public.races where id = '${bareWaveId}')
      )::text;
    `));
    expect(stored.bareFlag).toBe(false);
    expect(stored.bareRows).toEqual([scoringRow({ bib: 7, status: 'DNS' })]);
    expect(stored.bareRequest).toBe(sharedRequestId);
    expect(stored.waveRows).toBe(waveRowsBefore);
    expect(stored.waveLoads).toBe(2);
    expect(stored.wavePreselected).toBe(true);
    expect(stored.barePreselected).toBe(false);

    // Cascade reaches the append-only trigger now that loads reference snapshots.
    expect(psql(`
      ${rejectedFunction}
      select pg_temp.rejected('truncate public.result_snapshots cascade');
    `)).toBe('55000');
    expect(psql(`
      select rows::text from public.official_result_loads where race_id = '${waveId}' and seq = 1;
    `)).toBe(waveRowsBefore);
    expect(JSON.parse(psql(`
      select rows::text from public.official_result_loads where race_id = '${bareWaveId}' and seq = 1;
    `))).toEqual([scoringRow({ bib: 7, status: 'DNS' })]);
  });
});
