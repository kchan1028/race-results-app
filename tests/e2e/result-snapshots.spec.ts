// @covers supabase/migrations/20261204134000_result_snapshots.sql
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { expect, test } from '@playwright/test';

const repoRoot = process.cwd();
const waveStartMs = 1_901_808_000_000;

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

type RosterEntry = {
  entry_id: string;
  rider_id: string;
  category_id: string;
  bib: number;
};

let containerId = '';
let officialId = '';
let eventId = '';
let waveId = '';
let otherWaveId = '';
let emptyWaveId = '';
let earlyCategoryId = '';
let laterCategoryId = '';
let earlyRiderId = '';
let lateRiderId = '';
let addedRiderId = '';
let earlyEntryId = '';
let lateEntryId = '';
let waveConfirmationId = '';
let otherConfirmationId = '';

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

function roster(entryId: string, riderId: string, categoryId: string, bib: number): RosterEntry {
  return { entry_id: entryId, rider_id: riderId, category_id: categoryId, bib };
}

function snapshotInsert(raceId: string, seq: number, extras?: {
  roster?: string;
  confirmationId?: string;
  gunVersion?: number;
  engine?: string;
  watermark?: string;
  rulings?: string;
  deviceEvidence?: string;
  officialLoad?: boolean;
  frozenAtMs?: number;
}) {
  const columns = [
    'race_id', 'seq', 'frozen_by', 'engine_version', 'gun_time_version',
    'crossings_watermark', 'rulings_watermark', 'created_after_official_load', 'device_evidence',
  ];
  const values = [
    `'${raceId}'`,
    String(seq),
    `'${officialId}'`,
    `'${extras?.engine ?? 'fixture-engine'}'`,
    String(extras?.gunVersion ?? 1),
    `'${extras?.watermark ?? '{}'}'`,
    `'${extras?.rulings ?? '{}'}'`,
    extras?.officialLoad ? 'true' : 'false',
    `'${extras?.deviceEvidence ?? '[]'}'`,
  ];
  if (extras?.frozenAtMs !== undefined) {
    columns.push('frozen_at_ms');
    values.push(String(extras.frozenAtMs));
  }
  if (extras?.roster !== undefined) {
    columns.push('scoring_roster');
    values.push(`'${extras.roster}'::jsonb`);
  }
  if (extras?.confirmationId) {
    columns.push('confirmation_id');
    values.push(`'${extras.confirmationId}'`);
  }
  return `insert into public.result_snapshots (${columns.join(', ')}) values (${values.join(', ')})`;
}

test.describe('frozen result snapshots', () => {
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
    otherWaveId = wave('Later wave', waveStartMs + 3_600_000);
    emptyWaveId = wave('Empty wave', waveStartMs + 7_200_000);

    const category = (raceId: string, name: string) => psql(`
      insert into public.categories (race_id, name) values ('${raceId}', '${name}') returning id;
    `);
    earlyCategoryId = category(waveId, 'A');
    laterCategoryId = category(waveId, 'B');
    const otherCategoryId = category(otherWaveId, 'A');

    const rider = (name: string) => psql(`insert into public.riders (name) values ('${name}') returning id;`);
    earlyRiderId = rider('Early Rider');
    lateRiderId = rider('Late Rider');
    addedRiderId = rider('Added Rider');
    const otherRiderId = rider('Other Wave Rider');

    earlyEntryId = psql(`
      insert into public.entries (event_id, race_id, category_id, rider_id, bib, team)
      values ('${eventId}', '${waveId}', '${earlyCategoryId}', '${earlyRiderId}', 210, 'Fixture Team')
      returning id;
    `);
    lateEntryId = psql(`
      insert into public.entries (event_id, race_id, category_id, rider_id, bib)
      values ('${eventId}', '${waveId}', '${earlyCategoryId}', '${lateRiderId}', 44)
      returning id;
    `);
    psql(`
      insert into public.entries (event_id, race_id, category_id, rider_id, bib)
      values ('${eventId}', '${otherWaveId}', '${otherCategoryId}', '${otherRiderId}', 12)
      returning id;
    `);
    for (const raceId of [waveId, otherWaveId, emptyWaveId]) {
      psql(`
        insert into public.race_starts (race_id, version, gun_ms, source, entered_by)
        values ('${raceId}', 1, ${waveStartMs}, 'radio', '${officialId}');
      `);
    }
    const confirmation = (raceId: string) => psql(`
      insert into public.race_confirmations (race_id, observer_name, confirmed_by, ruling_watermark)
      values ('${raceId}', 'Fixture Observer', '${officialId}', '{}')
      returning id;
    `);
    waveConfirmationId = confirmation(waveId);
    otherConfirmationId = confirmation(otherWaveId);
  });

  test.afterAll(() => {
    if (containerId) docker(['stop', containerId]);
  });

  test('a freeze keeps this wave\'s scoring roster after later roster edits @smoke', () => {
    const forged = JSON.stringify([
      roster(randomUUID(), randomUUID(), randomUUID(), 1),
    ]);
    const original = [
      roster(lateEntryId, lateRiderId, earlyCategoryId, 44),
      roster(earlyEntryId, earlyRiderId, earlyCategoryId, 210),
    ];
    const attempt = (statement: string) => `pg_temp.rejected($stmt$${statement}$stmt$)`;

    psql(`${snapshotInsert(waveId, 1, { roster: forged })};`);
    psql(`
      update public.entries
      set bib = 45, category_id = '${laterCategoryId}'
      where id = '${lateEntryId}';
    `);
    const addedEntryId = psql(`
      insert into public.entries (event_id, race_id, category_id, rider_id, bib)
      values ('${eventId}', '${waveId}', '${earlyCategoryId}', '${addedRiderId}', 7)
      returning id;
    `);
    const observed = JSON.parse(psql(`
      ${rejectedFunction}
      ${snapshotInsert(waveId, 2)};
      ${snapshotInsert(emptyWaveId, 1)};
      select json_build_object(
        'first', (select scoring_roster from public.result_snapshots where race_id = '${waveId}' and seq = 1),
        'second', (select scoring_roster from public.result_snapshots where race_id = '${waveId}' and seq = 2),
        'empty', (select scoring_roster from public.result_snapshots where race_id = '${emptyWaveId}' and seq = 1),
        'otherWave', (
          select count(*) from public.result_snapshots where race_id = '${otherWaveId}'
        ),
        'update', ${attempt(`update public.result_snapshots set scoring_roster = '[]'`)},
        'delete', ${attempt('delete from public.result_snapshots')},
        'firstAfterMutation', (
          select scoring_roster from public.result_snapshots where race_id = '${waveId}' and seq = 1
        )
      )::text;
    `));

    expect(observed.first).toEqual(original);
    expect(observed.firstAfterMutation).toEqual(original);
    expect(observed.second).toEqual([
      roster(addedEntryId, addedRiderId, earlyCategoryId, 7),
      roster(lateEntryId, lateRiderId, laterCategoryId, 45),
      roster(earlyEntryId, earlyRiderId, earlyCategoryId, 210),
    ]);
    expect(observed.empty).toEqual([]);
    expect(observed.otherWave).toBe(0);
    expect(observed.update).toBe('55000');
    expect(observed.delete).toBe('55000');
    // Truncate conflicts with an open read of the same table, so it has to be its own statement.
    expect(psql(`
      ${rejectedFunction}
      select pg_temp.rejected('truncate public.result_snapshots cascade');
    `)).toBe('55000');
  });

  test('a snapshot stays on its own wave, and API roles cannot read or change it', () => {
    const attempt = (statement: string) => `pg_temp.rejected($stmt$${statement}$stmt$)`;
    const observed = JSON.parse(psql(`
      ${rejectedFunction}
      ${snapshotInsert(waveId, 3, { confirmationId: waveConfirmationId })};
      select json_build_object(
        'confirmation', (
          select confirmation_id from public.result_snapshots where race_id = '${waveId}' and seq = 3
        ),
        'otherConfirmation', ${attempt(snapshotInsert(waveId, 4, { confirmationId: otherConfirmationId }))},
        'unknownGun', ${attempt(snapshotInsert(waveId, 4, { gunVersion: 2 }))},
        'duplicateSeq', ${attempt(snapshotInsert(waveId, 1))},
        'blankEngine', ${attempt(snapshotInsert(waveId, 4, { engine: '   ' }))},
        'seqZero', ${attempt(snapshotInsert(waveId, 0))},
        'watermarkArray', ${attempt(snapshotInsert(waveId, 4, { watermark: '[]' }))},
        'rowSecurity', (
          select relrowsecurity from pg_class where oid = 'public.result_snapshots'::regclass
        ),
        'apiTableGrants', (
          select count(*)
          from (values ('public'), ('anon'), ('authenticated'), ('service_role')) as roles(role_name)
          cross join (values
            ('select'), ('insert'), ('update'), ('delete'), ('truncate'), ('references'), ('trigger')
          ) as privileges(privilege)
          where has_table_privilege(role_name, 'public.result_snapshots', privilege)
        ),
        'apiFunctionExecute', (
          select count(*)
          from (values ('public'), ('anon'), ('authenticated'), ('service_role')) as roles(role_name)
          cross join (values
            ('timing_private.capture_snapshot_roster()'),
            ('timing_private.reject_snapshot_mutation()')
          ) as functions(signature)
          where has_function_privilege(role_name, signature, 'execute')
        )
      )::text;
    `));

    expect(observed).toEqual({
      confirmation: waveConfirmationId,
      otherConfirmation: '23514',
      unknownGun: '23503',
      duplicateSeq: '23505',
      blankEngine: '23514',
      seqZero: '23514',
      watermarkArray: '23514',
      rowSecurity: true,
      apiTableGrants: 0,
      apiFunctionExecute: 0,
    });
  });

  test('a later freeze keeps that moment\'s inputs and only that wave\'s roster', () => {
    const ids = JSON.parse(psql(`
      select json_build_object(
        'otherCategory', (select id from public.categories where race_id = '${otherWaveId}' and name = 'A'),
        'otherRider', (select rider_id from public.entries where race_id = '${otherWaveId}' and bib = 12),
        'otherEntry', (select id from public.entries where race_id = '${otherWaveId}' and bib = 12),
        'addedEntry', (select id from public.entries where rider_id = '${addedRiderId}')
      )::text;
    `));
    psql(`
      insert into public.race_starts (race_id, version, gun_ms, source, entered_by)
      values ('${waveId}', 2, ${waveStartMs + 1000}, 'radio', '${officialId}');
      update public.entries
      set race_id = '${otherWaveId}', category_id = '${ids.otherCategory}'
      where id = '${ids.addedEntry}';
    `);
    const sharedEntryId = psql(`
      insert into public.entries (event_id, race_id, category_id, rider_id, bib)
      values ('${eventId}', '${otherWaveId}', '${ids.otherCategory}', '${earlyRiderId}', 88)
      returning id;
    `);
    const beforeMs = Number(psql(`select floor(extract(epoch from clock_timestamp()) * 1000)::bigint;`));
    const attempt = (statement: string) => `pg_temp.rejected($stmt$${statement}$stmt$)`;
    const observed = JSON.parse(psql(`
      ${rejectedFunction}
      insert into public.official_result_loads (race_id, seq, snapshot_seq, loaded_by, rows)
      values ('${waveId}', 1, 1, '${officialId}', '[{"bib":210,"status":"OK","place":1}]');
      ${snapshotInsert(waveId, 4, {
        engine: 'freeze-engine-4',
        gunVersion: 2,
        watermark: '{"crossing":1}',
        rulings: '{"ruling":2}',
        deviceEvidence: '[{"device":"finish"}]',
        officialLoad: false,
        frozenAtMs: 1_700_000_000_000,
      })};
      ${snapshotInsert(otherWaveId, 1)};
      ${snapshotInsert(emptyWaveId, 2)};
      select json_build_object(
        'history', (select scoring_roster from public.result_snapshots where race_id = '${waveId}' and seq = 1),
        'wave', (select scoring_roster from public.result_snapshots where race_id = '${waveId}' and seq = 4),
        'other', (select scoring_roster from public.result_snapshots where race_id = '${otherWaveId}' and seq = 1),
        'inputs', (
          select json_build_object(
            'frozen_by', frozen_by,
            'frozen_at_ms', frozen_at_ms,
            'engine_version', engine_version,
            'gun_time_version', gun_time_version,
            'crossings_watermark', crossings_watermark,
            'rulings_watermark', rulings_watermark,
            'confirmation_id', confirmation_id,
            'created_after_official_load', created_after_official_load,
            'device_evidence', device_evidence
          )
          from public.result_snapshots
          where race_id = '${waveId}' and seq = 4
        ),
        'defaultFrozenAt', (
          select frozen_at_ms from public.result_snapshots where race_id = '${emptyWaveId}' and seq = 2
        ),
        'rulingsArray', ${attempt(snapshotInsert(waveId, 5, { rulings: '[]' }))},
        'deviceObject', ${attempt(snapshotInsert(waveId, 5, { deviceEvidence: '{}' }))},
        'negativeFreeze', ${attempt(snapshotInsert(waveId, 5, { frozenAtMs: -1 }))},
        'otherWaveGun', ${attempt(snapshotInsert(otherWaveId, 2, { gunVersion: 2 }))}
      )::text;
    `));
    const afterMs = Number(psql(`select floor(extract(epoch from clock_timestamp()) * 1000)::bigint;`));

    expect(observed.history).toEqual([
      roster(lateEntryId, lateRiderId, earlyCategoryId, 44),
      roster(earlyEntryId, earlyRiderId, earlyCategoryId, 210),
    ]);
    expect(observed.wave).toEqual([
      roster(lateEntryId, lateRiderId, laterCategoryId, 45),
      roster(earlyEntryId, earlyRiderId, earlyCategoryId, 210),
    ]);
    expect(observed.other).toEqual([
      roster(ids.addedEntry, addedRiderId, ids.otherCategory, 7),
      roster(ids.otherEntry, ids.otherRider, ids.otherCategory, 12),
      roster(sharedEntryId, earlyRiderId, ids.otherCategory, 88),
    ]);
    expect(observed.inputs).toEqual({
      frozen_by: officialId,
      frozen_at_ms: 1_700_000_000_000,
      engine_version: 'freeze-engine-4',
      gun_time_version: 2,
      crossings_watermark: { crossing: 1 },
      rulings_watermark: { ruling: 2 },
      confirmation_id: null,
      created_after_official_load: true,
      device_evidence: [{ device: 'finish' }],
    });
    expect(observed.defaultFrozenAt).toBeGreaterThanOrEqual(beforeMs);
    expect(observed.defaultFrozenAt).toBeLessThanOrEqual(afterMs);
    expect(observed.rulingsArray).toBe('23514');
    expect(observed.deviceObject).toBe('23514');
    expect(observed.negativeFreeze).toBe('23514');
    expect(observed.otherWaveGun).toBe('23503');
  });
});
