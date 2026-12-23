// @covers supabase/migrations/20261223180000_automatic_wave_approval.sql
// @covers supabase/tests/automatic_wave_approval.sql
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

let containerId = '';
let officialId = '';
let timerId = '';
let starterId = '';
let outsiderId = '';
let otherOfficialId = '';
let timerWaveId = '';
let officialWaveId = '';
let openWaveId = '';
let guardWaveId = '';
let staleWaveId = '';
let unstartedWaveId = '';
let roadWaveId = '';
let preapprovedWaveId = '';
let directWaveId = '';
let missingEntryId = '';
let placedEntryId = '';
let guardEntryId = '';
let staleEntryId = '';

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

function rejectSerializable(statement: string) {
  return psql(`
    ${rejectedFunction}
    begin isolation level serializable;
    select pg_temp.rejected($stmt$${statement}$stmt$);
    commit;
  `);
}

function automaticFreeze(waveId: string, actorId: string, defaults: string, confirmLaps: boolean) {
  return `select timing_private.append_automatic_freeze('${waveId}', '${actorId}', 'criterium-finish-v1', ${defaults}, ${confirmLaps})`;
}

test.describe('automatic wave approval', () => {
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
    timerId = randomUUID();
    starterId = randomUUID();
    outsiderId = randomUUID();
    otherOfficialId = randomUUID();
    timerWaveId = randomUUID();
    officialWaveId = randomUUID();
    openWaveId = randomUUID();
    guardWaveId = randomUUID();
    staleWaveId = randomUUID();
    unstartedWaveId = randomUUID();
    roadWaveId = randomUUID();
    preapprovedWaveId = randomUUID();
    directWaveId = randomUUID();
    missingEntryId = randomUUID();
    placedEntryId = randomUUID();
    guardEntryId = randomUUID();
    staleEntryId = randomUUID();

    const clubId = randomUUID();
    const eventId = randomUUID();
    const roadEventId = randomUUID();
    const otherEventId = randomUUID();
    const timerCategoryId = randomUUID();
    const guardCategoryId = randomUUID();
    const staleCategoryId = randomUUID();
    const unstartedCategoryId = randomUUID();
    const missingRiderId = randomUUID();
    const placedRiderId = randomUUID();
    const guardRiderId = randomUUID();
    const staleRiderId = randomUUID();
    const unstartedRiderId = randomUUID();
    const wave = (id: string, event: string, name: string, laps: string) =>
      `('${id}', '${event}', '${name}', ${waveStartMs}, ${laps})`;

    psql(`
      insert into auth.users (id) values
        ('${officialId}'), ('${timerId}'), ('${starterId}'), ('${outsiderId}'), ('${otherOfficialId}');
      insert into public.organizations (id, name) values ('${clubId}', 'Fixture Club');
      insert into public.events (id, organization_id, name, event_date, venue, timezone, discipline) values
        ('${eventId}', '${clubId}', 'Fixture Streets', '2030-04-07', 'Fixture Park', 'America/Los_Angeles', 'criterium'),
        ('${roadEventId}', '${clubId}', 'Fixture Hills', '2030-04-06', 'Fixture Park', 'America/Los_Angeles', 'road'),
        ('${otherEventId}', '${clubId}', 'Other Club Day', '2030-04-08', 'Fixture Park', 'America/Los_Angeles', 'criterium');
      insert into public.event_staff_assignments (event_id, user_id, role) values
        ('${eventId}', '${officialId}', 'official'),
        ('${eventId}', '${timerId}', 'timer'),
        ('${eventId}', '${starterId}', 'starter'),
        ('${roadEventId}', '${officialId}', 'official'),
        ('${roadEventId}', '${timerId}', 'timer'),
        ('${otherEventId}', '${otherOfficialId}', 'official');
      insert into public.races (id, event_id, name, scheduled_start_ms, lap_count) values
        ${wave(timerWaveId, eventId, 'Timer wave', '24')},
        ${wave(officialWaveId, eventId, 'Official wave', '24')},
        ${wave(openWaveId, eventId, 'Open wave', '24')},
        ${wave(guardWaveId, eventId, 'Guard wave', '24')},
        ${wave(staleWaveId, eventId, 'Stale wave', '24')},
        ${wave(unstartedWaveId, eventId, 'Unstarted wave', '24')},
        ${wave(roadWaveId, roadEventId, 'Road wave', '3')},
        ${wave(preapprovedWaveId, eventId, 'Preapproved wave', '24')},
        ${wave(directWaveId, eventId, 'Direct wave', '24')};
      insert into public.categories (id, race_id, name) values
        ('${timerCategoryId}', '${timerWaveId}', 'A'),
        ('${guardCategoryId}', '${guardWaveId}', 'A'),
        ('${staleCategoryId}', '${staleWaveId}', 'A'),
        ('${unstartedCategoryId}', '${unstartedWaveId}', 'A');
      insert into public.riders (id, name) values
        ('${missingRiderId}', 'Missing finisher'),
        ('${placedRiderId}', 'Placed finisher'),
        ('${guardRiderId}', 'Guard rider'),
        ('${staleRiderId}', 'Already ruled'),
        ('${unstartedRiderId}', 'Unstarted rider');
      insert into public.entries (id, event_id, race_id, category_id, rider_id, bib) values
        ('${missingEntryId}', '${eventId}', '${timerWaveId}', '${timerCategoryId}', '${missingRiderId}', 32),
        ('${placedEntryId}', '${eventId}', '${timerWaveId}', '${timerCategoryId}', '${placedRiderId}', 7),
        ('${guardEntryId}', '${eventId}', '${guardWaveId}', '${guardCategoryId}', '${guardRiderId}', 41),
        ('${staleEntryId}', '${eventId}', '${staleWaveId}', '${staleCategoryId}', '${staleRiderId}', 42),
        ('${randomUUID()}', '${eventId}', '${unstartedWaveId}', '${unstartedCategoryId}', '${unstartedRiderId}', 43);
      insert into public.race_starts (race_id, version, gun_ms, source, entered_by)
      select race_id, 1, ${waveStartMs}, 'starter_phone', '${starterId}'
      from (values
        ('${timerWaveId}'::uuid),
        ('${officialWaveId}'::uuid),
        ('${openWaveId}'::uuid),
        ('${guardWaveId}'::uuid),
        ('${staleWaveId}'::uuid),
        ('${roadWaveId}'::uuid),
        ('${preapprovedWaveId}'::uuid),
        ('${directWaveId}'::uuid)
      ) as started(race_id);
      insert into public.entry_rulings (entry_id, version, client_id, kind, source, made_by, made_at_ms)
      values ('${staleEntryId}', 1, '${randomUUID()}', 'dns', 'judge', '${officialId}', 1);
    `);
  });

  test.afterAll(() => {
    if (containerId) docker(['stop', containerId]);
  });

  test('a timer approves a wave once, and an official approval can follow @smoke', () => {
    const defaults = `jsonb_build_array(jsonb_build_object('entry_id', '${missingEntryId}', 'version', 1, 'kind', 'dnf'))`;
    expect(psql(`select timing_private.read_freeze_inputs('${timerWaveId}', '${timerId}') is null`)).toBe('t');
    expect(psql(`select timing_private.read_freeze_inputs('${timerWaveId}', '${officialId}') is null`)).toBe('f');
    expect(psql(`select timing_private.automatic_freeze_view('${timerWaveId}', '${timerId}') ->> 'head'`)).toBe('0');

    expect(psql(`
      begin isolation level serializable;
      set local role race_freeze_executor;
      ${automaticFreeze(timerWaveId, timerId, defaults, true)};
      commit;
    `)).toBe('1');

    expect(psql(`
      select approval || '|' || frozen_by || '|' || engine_version || '|' || gun_time_version::text
        || '|' || (scoring_context ->> 'lapCount')
        || '|' || (scoring_context ->> 'preselected')
        || '|' || (scoring_context ->> 'devices')
        || '|' || created_after_official_load::text
        || '|' || (rulings_watermark ->> '${missingEntryId}')
        || '|' || (scoring_roster @> jsonb_build_array(jsonb_build_object('entry_id', '${missingEntryId}', 'bib', 32)))::text
        || '|' || (scoring_roster @> jsonb_build_array(jsonb_build_object('entry_id', '${placedEntryId}', 'bib', 7)))::text
        || '|' || jsonb_array_length(scoring_roster)::text
      from public.result_snapshots
      where race_id = '${timerWaveId}' and seq = 1;
    `)).toBe(`automatic|${timerId}|criterium-finish-v1|1|24|false|[]|false|1|true|true|2`);

    const confirmationId = psql(`select confirmation_id from public.result_snapshots where race_id = '${timerWaveId}' and seq = 1;`);
    expect(psql(`
      select observer_name || '|' || (confirmed_by = '${timerId}')::text || '|' || (ruling_watermark ->> '${missingEntryId}')
      from public.race_confirmations
      where id = '${confirmationId}' and race_id = '${timerWaveId}';
    `)).toBe('Confirmed by approving the results|true|1');
    expect(psql(`
      select string_agg(entry.bib::text || ' ' || ruling.version::text || ' ' || ruling.kind || ' ' || ruling.source, ',' order by entry.bib)
      from public.entry_rulings as ruling
      join public.entries as entry on entry.id = ruling.entry_id
      where entry.race_id = '${timerWaveId}';
    `)).toBe('32 1 dnf approval');

    expect(rejectSerializable(automaticFreeze(timerWaveId, officialId, `'[]'::jsonb`, false))).toBe('P0015');
    expect(psql(`select count(*) from public.result_snapshots where race_id = '${timerWaveId}'`)).toBe('1');

    expect(psql(`
      begin isolation level serializable;
      set local role race_freeze_executor;
      select timing_private.append_freeze('${timerWaveId}', '${officialId}', 'criterium-finish-v1');
      commit;
    `)).toBe('2');
    expect(psql(`
      select string_agg(seq::text || ':' || approval || ':' || frozen_by::text, ',' order by seq)
      from public.result_snapshots
      where race_id = '${timerWaveId}';
    `)).toBe(`1:automatic:${timerId},2:official:${officialId}`);
    expect(rejectSerializable(`select timing_private.append_freeze('${timerWaveId}', '${timerId}', 'criterium-finish-v1')`)).toBe('42501');
    expect(psql(`select count(*) from public.result_snapshots where race_id = '${timerWaveId}'`)).toBe('2');

    expect(psql(`
      begin isolation level serializable;
      set local role race_freeze_executor;
      ${automaticFreeze(officialWaveId, officialId, `'[]'::jsonb`, false)};
      commit;
    `)).toBe('1');
    expect(psql(`
      select approval || '|' || (frozen_by = '${officialId}')::text || '|' || (confirmation_id is null)::text
      from public.result_snapshots
      where race_id = '${officialWaveId}';
    `)).toBe('automatic|true|true');
    expect(psql(`select count(*) from public.race_confirmations where race_id = '${officialWaveId}'`)).toBe('0');
  });

  test('a starter, an outsider, or another event\'s official cannot approve automatically @smoke', () => {
    for (const actorId of [starterId, outsiderId, otherOfficialId]) {
      expect(psql(`select timing_private.automatic_freeze_view('${openWaveId}', '${actorId}') is null`)).toBe('t');
      expect(rejectSerializable(automaticFreeze(openWaveId, actorId, `'[]'::jsonb`, false))).toBe('42501');
    }
    expect(psql(`select timing_private.automatic_freeze_view('${openWaveId}', '${timerId}') is null`)).toBe('f');
    expect(psql(`select count(*) from public.result_snapshots where race_id = '${openWaveId}'`)).toBe('0');
    expect(psql(`select count(*) from public.entry_rulings as ruling join public.entries as entry on entry.id = ruling.entry_id where entry.race_id = '${openWaveId}'`)).toBe('0');
  });

  test('automatic approval uses the shared ruling checks and stays off the private writers', () => {
    expect(rejectSerializable(automaticFreeze(guardWaveId, timerId, `'{}'::jsonb`, false))).toBe('22023');
    expect(psql(`
      ${rejectedFunction}
      select pg_temp.rejected($stmt$${automaticFreeze(guardWaveId, timerId, `'[]'::jsonb`, false)}$stmt$);
    `)).toBe('55000');
    expect(rejectSerializable(
      automaticFreeze(
        guardWaveId,
        timerId,
        `jsonb_build_array(jsonb_build_object('entry_id', '${missingEntryId}', 'version', 1, 'kind', 'dnf'))`,
        false,
      ),
    )).toBe('22023');
    expect(rejectSerializable(`select timing_private.apply_approval_defaults('${guardWaveId}', '${timerId}', '[]'::jsonb, false)`)).toBe('42501');
    expect(rejectSerializable(automaticFreeze(
      staleWaveId,
      timerId,
      `jsonb_build_array(jsonb_build_object('entry_id', '${staleEntryId}', 'version', 2, 'kind', 'dnf'))`,
      false,
    ))).toBe('P0014');
    expect(rejectSerializable(automaticFreeze(unstartedWaveId, timerId, `'[]'::jsonb`, false))).toBe('23502');
    expect(rejectSerializable(automaticFreeze(roadWaveId, timerId, `'[]'::jsonb`, true))).toBe('23514');
    expect(psql(`
      select count(*) from public.result_snapshots
      where race_id in ('${guardWaveId}', '${staleWaveId}', '${unstartedWaveId}', '${roadWaveId}');
    `)).toBe('0');
    expect(psql(`
      select count(*) from public.entry_rulings where entry_id = '${staleEntryId}' and source = 'approval';
    `)).toBe('0');

    expect(psql(`
      begin isolation level serializable;
      select timing_private.append_freeze('${preapprovedWaveId}', '${officialId}', 'criterium-finish-v1');
      commit;
    `)).toBe('1');
    expect(psql(`select approval from public.result_snapshots where race_id = '${preapprovedWaveId}' and seq = 1`)).toBe('official');
    expect(rejectSerializable(automaticFreeze(preapprovedWaveId, timerId, `'[]'::jsonb`, false))).toBe('P0015');
    expect(psql(`select count(*) from public.result_snapshots where race_id = '${preapprovedWaveId}'`)).toBe('1');

    expect(psql(`
      insert into public.result_snapshots (
        race_id, seq, frozen_by, engine_version, gun_time_version, crossings_watermark, rulings_watermark, device_evidence
      ) values (
        '${directWaveId}', 1, '${officialId}', 'fixture-engine', 1, '{}', '{}', '[]'
      )
      returning approval;
    `)).toBe('official');
    expect(psql(`
      ${rejectedFunction}
      select pg_temp.rejected($stmt$
        insert into public.result_snapshots (
          race_id, seq, frozen_by, approval, engine_version, gun_time_version,
          crossings_watermark, rulings_watermark, device_evidence
        ) values (
          '${directWaveId}', 2, '${officialId}', 'crowd', 'fixture-engine', 1, '{}', '{}', '[]'
        )
      $stmt$);
    `)).toBe('23514');

    const grants = JSON.parse(psql(`
      select json_build_object(
        'api', exists (
          select from unnest(array['anon', 'authenticated', 'service_role']) as role_name
          cross join unnest(array[
            'timing_private.automatic_freeze_view(uuid,uuid)',
            'timing_private.append_automatic_freeze(uuid,uuid,text,jsonb,boolean)',
            'timing_private.write_snapshot(uuid,uuid,text,jsonb,text)',
            'timing_private.write_approval_defaults(uuid,uuid,jsonb,boolean)',
            'timing_private.wave_freeze_inputs(uuid)'
          ]) as fn
          where has_function_privilege(role_name, fn, 'execute')
        ),
        'executorAppend', has_function_privilege('race_freeze_executor', 'timing_private.append_automatic_freeze(uuid,uuid,text,jsonb,boolean)', 'execute'),
        'executorView', has_function_privilege('race_freeze_executor', 'timing_private.automatic_freeze_view(uuid,uuid)', 'execute'),
        'executorSnapshot', has_function_privilege('race_freeze_executor', 'timing_private.write_snapshot(uuid,uuid,text,jsonb,text)', 'execute'),
        'executorDefaults', has_function_privilege('race_freeze_executor', 'timing_private.write_approval_defaults(uuid,uuid,jsonb,boolean)', 'execute'),
        'executorInputs', has_function_privilege('race_freeze_executor', 'timing_private.wave_freeze_inputs(uuid)', 'execute')
      )::text;
    `));
    expect(grants).toEqual({
      api: false,
      executorAppend: true,
      executorView: true,
      executorSnapshot: false,
      executorDefaults: false,
      executorInputs: false,
    });
    expect(psql(`
      ${rejectedFunction}
      select pg_temp.rejected($stmt$
        do $body$
        begin
          set local role anon;
          perform timing_private.append_automatic_freeze('${guardWaveId}', '${timerId}', 'criterium-finish-v1', '[]'::jsonb, false);
        end
        $body$
      $stmt$);
    `)).toBe('42501');
    expect(psql(`
      ${rejectedFunction}
      select pg_temp.rejected($stmt$
        do $body$
        begin
          set local role race_freeze_executor;
          perform timing_private.write_snapshot('${guardWaveId}', '${timerId}', 'criterium-finish-v1', '{}'::jsonb, 'automatic');
        end
        $body$
      $stmt$);
    `)).toBe('42501');
  });
});
