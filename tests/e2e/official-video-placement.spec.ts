// @covers supabase/migrations/20261204132000_official_video_placement.sql
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { expect, test } from '@playwright/test';

const repoRoot = process.cwd();
const waveStartMs = 1_901_808_000_000;
const placeFunction = 'public.record_unmeasured_place(uuid, uuid, integer, uuid, integer, text)';

type CommandResult = {
  status: number | null;
  stdout: string;
  stderr: string;
};

let containerId = '';
let clubId = '';
let eventId = '';
let otherEventId = '';
let waveId = '';
let otherWaveId = '';
let officialId = '';
let timerId = '';
let outsiderId = '';
let deviceId = '';
let anchorId = '';
let staleAnchorId = '';
let unmeasuredAnchorId = '';
let deletedAnchorId = '';
let proposedAnchorId = '';
let otherWaveAnchorId = '';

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

function place(writeId: string, bib: number, anchor: string, version: number, evidenceSql: string) {
  return `public.record_unmeasured_place('${waveId}'::uuid, '${writeId}'::uuid, ${bib}, '${anchor}'::uuid, ${version}, ${evidenceSql})`;
}

function capture(guc: string, statement: string) {
  return `
    begin
      ${statement};
      perform set_config('fixture.${guc}', 'accepted', true);
    exception when others then
      get stacked diagnostics err = returned_sqlstate;
      perform set_config('fixture.${guc}', err, true);
    end;`;
}

function asUser(userId: string, guc: string, statement: string) {
  return `
    perform set_config('request.jwt.claims', json_build_object('sub', '${userId}')::text, true);
    ${capture(guc, statement)}`;
}

test.describe('official unmeasured placement', () => {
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

    clubId = randomUUID();
    eventId = randomUUID();
    otherEventId = randomUUID();
    waveId = randomUUID();
    otherWaveId = randomUUID();
    officialId = randomUUID();
    timerId = randomUUID();
    outsiderId = randomUUID();
    deviceId = randomUUID();
    anchorId = randomUUID();
    staleAnchorId = randomUUID();
    unmeasuredAnchorId = randomUUID();
    deletedAnchorId = randomUUID();
    proposedAnchorId = randomUUID();
    otherWaveAnchorId = randomUUID();
    const categoryId = randomUUID();
    const otherCategoryId = randomUUID();
    const riderId = randomUUID();
    const otherRiderId = randomUUID();

    const crossing = (values: {
      id: string;
      version: number;
      raceId: string;
      bib: number;
      capturedAtMs: number;
      crossedAtMs: string;
      state: string;
      deleted: boolean;
      anchor?: string;
      anchorVersion?: number;
    }) => `('${values.id}', ${values.version}, '${randomUUID()}', '${values.raceId}', ${values.bib},
      ${values.capturedAtMs}, ${values.crossedAtMs}, 0, 'manual', '${values.state}', '${deviceId}', '${timerId}',
      ${values.deleted}, ${values.anchor ? `'${values.anchor}'` : 'null'}, ${values.anchorVersion ?? 'null'})`;

    psql(`
      insert into auth.users (id) values ('${officialId}'), ('${timerId}'), ('${outsiderId}');
      insert into public.organizations (id, name) values ('${clubId}', 'Fixture Club');
      insert into public.events (id, organization_id, name, event_date, venue, timezone, discipline) values
        ('${eventId}', '${clubId}', 'Fixture Criterium', '2030-04-07', 'Fixture Park', 'America/Los_Angeles', 'criterium'),
        ('${otherEventId}', '${clubId}', 'Other Day', '2030-04-08', 'Fixture Park', 'America/Los_Angeles', 'criterium');
      insert into public.event_staff_assignments (event_id, user_id, role) values
        ('${eventId}', '${officialId}', 'official'),
        ('${eventId}', '${timerId}', 'timer'),
        ('${otherEventId}', '${outsiderId}', 'official');
      insert into public.races (id, event_id, name, scheduled_start_ms, lap_count) values
        ('${waveId}', '${eventId}', 'Fixture wave', ${waveStartMs}, 3),
        ('${otherWaveId}', '${eventId}', 'Other wave', ${waveStartMs + 3_600_000}, 3);
      insert into public.categories (id, race_id, name) values
        ('${categoryId}', '${waveId}', 'Fixture category'),
        ('${otherCategoryId}', '${otherWaveId}', 'Other category');
      insert into public.riders (id, name) values ('${riderId}', 'Fixture rider'), ('${otherRiderId}', 'Other rider');
      insert into public.entries (event_id, race_id, category_id, rider_id, bib) values
        ('${eventId}', '${waveId}', '${categoryId}', '${riderId}', 102),
        ('${eventId}', '${otherWaveId}', '${otherCategoryId}', '${otherRiderId}', 208);

      insert into public.crossings (
        crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms,
        clock_offset_ms, source, state, device_id, operator_id, deleted,
        insert_before_crossing_id, insert_before_version
      ) values
        ${crossing({ id: anchorId, version: 1, raceId: waveId, bib: 103, capturedAtMs: waveStartMs + 2000, crossedAtMs: `${waveStartMs + 2000}`, state: 'accepted', deleted: false })},
        ${crossing({ id: staleAnchorId, version: 1, raceId: waveId, bib: 104, capturedAtMs: waveStartMs + 2100, crossedAtMs: `${waveStartMs + 2100}`, state: 'accepted', deleted: false })},
        ${crossing({ id: staleAnchorId, version: 2, raceId: waveId, bib: 104, capturedAtMs: waveStartMs + 2200, crossedAtMs: `${waveStartMs + 2200}`, state: 'accepted', deleted: false })},
        ${crossing({ id: deletedAnchorId, version: 1, raceId: waveId, bib: 105, capturedAtMs: waveStartMs + 2300, crossedAtMs: `${waveStartMs + 2300}`, state: 'accepted', deleted: false })},
        ${crossing({ id: deletedAnchorId, version: 2, raceId: waveId, bib: 105, capturedAtMs: waveStartMs + 2400, crossedAtMs: `${waveStartMs + 2400}`, state: 'accepted', deleted: true })},
        ${crossing({ id: proposedAnchorId, version: 1, raceId: waveId, bib: 106, capturedAtMs: waveStartMs + 2500, crossedAtMs: `${waveStartMs + 2500}`, state: 'proposed', deleted: false })},
        ${crossing({ id: otherWaveAnchorId, version: 1, raceId: otherWaveId, bib: 208, capturedAtMs: waveStartMs + 2600, crossedAtMs: `${waveStartMs + 2600}`, state: 'accepted', deleted: false })},
        ${crossing({ id: unmeasuredAnchorId, version: 1, raceId: waveId, bib: 107, capturedAtMs: waveStartMs + 2700, crossedAtMs: 'null', state: 'accepted', deleted: false, anchor: anchorId, anchorVersion: 1 })};
    `);
  });

  test.afterAll(() => {
    if (containerId) docker(['stop', containerId]);
  });

  test('an assigned official records an unmeasured finish and a retry keeps that placement @smoke', () => {
    const videoWrite = randomUUID();
    const judgeWrite = randomUUID();

    const observed = JSON.parse(psql(`
      begin;
      set local role authenticated;
      do $body$
      declare
        err text;
        returned uuid;
      begin
        perform set_config('request.jwt.claims', json_build_object('sub', '${officialId}')::text, true);
        returned := ${place(videoWrite, 102, anchorId, 1, "'video'")};
        perform set_config('fixture.placed', case when returned = '${videoWrite}'::uuid then 'accepted' else 'wrong-id' end, true);
        returned := ${place(videoWrite, 102, anchorId, 1, "'video'")};
        perform set_config('fixture.retry', case when returned = '${videoWrite}'::uuid then 'accepted' else 'wrong-id' end, true);
        ${capture('other_evidence', `perform ${place(videoWrite, 102, anchorId, 1, "'judge'")}`)}
        returned := ${place(judgeWrite, 102, anchorId, 1, "'judge'")};
        perform set_config('fixture.judge', case when returned = '${judgeWrite}'::uuid then 'accepted' else 'wrong-id' end, true);
      end
      $body$;

      reset role;
      do $body$
      declare
        err text;
      begin
        ${capture('gain_time', `update public.crossings set crossed_at_ms = 50 where crossing_id = '${videoWrite}'`)}
      end
      $body$;

      select json_build_object(
        'placed', current_setting('fixture.placed'),
        'retry', current_setting('fixture.retry'),
        'otherEvidence', current_setting('fixture.other_evidence'),
        'judge', current_setting('fixture.judge'),
        'gainTime', current_setting('fixture.gain_time'),
        'videoCopies', (select count(*) from public.crossings where crossing_id = '${videoWrite}'),
        'judgeCopies', (select count(*) from public.crossings where crossing_id = '${judgeWrite}'),
        'video', (
          select json_build_object(
            'bib', bib,
            'crossedAtMs', crossed_at_ms,
            'deviceSeq', device_seq,
            'evidence', placement_evidence,
            'operatorId', operator_id,
            'anchorId', insert_before_crossing_id,
            'anchorVersion', insert_before_version,
            'deviceId', device_id,
            'source', source,
            'state', state,
            'version', version,
            'clockOffsetMs', clock_offset_ms,
            'capturedFromDatabaseClock', captured_at_ms between
              floor(extract(epoch from clock_timestamp() - interval '5 minutes') * 1000)::bigint
              and floor(extract(epoch from clock_timestamp() + interval '1 minute') * 1000)::bigint
          )
          from public.crossings where crossing_id = '${videoWrite}'
        ),
        'judgeRow', (
          select json_build_object(
            'crossedAtMs', crossed_at_ms,
            'deviceSeq', device_seq,
            'evidence', placement_evidence,
            'operatorId', operator_id,
            'anchorId', insert_before_crossing_id,
            'anchorVersion', insert_before_version
          )
          from public.crossings where crossing_id = '${judgeWrite}'
        )
      )::text;
    `));

    expect(observed).toEqual({
      placed: 'accepted',
      retry: 'accepted',
      otherEvidence: '23505',
      judge: 'accepted',
      gainTime: '55000',
      videoCopies: 1,
      judgeCopies: 1,
      video: {
        bib: 102,
        crossedAtMs: null,
        deviceSeq: null,
        evidence: 'video',
        operatorId: officialId,
        anchorId,
        anchorVersion: 1,
        deviceId,
        source: 'manual',
        state: 'accepted',
        version: 1,
        clockOffsetMs: 0,
        capturedFromDatabaseClock: true,
      },
      judgeRow: {
        crossedAtMs: null,
        deviceSeq: null,
        evidence: 'judge',
        operatorId: officialId,
        anchorId,
        anchorVersion: 1,
      },
    });
  });

  test('a timer, outsider, or stale anchor cannot record a placement @smoke', () => {
    const writes = {
      timer: randomUUID(),
      otherEvent: randomUUID(),
      signedOut: randomUUID(),
      stale: randomUUID(),
      badVersion: randomUUID(),
      unmeasured: randomUUID(),
      deleted: randomUUID(),
      proposed: randomUUID(),
      otherWave: randomUUID(),
      otherWaveBib: randomUUID(),
      badEvidence: randomUUID(),
      nullEvidence: randomUUID(),
      anon: randomUUID(),
      current: randomUUID(),
    };
    const reused = randomUUID();
    const bare = randomUUID();
    const failedWrites = Object.values(writes).filter((id) => id !== writes.current);

    const observed = JSON.parse(psql(`
      begin;
      insert into public.crossings (
        crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms,
        clock_offset_ms, source, state, device_id, operator_id
      ) values (
        '${reused}', 1, '${reused}', '${waveId}', 102, ${waveStartMs + 3000}, ${waveStartMs + 3000},
        0, 'manual', 'accepted', '${deviceId}', '${timerId}'
      );

      set local role authenticated;
      do $body$
      declare
        err text;
        returned uuid;
      begin
        ${asUser(timerId, 'timer', `perform ${place(writes.timer, 102, anchorId, 1, "'video'")}`)}
        ${asUser(outsiderId, 'other_event', `perform ${place(writes.otherEvent, 102, anchorId, 1, "'video'")}`)}
        perform set_config('request.jwt.claims', '{}', true);
        ${capture('signed_out', `perform ${place(writes.signedOut, 102, anchorId, 1, "'video'")}`)}
        ${asUser(officialId, 'stale', `perform ${place(writes.stale, 102, staleAnchorId, 1, "'video'")}`)}
        ${asUser(officialId, 'bad_version', `perform ${place(writes.badVersion, 102, anchorId, 2, "'video'")}`)}
        ${asUser(officialId, 'unmeasured', `perform ${place(writes.unmeasured, 102, unmeasuredAnchorId, 1, "'video'")}`)}
        ${asUser(officialId, 'deleted', `perform ${place(writes.deleted, 102, deletedAnchorId, 2, "'video'")}`)}
        ${asUser(officialId, 'proposed', `perform ${place(writes.proposed, 102, proposedAnchorId, 1, "'video'")}`)}
        ${asUser(officialId, 'other_wave', `perform ${place(writes.otherWave, 102, otherWaveAnchorId, 1, "'video'")}`)}
        ${asUser(officialId, 'other_wave_bib', `perform ${place(writes.otherWaveBib, 208, anchorId, 1, "'video'")}`)}
        ${asUser(officialId, 'bad_evidence', `perform ${place(writes.badEvidence, 102, anchorId, 1, "'photo'")}`)}
        ${asUser(officialId, 'null_evidence', `perform ${place(writes.nullEvidence, 102, anchorId, 1, 'null')}`)}
        ${asUser(officialId, 'reused', `perform ${place(reused, 102, anchorId, 1, "'video'")}`)}
        perform set_config('request.jwt.claims', json_build_object('sub', '${officialId}')::text, true);
        returned := ${place(writes.current, 102, staleAnchorId, 2, "'video'")};
        perform set_config('fixture.current_revision', case when returned = '${writes.current}'::uuid then 'accepted' else 'wrong-id' end, true);
      end
      $body$;

      reset role;
      set local role anon;
      do $body$
      declare
        err text;
      begin
        ${capture('anon_call', `perform ${place(writes.anon, 102, anchorId, 1, "'video'")}`)}
      end
      $body$;

      reset role;
      do $body$
      declare
        err text;
      begin
        ${capture('bare_evidence', `
          insert into public.crossings (
            crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms,
            clock_offset_ms, source, state, device_id, operator_id, placement_evidence
          ) values (
            '${bare}', 1, '${bare}', '${waveId}', 102, ${waveStartMs + 4000}, ${waveStartMs + 4000},
            0, 'manual', 'accepted', '${deviceId}', '${timerId}', 'video'
          )
        `)}
      end
      $body$;

      select json_build_object(
        'timer', current_setting('fixture.timer'),
        'otherEventOfficial', current_setting('fixture.other_event'),
        'signedOut', current_setting('fixture.signed_out'),
        'staleAnchor', current_setting('fixture.stale'),
        'badAnchorVersion', current_setting('fixture.bad_version'),
        'unmeasuredAnchor', current_setting('fixture.unmeasured'),
        'deletedAnchor', current_setting('fixture.deleted'),
        'proposedAnchor', current_setting('fixture.proposed'),
        'otherWaveAnchor', current_setting('fixture.other_wave'),
        'bibFromAnotherWave', current_setting('fixture.other_wave_bib'),
        'badEvidence', current_setting('fixture.bad_evidence'),
        'nullEvidence', current_setting('fixture.null_evidence'),
        'reusedWrite', current_setting('fixture.reused'),
        'currentRevision', current_setting('fixture.current_revision'),
        'anonCall', current_setting('fixture.anon_call'),
        'evidenceWithoutAnchor', current_setting('fixture.bare_evidence'),
        'privileges', json_build_object(
          'anon', has_function_privilege('anon', '${placeFunction}', 'execute'),
          'authenticated', has_function_privilege('authenticated', '${placeFunction}', 'execute'),
          'serviceRole', has_function_privilege('service_role', '${placeFunction}', 'execute')
        ),
        'strayWrites', (
          select count(*) from public.crossings
          where client_id in (${failedWrites.map((id) => `'${id}'`).join(', ')}, '${bare}')
        ),
        'reusedEvidence', (
          select placement_evidence from public.crossings where client_id = '${reused}'
        ),
        'currentRow', (
          select json_build_object(
            'crossedAtMs', crossed_at_ms,
            'deviceSeq', device_seq,
            'evidence', placement_evidence,
            'operatorId', operator_id,
            'anchorId', insert_before_crossing_id,
            'anchorVersion', insert_before_version
          )
          from public.crossings where crossing_id = '${writes.current}'
        )
      )::text;
    `));

    expect(observed).toEqual({
      timer: '42501',
      otherEventOfficial: '42501',
      signedOut: '42501',
      staleAnchor: '22023',
      badAnchorVersion: '22023',
      unmeasuredAnchor: '22023',
      deletedAnchor: '22023',
      proposedAnchor: '22023',
      otherWaveAnchor: '22023',
      bibFromAnotherWave: '22023',
      badEvidence: '22023',
      nullEvidence: '22023',
      reusedWrite: '23505',
      currentRevision: 'accepted',
      anonCall: '42501',
      evidenceWithoutAnchor: '23514',
      privileges: { anon: false, authenticated: true, serviceRole: false },
      strayWrites: 0,
      reusedEvidence: null,
      currentRow: {
        crossedAtMs: null,
        deviceSeq: null,
        evidence: 'video',
        operatorId: officialId,
        anchorId: staleAnchorId,
        anchorVersion: 2,
      },
    });
  });

  test('a lost reply retries after the anchor is corrected, and a different capture is refused', () => {
    const writeId = randomUUID();
    const secondOfficialId = randomUUID();
    const otherRiderId = randomUUID();
    const anchorRevisionId = randomUUID();

    const observed = JSON.parse(psql(`
      begin;
      insert into auth.users (id) values ('${secondOfficialId}');
      insert into public.event_staff_assignments (event_id, user_id, role)
        values ('${eventId}', '${secondOfficialId}', 'official');
      insert into public.riders (id, name) values ('${otherRiderId}', 'Second fixture rider');
      insert into public.entries (event_id, race_id, category_id, rider_id, bib)
      select '${eventId}', '${waveId}', category.id, '${otherRiderId}', 109
      from public.categories as category
      where category.race_id = '${waveId}'
      limit 1;

      set local role authenticated;
      do $body$
      declare
        err text;
        returned uuid;
      begin
        perform set_config('request.jwt.claims', json_build_object('sub', '${officialId}')::text, true);
        returned := ${place(writeId, 102, anchorId, 1, "'video'")};
        perform set_config('fixture.placed', case when returned = '${writeId}'::uuid then 'accepted' else 'wrong-id' end, true);
      end
      $body$;

      reset role;
      insert into public.crossings (
        crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms,
        clock_offset_ms, source, state, device_id, operator_id
      ) values (
        '${anchorId}', 2, '${anchorRevisionId}', '${waveId}', 103, ${waveStartMs + 2800}, ${waveStartMs + 2800},
        0, 'manual', 'accepted', '${deviceId}', '${timerId}'
      );

      set local role authenticated;
      do $body$
      declare
        err text;
        returned uuid;
      begin
        perform set_config('request.jwt.claims', json_build_object('sub', '${officialId}')::text, true);
        returned := ${place(writeId, 102, anchorId, 1, "'video'")};
        perform set_config('fixture.retry', case when returned = '${writeId}'::uuid then 'accepted' else 'wrong-id' end, true);
        ${capture('other_bib', `perform ${place(writeId, 109, anchorId, 1, "'video'")}`)}
        ${capture('other_anchor', `perform ${place(writeId, 102, staleAnchorId, 2, "'video'")}`)}
        ${asUser(secondOfficialId, 'other_official', `perform ${place(writeId, 102, anchorId, 1, "'video'")}`)}
      end
      $body$;

      reset role;
      select json_build_object(
        'placed', current_setting('fixture.placed'),
        'retry', current_setting('fixture.retry'),
        'otherBib', current_setting('fixture.other_bib'),
        'otherAnchor', current_setting('fixture.other_anchor'),
        'otherOfficial', current_setting('fixture.other_official'),
        'copies', (select count(*) from public.crossings where client_id = '${writeId}'),
        'row', (
          select json_build_object(
            'bib', bib,
            'crossedAtMs', crossed_at_ms,
            'deviceSeq', device_seq,
            'evidence', placement_evidence,
            'operatorId', operator_id,
            'anchorId', insert_before_crossing_id,
            'anchorVersion', insert_before_version
          )
          from public.crossings where client_id = '${writeId}'
        )
      )::text;
    `));

    expect(observed).toEqual({
      placed: 'accepted',
      retry: 'accepted',
      otherBib: '23505',
      otherAnchor: '23505',
      otherOfficial: '23505',
      copies: 1,
      row: {
        bib: 102,
        crossedAtMs: null,
        deviceSeq: null,
        evidence: 'video',
        operatorId: officialId,
        anchorId,
        anchorVersion: 1,
      },
    });
  });
});
