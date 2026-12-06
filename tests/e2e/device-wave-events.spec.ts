// @covers supabase/migrations/20261206153000_approve_timing_device_handoff.sql
// @covers supabase/tests/approve_timing_device_handoff.sql
// @covers supabase/migrations/20261201180000_device_wave_events.sql
// @covers supabase/migrations/20261202153000_event_staff_assignments.sql
// @covers supabase/migrations/20261202160000_race_device_timers.sql
// @covers supabase/migrations/20261202163000_timing_operator_identity.sql
// @covers supabase/migrations/20261204100000_timing_write_policies.sql
// @covers supabase/migrations/20261205112000_unresolved_sprint_write_boundary.sql
// @covers supabase/migrations/20261203100000_device_finish_evidence_status.sql
// @covers supabase/migrations/20261203103000_race_confirmations.sql
// @covers supabase/migrations/20261203110000_wave_wrap_up_evidence.sql
// @covers supabase/migrations/20261204133000_official_wave_review.sql
// @covers supabase/migrations/20261205121000_official_review_gun_time.sql
// @covers supabase/tests/fixtures/schema-bootstrap.sql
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
let waveId = '';
let otherWaveId = '';
let phoneId = '';
let actorId = '';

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

test.describe('device finish evidence', () => {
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

    phoneId = randomUUID();
    actorId = randomUUID();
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
    psql(`
      insert into public.race_devices (race_id, device_id, role, active_from_ms)
      values ('${waveId}', '${phoneId}', 'primary', ${waveStartMs});
    `);
  });

  test.afterAll(() => {
    if (containerId) docker(['stop', containerId]);
  });

  test('a phone files device and paper counts once, and history stays append-only @smoke', () => {
    const endReportId = randomUUID();
    const resumeId = randomUUID();
    const paperId = randomUUID();
    const zeroId = randomUUID();
    const laterEndId = randomUUID();
    const report = (clientId: string, kind: string, count: string, sequence: string, capturedAtMs: number, source: string) =>
      `('${clientId}', '${waveId}', '${phoneId}', '${kind}', ${count}, ${sequence}, ${capturedAtMs}, '${source}', '${actorId}')`;

    const observed = JSON.parse(psql(`
      ${rejectedFunction}
      insert into public.device_wave_events (
        client_id, race_id, device_id, kind, crossing_count, last_seq, captured_at_ms, source, entered_by
      ) values
        ${report(endReportId, 'end', '4', '5', waveStartMs + 3000, 'device')},
        ${report(resumeId, 'resume', 'null', 'null', waveStartMs + 4000, 'device')},
        ${report(paperId, 'end', '3', 'null', waveStartMs + 5000, 'paper')},
        ${report(zeroId, 'end', '0', '0', waveStartMs + 5500, 'device')},
        ${report(laterEndId, 'end', '5', '7', waveStartMs + 6000, 'device')};

      insert into public.device_wave_events (
        client_id, race_id, device_id, kind, crossing_count, last_seq, captured_at_ms, source, entered_by
      ) values ${report(endReportId, 'end', '9', '9', waveStartMs + 3000, 'device')}
      on conflict (client_id) do nothing;

      create temporary table attempt (name text primary key, sqlstate text);
      insert into attempt (name, sqlstate) values
        ('duplicate', pg_temp.rejected($stmt$
          insert into public.device_wave_events (
            client_id, race_id, device_id, kind, crossing_count, last_seq, captured_at_ms, source, entered_by
          ) values ${report(endReportId, 'end', '9', '9', waveStartMs + 3000, 'device')}
        $stmt$)),
        ('update', pg_temp.rejected($stmt$
          update public.device_wave_events set crossing_count = 0 where client_id = '${endReportId}'
        $stmt$)),
        ('delete', pg_temp.rejected($stmt$
          delete from public.device_wave_events where client_id = '${endReportId}'
        $stmt$)),
        ('truncate', pg_temp.rejected($stmt$truncate public.device_wave_events$stmt$));

      select json_build_object(
        'reports', (
          select coalesce(json_agg(json_build_object(
            'clientId', client_id,
            'kind', kind,
            'source', source,
            'crossingCount', crossing_count,
            'lastSeq', last_seq
          ) order by captured_at_ms), '[]'::json)
          from public.device_wave_events
        ),
        'missingReceipts', (select count(*) from public.device_wave_events where received_at is null),
        'receiptIsDatabaseClock', (
          select bool_and(received_at >= clock_timestamp() - interval '5 minutes')
          from public.device_wave_events
        ),
        'duplicate', (select sqlstate from attempt where name = 'duplicate'),
        'update', (select sqlstate from attempt where name = 'update'),
        'delete', (select sqlstate from attempt where name = 'delete'),
        'truncate', (select sqlstate from attempt where name = 'truncate'),
        'endCount', (
          select crossing_count from public.device_wave_events where client_id = '${endReportId}'
        )
      )::text;
    `));

    expect(observed).toEqual({
      reports: [
        { clientId: endReportId, kind: 'end', source: 'device', crossingCount: 4, lastSeq: 5 },
        { clientId: resumeId, kind: 'resume', source: 'device', crossingCount: null, lastSeq: null },
        { clientId: paperId, kind: 'end', source: 'paper', crossingCount: 3, lastSeq: null },
        { clientId: zeroId, kind: 'end', source: 'device', crossingCount: 0, lastSeq: 0 },
        { clientId: laterEndId, kind: 'end', source: 'device', crossingCount: 5, lastSeq: 7 },
      ],
      missingReceipts: 0,
      receiptIsDatabaseClock: true,
      duplicate: '23505',
      update: '55000',
      delete: '55000',
      truncate: '55000',
      endCount: 4,
    });
  });

  test('evidence from the wrong wave, a paper resume, or an API role is rejected', () => {
    const attempt = (values: string) => `pg_temp.rejected($stmt$
      insert into public.device_wave_events (
        client_id, race_id, device_id, kind, crossing_count, last_seq, captured_at_ms, source, entered_by
      ) values ('${randomUUID()}', ${values})
    $stmt$)`;
    const at = waveStartMs + 7000;

    const observed = JSON.parse(psql(`
      ${rejectedFunction}
      select json_build_object(
        'otherWave', ${attempt(`'${otherWaveId}', '${phoneId}', 'end', 4, 5, ${at}, 'device', '${actorId}'`)},
        'deviceEndWithoutSequence', ${attempt(`'${waveId}', '${phoneId}', 'end', 4, null, ${at}, 'device', '${actorId}'`)},
        'paperResume', ${attempt(`'${waveId}', '${phoneId}', 'resume', null, null, ${at}, 'paper', '${actorId}'`)},
        'resumeWithCount', ${attempt(`'${waveId}', '${phoneId}', 'resume', 1, null, ${at}, 'device', '${actorId}'`)},
        'paperWithSequence', ${attempt(`'${waveId}', '${phoneId}', 'end', 3, 3, ${at}, 'paper', '${actorId}'`)},
        'countAboveSequence', ${attempt(`'${waveId}', '${phoneId}', 'end', 6, 5, ${at}, 'device', '${actorId}'`)},
        'negativeCount', ${attempt(`'${waveId}', '${phoneId}', 'end', -1, 0, ${at}, 'device', '${actorId}'`)},
        'unknownKind', ${attempt(`'${waveId}', '${phoneId}', 'pause', 1, 1, ${at}, 'device', '${actorId}'`)},
        'negativeCaptureTime', ${attempt(`'${waveId}', '${phoneId}', 'end', 1, 1, -1, 'device', '${actorId}'`)},
        'rowSecurity', (
          select relrowsecurity from pg_class where oid = 'public.device_wave_events'::regclass
        ),
        'apiTableGrants', (
          select count(*)
          from (values ('public'), ('anon'), ('authenticated'), ('service_role')) as roles(role_name)
          cross join (values
            ('select'), ('insert'), ('update'), ('delete'), ('truncate'), ('references'), ('trigger')
          ) as privileges(privilege)
          where has_table_privilege(role_name, 'public.device_wave_events', privilege)
        ),
        'apiFunctionExecute', (
          select count(*)
          from (values ('public'), ('anon'), ('authenticated'), ('service_role')) as roles(role_name)
          where has_function_privilege(role_name, 'public.reject_device_wave_event_mutation()', 'execute')
        ),
        'receiptIndex', (
          select indexdef from pg_indexes
          where schemaname = 'public' and indexname = 'device_wave_events_receipt_idx'
        ),
        'appendTrigger', (
          select pg_get_triggerdef(oid) from pg_trigger where tgname = 'device_wave_events_append_only'
        )
      )::text;
    `));

    expect(observed.otherWave).toBe('23503');
    expect(observed.deviceEndWithoutSequence).toBe('23514');
    expect(observed.paperResume).toBe('23514');
    expect(observed.resumeWithCount).toBe('23514');
    expect(observed.paperWithSequence).toBe('23514');
    expect(observed.countAboveSequence).toBe('23514');
    expect(observed.negativeCount).toBe('23514');
    expect(observed.unknownKind).toBe('23514');
    expect(observed.negativeCaptureTime).toBe('23514');
    expect(observed.rowSecurity).toBe(true);
    expect(observed.apiTableGrants).toBe(0);
    expect(observed.apiFunctionExecute).toBe(0);
    expect(observed.receiptIndex).toContain('(race_id, device_id, source, received_at DESC, client_id DESC)');
    expect(observed.appendTrigger).toContain('BEFORE');
    expect(observed.appendTrigger).toContain('UPDATE');
    expect(observed.appendTrigger).toContain('DELETE');
    expect(observed.appendTrigger).toContain('TRUNCATE');
    expect(observed.appendTrigger).toContain('reject_device_wave_event_mutation');
  });

  test('timer bindings and signed-in operator checks stay private', () => {
    psql(readFileSync(path.join(repoRoot, 'supabase/tests/event_staff_assignments.sql'), 'utf8'));
  });

  test('a bound timer writes only its own manual captures and device finish reports @smoke', () => {
    psql(readFileSync(path.join(repoRoot, 'supabase/tests/timing_write_policies.sql'), 'utf8'));
  });

  test('an assigned official approves a device handoff while the old phone can still sync @smoke', () => {
    psql(readFileSync(path.join(repoRoot, 'supabase/tests/approve_timing_device_handoff.sql'), 'utf8'));
  });

  test('device finish evidence handles paper counts and resumed devices', () => {
    psql(readFileSync(path.join(repoRoot, 'supabase/tests/compare_device_finish_reports.sql'), 'utf8'));
  });

  test('wave wrap-up uses current evidence and preserves confirmation history', () => {
    psql(readFileSync(path.join(repoRoot, 'supabase/tests/race_confirmations.sql'), 'utf8'));
  });

  test('criterium sign-off needs an exact ruling watermark, a named observer, and cannot be truncated @smoke', () => {
    const actor = randomUUID();
    const observed = JSON.parse(psql(`
      ${rejectedFunction}
      create temporary table fixture as
      with wave as (
        insert into public.races (event_id, name, scheduled_start_ms, lap_count)
        select event_id, 'Sign-off wave', ${waveStartMs + 7_200_000}, 24 from public.races where id = '${waveId}'
        returning id, event_id
      ), category as (
        insert into public.categories (race_id, name) select id, 'Sign-off A' from wave returning id
      ), rider as (
        insert into public.riders (name) values ('Sign-off Rider') returning id
      ), entry as (
        insert into public.entries (event_id, race_id, category_id, rider_id, bib)
        select wave.event_id, wave.id, category.id, rider.id, 912 from wave, category, rider
        returning id, race_id
      )
      select entry.race_id as wave_id, entry.id as entry_id from entry;

      create temporary table attempt (name text primary key, sqlstate text);
      insert into attempt (name, sqlstate) values
        ('emptyBeforeRulings', pg_temp.rejected(format($stmt$
          insert into public.race_confirmations (race_id, observer_name, confirmed_by, ruling_watermark)
          values (%L, 'Fixture Observer', '${actor}', '{}')
        $stmt$, (select wave_id from fixture))));

      insert into public.entry_rulings (entry_id, version, client_id, kind, laps_down, source, made_by, made_at_ms)
      select entry_id, 1, gen_random_uuid(), 'laps_down', 1, 'judge', '${actor}', ${waveStartMs + 7_300_000}
      from fixture;

      insert into attempt (name, sqlstate)
      select name, pg_temp.rejected(format($stmt$
          insert into public.race_confirmations (race_id, kind, observer_name, confirmed_by, ruling_watermark)
          values (%L, %L, %L, '${actor}', %L::jsonb)
        $stmt$, wave_id, kind, observer, watermark))
      from fixture cross join lateral (values
        ('missingEntry', 'lap_exceptions', 'Fixture Observer', '{}'),
        ('extraEntry', 'lap_exceptions', 'Fixture Observer',
          jsonb_build_object(entry_id::text, 1, gen_random_uuid()::text, 1)::text),
        ('blankObserver', 'lap_exceptions', '   ', jsonb_build_object(entry_id::text, 1)::text),
        ('arrayWatermark', 'lap_exceptions', 'Fixture Observer', '[]'),
        ('otherKind', 'finish_order', 'Fixture Observer', jsonb_build_object(entry_id::text, 1)::text),
        ('current', 'lap_exceptions', 'Fixture Observer', jsonb_build_object(entry_id::text, 1)::text)
      ) as cases(name, kind, observer, watermark);

      insert into attempt (name, sqlstate) values
        ('truncate', pg_temp.rejected($stmt$truncate public.race_confirmations cascade$stmt$));

      select json_build_object(
        'attempts', (select json_object_agg(name, sqlstate) from attempt),
        'confirmations', (
          select count(*) from public.race_confirmations where race_id = (select wave_id from fixture)
        )
      )::text;
    `));

    expect(observed).toEqual({
      attempts: {
        emptyBeforeRulings: 'accepted',
        missingEntry: '23514',
        extraEntry: '23514',
        blankObserver: '23514',
        arrayWatermark: '23514',
        otherKind: '23514',
        current: 'accepted',
        truncate: '55000',
      },
      confirmations: 2,
    });
  });

  test('finish evidence status covers phone-only, paper-only and tied receipts, one row per device @smoke', () => {
    const start = waveStartMs + 10_800_000;
    const shortPhone = randomUUID();
    const fullPhone = randomUUID();
    const paperOnly = randomUUID();
    const silent = randomUUID();
    const tied = randomUUID();
    const edited = randomUUID();
    const crossing = (device: string, seq: string, at: number, crossingId = 'gen_random_uuid()', version = 1) =>
      `(${crossingId}, ${version}, gen_random_uuid(), (select wave_id from status_fixture), ${at}, ${at},
        0, 'manual', 'accepted', '${device}', '${actorId}', ${seq})`;
    const report = (clientId: string, device: string, count: number, seq: string, at: number, source: string) =>
      `('${clientId}', (select wave_id from status_fixture), '${device}', 'end', ${count}, ${seq}, ${at},
        '${source}', '${actorId}', '2030-04-07 21:00:00+00')`;

    const observed = JSON.parse(psql(`
      begin;
      create temporary table status_fixture as
      with source as (select event_id from public.races where id = '${waveId}'),
           new_wave as (
             insert into public.races (event_id, name, scheduled_start_ms, lap_count)
             select event_id, 'Status wave', ${start}, 10 from source returning id
           ),
           empty_wave as (
             insert into public.races (event_id, name, scheduled_start_ms, lap_count)
             select event_id, 'Empty wave', ${start + 3_600_000}, 10 from source returning id
           )
      select new_wave.id as wave_id, empty_wave.id as empty_wave_id from new_wave, empty_wave;

      insert into public.race_devices (race_id, device_id, role, active_from_ms, active_to_ms)
      select wave_id, device, case when slot = 1 then 'primary' else 'replacement' end,
             ${start}::bigint + (slot - 1) * 10000, case when slot < 5 then ${start}::bigint + slot * 10000 end
      from status_fixture,
        unnest(array['${shortPhone}', '${fullPhone}', '${paperOnly}', '${silent}', '${tied}']::uuid[])
          with ordinality as devices(device, slot);

      insert into public.crossings (
        crossing_id, version, client_id, race_id, captured_at_ms, crossed_at_ms,
        clock_offset_ms, source, state, device_id, operator_id, device_seq
      ) values
        ${crossing(shortPhone, '1', start + 1000)},
        ${crossing(fullPhone, '1', start + 1000)},
        ${crossing(fullPhone, '2', start + 2000)},
        ${crossing(paperOnly, '1', start + 1000, `'${edited}'`)},
        ${crossing(paperOnly, 'null', start + 3000, `'${edited}'`, 2)},
        ${crossing(tied, '1', start + 1000)};

      insert into public.device_wave_events (
        client_id, race_id, device_id, kind, crossing_count, last_seq, captured_at_ms, source, entered_by, received_at
      ) values
        ${report(randomUUID(), shortPhone, 2, '2', start + 5000, 'device')},
        ${report(randomUUID(), fullPhone, 2, '2', start + 5000, 'device')},
        ${report(randomUUID(), paperOnly, 1, 'null', start + 5000, 'paper')},
        ${report('00000000-0000-4000-8000-000000000001', tied, 5, 'null', start + 5000, 'paper')},
        ${report('ffffffff-ffff-4fff-8fff-ffffffffffff', tied, 1, 'null', start + 6000, 'paper')};

      select json_build_object(
        'statuses', (
          select json_object_agg(device_id, status)
          from timing_private.device_finish_evidence_status((select wave_id from status_fixture))
        ),
        'rows', (
          select count(*) from timing_private.device_finish_evidence_status((select wave_id from status_fixture))
        ),
        'emptyWaveRows', (
          select count(*) from timing_private.device_finish_evidence_status((select empty_wave_id from status_fixture))
        ),
        'apiFunctionExecute', (
          select count(*)
          from (values ('anon'), ('authenticated'), ('service_role')) as roles(role_name)
          where has_function_privilege(role_name, 'timing_private.device_finish_evidence_status(uuid)', 'execute')
        )
      )::text;
      rollback;
    `));

    expect(observed).toEqual({
      statuses: {
        [shortPhone]: 'count_mismatch',
        [fullPhone]: 'matched',
        [paperOnly]: 'matched',
        [silent]: 'missing',
        [tied]: 'matched',
      },
      rows: 5,
      emptyWaveRows: 0,
      apiFunctionExecute: 0,
    });
  });

  test('a device binds only to a timer assigned to its event, and revocation keeps crossings @smoke', () => {
    const timer = randomUUID();
    const official = randomUUID();
    const outsider = randomUUID();
    const boundPhone = randomUUID();
    const spare = randomUUID();
    const crossingId = randomUUID();
    const start = waveStartMs + 7_200_000;
    const bind = (device: string, eventExpr: string, user: string, race = 'wave_id') =>
      `pg_temp.rejected($stmt$
        insert into public.race_device_timers (race_id, device_id, event_id, timer_id)
        select ${race}, '${device}', ${eventExpr}, '${user}' from binding_fixture
      $stmt$)`;

    const observed = JSON.parse(psql(`
      ${rejectedFunction}
      insert into auth.users (id) values ('${timer}'), ('${official}'), ('${outsider}');

      create temporary table binding_fixture as
      with source as (select event_id, organization_id from public.races r join public.events e on e.id = r.event_id
                      where r.id = '${waveId}'),
           other_event as (
             insert into public.events (organization_id, name, event_date, venue, timezone, discipline)
             select organization_id, 'Binding Road Day', '2030-05-12', 'Fixture Hills', 'America/Los_Angeles', 'road'
             from source returning id
           ),
           new_wave as (
             insert into public.races (event_id, name, scheduled_start_ms, lap_count)
             select event_id, 'Binding wave', ${start}, 10 from source returning id, event_id
           )
      select new_wave.id as wave_id, new_wave.event_id, other_event.id as other_event_id
      from new_wave, other_event;

      insert into public.race_devices (race_id, device_id, role, active_from_ms, active_to_ms)
      select wave_id, '${boundPhone}'::uuid, 'primary', ${start}::bigint, ${start + 5000}::bigint from binding_fixture
      union all
      select wave_id, '${spare}'::uuid, 'replacement', ${start + 5000}::bigint, null from binding_fixture;

      insert into public.event_staff_assignments (event_id, user_id, role)
      select event_id, '${timer}'::uuid, 'timer' from binding_fixture
      union all select event_id, '${official}'::uuid, 'official' from binding_fixture
      union all select other_event_id, '${outsider}'::uuid, 'timer' from binding_fixture;

      create temporary table attempt (name text primary key, sqlstate text);
      insert into attempt (name, sqlstate) values ('valid', ${bind(boundPhone, 'event_id', timer)});
      insert into attempt (name, sqlstate) values
        ('duplicate', ${bind(boundPhone, 'event_id', timer)}),
        ('official', ${bind(spare, 'event_id', official)}),
        ('otherEventTimer', ${bind(spare, 'event_id', outsider)}),
        ('mismatchedEvent', ${bind(spare, 'other_event_id', outsider)}),
        ('unregisteredDevice', ${bind(randomUUID(), 'event_id', timer)}),
        ('otherWave', ${bind(spare, 'event_id', timer, `'${otherWaveId}'::uuid`)}),
        ('roleOverride', pg_temp.rejected($stmt$
          insert into public.race_device_timers (race_id, device_id, event_id, timer_id, staff_role)
          select wave_id, '${spare}', event_id, '${official}', 'official' from binding_fixture
        $stmt$));

      insert into public.crossings (
        crossing_id, version, client_id, race_id, captured_at_ms, crossed_at_ms,
        clock_offset_ms, source, state, device_id, operator_id
      ) select '${crossingId}', 1, gen_random_uuid(), wave_id, ${start + 1000}, ${start + 1000},
               0, 'manual', 'accepted', '${boundPhone}', '${timer}' from binding_fixture;

      create temporary table before_revoke as
      select count(*) as bindings from public.race_device_timers where timer_id = '${timer}';

      delete from public.event_staff_assignments where user_id = '${timer}' and role = 'timer';

      select json_build_object(
        'valid', (select sqlstate from attempt where name = 'valid'),
        'duplicate', (select sqlstate from attempt where name = 'duplicate'),
        'official', (select sqlstate from attempt where name = 'official'),
        'otherEventTimer', (select sqlstate from attempt where name = 'otherEventTimer'),
        'mismatchedEvent', (select sqlstate from attempt where name = 'mismatchedEvent'),
        'unregisteredDevice', (select sqlstate from attempt where name = 'unregisteredDevice'),
        'otherWave', (select sqlstate from attempt where name = 'otherWave'),
        'roleOverride', (select sqlstate from attempt where name = 'roleOverride'),
        'bindingsBeforeRevoke', (select bindings from before_revoke),
        'bindingsAfterRevoke', (select count(*) from public.race_device_timers where timer_id = '${timer}'),
        'deviceStillRegistered', exists (
          select from public.race_devices where device_id = '${boundPhone}'
        ),
        'crossingOperator', (
          select operator_id from public.crossings where crossing_id = '${crossingId}'
        ),
        'rowSecurity', (
          select relrowsecurity from pg_class where oid = 'public.race_device_timers'::regclass
        ),
        'apiTableGrants', (
          select count(*)
          from (values ('public'), ('anon'), ('authenticated'), ('service_role')) as roles(role_name)
          cross join (values
            ('select'), ('insert'), ('update'), ('delete'), ('truncate'), ('references'), ('trigger')
          ) as privileges(privilege)
          where has_table_privilege(role_name, 'public.race_device_timers', privilege)
        ),
        'timerIndex', (
          select indexdef from pg_indexes
          where schemaname = 'public' and indexname = 'race_device_timers_event_timer_idx'
        )
      )::text;
    `));

    expect(observed).toEqual({
      valid: 'accepted',
      duplicate: '23505',
      official: '23503',
      otherEventTimer: '23503',
      mismatchedEvent: '23503',
      unregisteredDevice: '23503',
      otherWave: '23503',
      roleOverride: '428C9',
      bindingsBeforeRevoke: 1,
      bindingsAfterRevoke: 0,
      deviceStillRegistered: true,
      crossingOperator: timer,
      rowSecurity: true,
      apiTableGrants: 0,
      timerIndex: expect.stringContaining('(event_id, timer_id)'),
    });
  });

  test('wave wrap-up reports a road wave\'s latest gun time and each device\'s evidence in order @smoke', () => {
    const start = waveStartMs + 14_400_000;
    const [firstPhone, secondPhone] = [randomUUID(), randomUUID()].sort();

    const observed = JSON.parse(psql(`
      begin;
      create temporary table wrap_fixture as
      with club as (
             select event.organization_id from public.events as event
             join public.races as race on race.event_id = event.id
             where race.id = '${waveId}'
           ),
           road_event as (
             insert into public.events (organization_id, name, event_date, venue, timezone, discipline)
             select organization_id, 'Fixture Hills', '2030-04-08', 'Fixture Ridge', 'America/Los_Angeles', 'road'
             from club returning id
           ),
           road as (
             insert into public.races (event_id, name, scheduled_start_ms, lap_count)
             select id, 'Road wave', ${start}, 3 from road_event returning id
           ),
           crit as (
             insert into public.races (event_id, name, scheduled_start_ms, lap_count)
             select event_id, 'Unconfirmed crit', ${start}, 10 from public.races where id = '${waveId}'
             returning id
           )
      select road.id as road_id, crit.id as crit_id from road, crit;

      insert into public.race_starts (race_id, version, gun_ms, source, entered_by)
      select road_id, v, gun, 'starter_phone', '${actorId}'
      from wrap_fixture, (values (1, ${start + 900}), (2, ${start + 300}), (3, ${start + 600})) as s(v, gun)
      order by v;

      insert into public.race_devices (race_id, device_id, role, active_from_ms, active_to_ms)
      select road_id, '${secondPhone}'::uuid, 'primary', ${start}::bigint, ${start + 10_000}::bigint from wrap_fixture
      union all
      select road_id, '${firstPhone}'::uuid, 'replacement', ${start + 10_000}, null from wrap_fixture
      union all
      select crit_id, '${firstPhone}'::uuid, 'primary', ${start}, null from wrap_fixture;

      insert into public.device_wave_events (
        client_id, race_id, device_id, kind, crossing_count, last_seq, captured_at_ms, source, entered_by
      )
      select gen_random_uuid(), road_id, '${secondPhone}', 'end', 0, 0, ${start + 5000}, 'device', '${actorId}'
      from wrap_fixture;

      select json_build_object(
        'road', (select to_json(w) from timing_private.wave_wrap_up_evidence((select road_id from wrap_fixture)) as w),
        'crit', (select to_json(w) from timing_private.wave_wrap_up_evidence((select crit_id from wrap_fixture)) as w)
      )::text;
      rollback;
    `));

    expect(observed).toEqual({
      road: {
        discipline: 'road',
        gun_time_ms: start + 600,
        lap_confirmation: 'missing',
        device_evidence: [
          { device_id: firstPhone, status: 'missing' },
          { device_id: secondPhone, status: 'matched' },
        ],
      },
      crit: {
        discipline: 'criterium',
        gun_time_ms: null,
        lap_confirmation: 'missing',
        device_evidence: [{ device_id: firstPhone, status: 'missing' }],
      },
    });
  });

  test('an assigned official loads that wave\'s bibs, crossing versions and wrap-up facts @smoke', () => {
    const official = randomUUID();
    const timer = randomUUID();
    const otherOfficial = randomUUID();
    const phone = randomUUID();
    const crossingId = randomUUID();
    const otherCrossingId = randomUUID();
    const start = waveStartMs + 18_000_000;

    const observed = JSON.parse(psql(`
      begin;
      insert into auth.users (id) values ('${official}'), ('${timer}'), ('${otherOfficial}');

      create temporary table review_fixture as
      with club as (
             select event.organization_id, event.id as event_id
             from public.events as event
             join public.races as race on race.event_id = event.id
             where race.id = '${waveId}'
           ),
           other_event as (
             insert into public.events (organization_id, name, event_date, venue, timezone, discipline)
             select organization_id, 'Other Official Day', '2030-04-09', 'Fixture Park', 'America/Los_Angeles', 'criterium'
             from club returning id
           ),
           review_wave as (
             insert into public.races (event_id, name, scheduled_start_ms, lap_count)
             select event_id, 'Official review wave', ${start}, 8 from club returning id, event_id
           ),
           other_wave as (
             insert into public.races (event_id, name, scheduled_start_ms, lap_count)
             select id, 'Other official wave', ${start}, 8 from other_event returning id, event_id
           )
      select review_wave.id as wave_id, review_wave.event_id,
             other_wave.id as other_wave_id, other_wave.event_id as other_event_id
      from review_wave, other_wave;

      insert into public.race_starts (race_id, version, gun_ms, source, entered_by)
      select wave_id, version, gun, 'starter_phone', '${official}'
      from review_fixture, (values (1, ${start + 900}), (2, ${start + 600})) as starts(version, gun)
      order by version;

      create temporary table review_riders as
      with inserted as (
        insert into public.riders (name) values
          ('Official Review Four'), ('Official Review Twelve'), ('Official Review Other')
        returning id, name
      )
      select id, name from inserted;

      insert into public.categories (race_id, name)
      select wave_id, 'Review A' from review_fixture
      union all select other_wave_id, 'Other A' from review_fixture;

      insert into public.entries (event_id, race_id, category_id, rider_id, bib)
      select fixture.event_id, fixture.wave_id, category.id, rider.id, bibs.bib
      from review_fixture as fixture
      join public.categories as category on category.race_id = fixture.wave_id
      join review_riders as rider on true
      join (values ('Official Review Four', 4), ('Official Review Twelve', 12)) as bibs(rider_name, bib)
        on bibs.rider_name = rider.name
      union all
      select fixture.other_event_id, fixture.other_wave_id, category.id, rider.id, 1
      from review_fixture as fixture
      join public.categories as category on category.race_id = fixture.other_wave_id
      join review_riders as rider on rider.name = 'Official Review Other';

      insert into public.crossings (
        crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms,
        clock_offset_ms, source, state, device_id, operator_id
      ) values
        ('${crossingId}', 1, gen_random_uuid(), (select wave_id from review_fixture), 4,
          ${start + 1000}, ${start + 1000}, 0, 'manual', 'accepted', '${phone}', '${timer}'),
        ('${otherCrossingId}', 1, gen_random_uuid(), (select other_wave_id from review_fixture), 1,
          ${start + 1000}, ${start + 1000}, 0, 'manual', 'accepted', '${phone}', '${timer}');

      insert into public.crossings (
        crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms,
        clock_offset_ms, source, state, device_id, operator_id, deleted
      ) values (
        '${crossingId}', 2, gen_random_uuid(), (select wave_id from review_fixture), 12,
        ${start + 1200}, ${start + 1100}, 0, 'manual', 'accepted', '${phone}', '${timer}', true
      );

      insert into public.event_staff_assignments (event_id, user_id, role)
      select event_id, '${official}'::uuid, 'official' from review_fixture
      union all select event_id, '${timer}'::uuid, 'timer' from review_fixture
      union all select other_event_id, '${otherOfficial}'::uuid, 'official' from review_fixture;

      do $$
      begin
        perform set_config('fixture.review_wave', (select wave_id::text from review_fixture), true);
        perform set_config('fixture.review_other_wave', (select other_wave_id::text from review_fixture), true);
        perform set_config('fixture.review_privileges', (
          select json_build_object(
            'anon', has_function_privilege('anon', 'public.load_official_wave_review(uuid)', 'execute'),
            'public', has_function_privilege('public', 'public.load_official_wave_review(uuid)', 'execute'),
            'serviceRole', has_function_privilege('service_role', 'public.load_official_wave_review(uuid)', 'execute'),
            'authenticated', has_function_privilege('authenticated', 'public.load_official_wave_review(uuid)', 'execute')
          )::text
        ), true);
      end
      $$;

      set local role authenticated;

      do $$
      declare
        wave uuid := current_setting('fixture.review_wave')::uuid;
        other_wave uuid := current_setting('fixture.review_other_wave')::uuid;
        rows jsonb;
        payload jsonb := jsonb_build_object(
          'privileges', current_setting('fixture.review_privileges')::jsonb
        );
      begin
        perform set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid())::text, true);
        select coalesce(jsonb_agg(to_jsonb(review)), '[]'::jsonb) into rows
        from public.load_official_wave_review(wave) as review;
        payload := payload || jsonb_build_object('unassigned', rows);

        perform set_config('request.jwt.claims', json_build_object('sub', '${timer}')::text, true);
        select coalesce(jsonb_agg(to_jsonb(review)), '[]'::jsonb) into rows
        from public.load_official_wave_review(wave) as review;
        payload := payload || jsonb_build_object('timer', rows);

        perform set_config('request.jwt.claims', json_build_object('sub', '${otherOfficial}')::text, true);
        select coalesce(jsonb_agg(to_jsonb(review)), '[]'::jsonb) into rows
        from public.load_official_wave_review(wave) as review;
        payload := payload || jsonb_build_object('otherOfficial', rows);

        perform set_config('request.jwt.claims', '{}', true);
        select coalesce(jsonb_agg(to_jsonb(review)), '[]'::jsonb) into rows
        from public.load_official_wave_review(wave) as review;
        payload := payload || jsonb_build_object('signedOut', rows);

        perform set_config('request.jwt.claims', json_build_object('sub', '${official}')::text, true);
        select coalesce(jsonb_agg(to_jsonb(review)), '[]'::jsonb) into rows
        from public.load_official_wave_review(gen_random_uuid()) as review;
        payload := payload || jsonb_build_object('unknownWave', rows);

        select coalesce(jsonb_agg(to_jsonb(review)), '[]'::jsonb) into rows
        from public.load_official_wave_review(other_wave) as review;
        payload := payload || jsonb_build_object('otherWave', rows);

        select coalesce(jsonb_agg(to_jsonb(review)), '[]'::jsonb) into rows
        from public.load_official_wave_review(wave) as review;
        payload := payload || jsonb_build_object('official', rows, 'waveId', wave);

        perform set_config('fixture.official_review', payload::text, true);
      end
      $$;

      reset role;
      select current_setting('fixture.official_review');
      rollback;
    `));

    const reviewWaveId = observed.waveId;
    expect(observed).toEqual({
      privileges: { anon: false, public: false, serviceRole: false, authenticated: true },
      unassigned: [],
      timer: [],
      otherOfficial: [],
      signedOut: [],
      unknownWave: [],
      otherWave: [],
      waveId: reviewWaveId,
      official: [{
        discipline: 'criterium',
        gun_time_ms: start + 600,
        gun_time_context: {
          version: 2, source: 'starter_phone', event_date: '2030-04-07',
          timezone: 'America/Los_Angeles', locked: false,
        },
        lap_confirmation: 'missing',
        device_evidence: [],
        wave_bibs: [4, 12],
        crossings: [
          {
            race_id: reviewWaveId,
            crossing_id: crossingId,
            version: 1,
            bib: 4,
            crossed_at_ms: start + 1000,
            captured_at_ms: start + 1000,
            unresolved_sprint: false,
            state: 'accepted',
            deleted: false,
            insert_before_crossing_id: null,
          },
          {
            race_id: reviewWaveId,
            crossing_id: crossingId,
            version: 2,
            bib: 12,
            crossed_at_ms: start + 1100,
            captured_at_ms: start + 1200,
            unresolved_sprint: false,
            state: 'accepted',
            deleted: true,
            insert_before_crossing_id: null,
          },
        ],
      }],
    });
  });

  test('the same account sees confirmed and road waves it officials, and not a wave it only times', () => {
    const reviewer = randomUUID();
    const phone = randomUUID();
    const [lowCrossingId, highCrossingId] = [randomUUID(), randomUUID()].sort();
    const placementId = randomUUID();
    const roadCrossingId = randomUUID();
    const timedCrossingId = randomUUID();
    const start = waveStartMs + 21_600_000;

    const observed = JSON.parse(psql(`
      begin;
      insert into auth.users (id) values ('${reviewer}');

      create temporary table review_scope as
      with club as (
             select event.organization_id
             from public.events as event
             join public.races as race on race.event_id = event.id
             where race.id = '${waveId}'
           ),
           crit_event as (
             insert into public.events (organization_id, name, event_date, venue, timezone, discipline)
             select organization_id, 'Official Confirmed Day', '2030-04-10', 'Fixture Park', 'America/Los_Angeles', 'criterium'
             from club returning id
           ),
           road_event as (
             insert into public.events (organization_id, name, event_date, venue, timezone, discipline)
             select organization_id, 'Official Road Day', '2030-04-11', 'Fixture Ridge', 'America/Los_Angeles', 'road'
             from club returning id
           ),
           timed_event as (
             insert into public.events (organization_id, name, event_date, venue, timezone, discipline)
             select organization_id, 'Timed Only Day', '2030-04-12', 'Fixture Loop', 'America/Los_Angeles', 'criterium'
             from club returning id
           ),
           confirmed_wave as (
             insert into public.races (event_id, name, scheduled_start_ms, lap_count)
             select id, 'Confirmed review wave', ${start}, 8 from crit_event returning id, event_id
           ),
           empty_wave as (
             insert into public.races (event_id, name, scheduled_start_ms, lap_count)
             select id, 'Empty review wave', ${start + 3_600_000}, 8 from crit_event returning id
           ),
           road_wave as (
             insert into public.races (event_id, name, scheduled_start_ms, lap_count)
             select id, 'Official road wave', ${start}, 1 from road_event returning id, event_id
           ),
           timed_wave as (
             insert into public.races (event_id, name, scheduled_start_ms, lap_count)
             select id, 'Timer only wave', ${start}, 6 from timed_event returning id, event_id
           )
      select confirmed_wave.id as confirmed_id, confirmed_wave.event_id as crit_event_id,
             empty_wave.id as empty_id,
             road_wave.id as road_id, road_wave.event_id as road_event_id,
             timed_wave.id as timed_id, timed_wave.event_id as timed_event_id
      from confirmed_wave, empty_wave, road_wave, timed_wave;

      insert into public.event_staff_assignments (event_id, user_id, role)
      select crit_event_id, '${reviewer}'::uuid, 'official' from review_scope
      union all select crit_event_id, '${reviewer}'::uuid, 'timer' from review_scope
      union all select road_event_id, '${reviewer}'::uuid, 'official' from review_scope
      union all select timed_event_id, '${reviewer}'::uuid, 'timer' from review_scope;

      insert into public.race_starts (race_id, version, gun_ms, source, entered_by)
      select confirmed_id, version, gun, 'starter_phone', '${reviewer}'
      from review_scope, (values (1, ${start + 900}), (2, ${start + 250})) as starts(version, gun)
      order by version;

      insert into public.race_starts (race_id, version, gun_ms, source, entered_by)
      select road_id, 1, ${start + 40}, 'radio', '${reviewer}' from review_scope;

      insert into public.race_devices (race_id, device_id, role, active_from_ms)
      select confirmed_id, '${phone}', 'primary', ${start} from review_scope;

      insert into public.device_wave_events (
        client_id, race_id, device_id, kind, crossing_count, last_seq, captured_at_ms, source, entered_by
      )
      select gen_random_uuid(), confirmed_id, '${phone}', 'end', 0, 0, ${start + 5000}, 'device', '${reviewer}'
      from review_scope;

      create temporary table review_riders as
      with inserted as (
        insert into public.riders (name) values
          ('Review Bib Three'), ('Review Bib Twenty'), ('Review Road Bib'), ('Review Timed Bib')
        returning id, name
      )
      select id, name from inserted;

      insert into public.categories (race_id, name)
      select confirmed_id, 'Review A' from review_scope
      union all select road_id, 'Road A' from review_scope
      union all select timed_id, 'Timed A' from review_scope;

      insert into public.entries (event_id, race_id, category_id, rider_id, bib)
      select scope.crit_event_id, scope.confirmed_id, category.id, rider.id, bibs.bib
      from review_scope as scope
      join public.categories as category on category.race_id = scope.confirmed_id
      join review_riders as rider on true
      join (values ('Review Bib Twenty', 20), ('Review Bib Three', 3)) as bibs(rider_name, bib)
        on bibs.rider_name = rider.name
      union all
      select scope.road_event_id, scope.road_id, category.id, rider.id, 8
      from review_scope as scope
      join public.categories as category on category.race_id = scope.road_id
      join review_riders as rider on rider.name = 'Review Road Bib'
      union all
      select scope.timed_event_id, scope.timed_id, category.id, rider.id, 99
      from review_scope as scope
      join public.categories as category on category.race_id = scope.timed_id
      join review_riders as rider on rider.name = 'Review Timed Bib';

      insert into public.entry_rulings (entry_id, version, client_id, kind, laps_down, source, made_by, made_at_ms)
      select entry.id, 1, gen_random_uuid(), 'laps_down', 1, 'judge', '${reviewer}', ${start + 1000}
      from public.entries as entry
      join review_scope as scope on entry.race_id = scope.confirmed_id
      where entry.bib = 3;

      insert into public.race_confirmations (race_id, observer_name, confirmed_by, ruling_watermark)
      select scope.confirmed_id, 'Fixture Observer', '${reviewer}', jsonb_build_object(entry.id::text, 1)
      from review_scope as scope
      join public.entries as entry on entry.race_id = scope.confirmed_id and entry.bib = 3;

      insert into public.crossings (
        crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms,
        clock_offset_ms, source, state, device_id, operator_id
      )
      select measured.crossing_id, 1, gen_random_uuid(), scope.confirmed_id, measured.bib,
        measured.captured, measured.crossed, 0, 'manual', 'accepted', '${phone}', '${reviewer}'
      from review_scope as scope
      cross join (values
        ('${lowCrossingId}'::uuid, 3, ${start + 1000}::bigint, ${start + 1000}::bigint),
        ('${highCrossingId}'::uuid, 20, ${start + 2000}::bigint, ${start + 2000}::bigint)
      ) as measured(crossing_id, bib, captured, crossed);

      insert into public.crossings (
        crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms,
        clock_offset_ms, source, state, device_id, operator_id, unresolved_sprint
      )
      select '${highCrossingId}', 2, gen_random_uuid(), confirmed_id, null, ${start + 2100}, ${start + 2000},
        0, 'manual', 'accepted', '${phone}', '${reviewer}', true
      from review_scope;

      insert into public.crossings (
        crossing_id, version, client_id, race_id, bib, captured_at_ms,
        clock_offset_ms, source, state, device_id, operator_id,
        insert_before_crossing_id, insert_before_version
      )
      select '${placementId}', 1, gen_random_uuid(), confirmed_id, 3, ${start + 2200},
        0, 'manual', 'accepted', '${phone}', '${reviewer}', '${lowCrossingId}', 1
      from review_scope;

      insert into public.crossings (
        crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms,
        clock_offset_ms, source, state, device_id, operator_id
      )
      select '${roadCrossingId}'::uuid, 1, gen_random_uuid(), road_id, 8, ${start + 3000}::bigint, ${start + 3000}::bigint,
        0, 'manual', 'accepted', '${phone}'::uuid, '${reviewer}'::uuid
      from review_scope
      union all
      select '${timedCrossingId}'::uuid, 1, gen_random_uuid(), timed_id, 99, ${start + 3000}::bigint, ${start + 3000}::bigint,
        0, 'manual', 'accepted', '${phone}'::uuid, '${reviewer}'::uuid
      from review_scope;

      do $$
      begin
        perform set_config('fixture.confirmed_wave', (select confirmed_id::text from review_scope), true);
        perform set_config('fixture.empty_wave', (select empty_id::text from review_scope), true);
        perform set_config('fixture.road_wave', (select road_id::text from review_scope), true);
        perform set_config('fixture.timed_wave', (select timed_id::text from review_scope), true);
      end
      $$;

      set local role authenticated;

      do $$
      declare
        confirmed uuid := current_setting('fixture.confirmed_wave')::uuid;
        empty_wave uuid := current_setting('fixture.empty_wave')::uuid;
        road uuid := current_setting('fixture.road_wave')::uuid;
        timed uuid := current_setting('fixture.timed_wave')::uuid;
        rows jsonb;
        payload jsonb := jsonb_build_object(
          'confirmedId', confirmed,
          'emptyId', empty_wave,
          'roadId', road,
          'timedId', timed
        );
      begin
        perform set_config('request.jwt.claims', json_build_object('sub', '${reviewer}')::text, true);

        select coalesce(jsonb_agg(to_jsonb(review)), '[]'::jsonb) into rows
        from public.load_official_wave_review(confirmed) as review;
        payload := payload || jsonb_build_object('confirmed', rows);

        select coalesce(jsonb_agg(to_jsonb(review)), '[]'::jsonb) into rows
        from public.load_official_wave_review(empty_wave) as review;
        payload := payload || jsonb_build_object('empty', rows);

        select coalesce(jsonb_agg(to_jsonb(review)), '[]'::jsonb) into rows
        from public.load_official_wave_review(road) as review;
        payload := payload || jsonb_build_object('road', rows);

        select coalesce(jsonb_agg(to_jsonb(review)), '[]'::jsonb) into rows
        from public.load_official_wave_review(timed) as review;
        payload := payload || jsonb_build_object('timedOnly', rows);

        perform set_config('fixture.official_review_scope', payload::text, true);
      end
      $$;

      reset role;
      select current_setting('fixture.official_review_scope');
      rollback;
    `));

    const confirmedId = observed.confirmedId;
    const roadId = observed.roadId;
    const confirmedCrossings = [
      {
        race_id: confirmedId,
        crossing_id: lowCrossingId,
        version: 1,
        bib: 3,
        crossed_at_ms: start + 1000,
        captured_at_ms: start + 1000,
        unresolved_sprint: false,
        state: 'accepted',
        deleted: false,
        insert_before_crossing_id: null,
      },
      {
        race_id: confirmedId,
        crossing_id: highCrossingId,
        version: 1,
        bib: 20,
        crossed_at_ms: start + 2000,
        captured_at_ms: start + 2000,
        unresolved_sprint: false,
        state: 'accepted',
        deleted: false,
        insert_before_crossing_id: null,
      },
      {
        race_id: confirmedId,
        crossing_id: highCrossingId,
        version: 2,
        bib: null,
        crossed_at_ms: start + 2000,
        captured_at_ms: start + 2100,
        unresolved_sprint: true,
        state: 'accepted',
        deleted: false,
        insert_before_crossing_id: null,
      },
      {
        race_id: confirmedId,
        crossing_id: placementId,
        version: 1,
        bib: 3,
        crossed_at_ms: null,
        captured_at_ms: start + 2200,
        unresolved_sprint: false,
        state: 'accepted',
        deleted: false,
        insert_before_crossing_id: lowCrossingId,
      },
    ].sort((left, right) => (
      left.crossing_id < right.crossing_id ? -1 : left.crossing_id > right.crossing_id ? 1 : left.version - right.version
    ));

    expect(observed).toEqual({
      confirmedId,
      emptyId: observed.emptyId,
      roadId,
      timedId: observed.timedId,
      confirmed: [{
        discipline: 'criterium',
        gun_time_ms: start + 250,
        gun_time_context: {
          version: 2, source: 'starter_phone', event_date: '2030-04-10',
          timezone: 'America/Los_Angeles', locked: false,
        },
        lap_confirmation: 'current',
        device_evidence: [{ device_id: phone, status: 'matched' }],
        wave_bibs: [3, 20],
        crossings: confirmedCrossings,
      }],
      empty: [{
        discipline: 'criterium',
        gun_time_ms: null,
        gun_time_context: {
          version: 0, source: null, event_date: '2030-04-10',
          timezone: 'America/Los_Angeles', locked: false,
        },
        lap_confirmation: 'missing',
        device_evidence: [],
        wave_bibs: [],
        crossings: [],
      }],
      road: [{
        discipline: 'road',
        gun_time_ms: start + 40,
        gun_time_context: {
          version: 1, source: 'radio', event_date: '2030-04-11',
          timezone: 'America/Los_Angeles', locked: false,
        },
        lap_confirmation: 'missing',
        device_evidence: [],
        wave_bibs: [8],
        crossings: [{
          race_id: roadId,
          crossing_id: roadCrossingId,
          version: 1,
          bib: 8,
          crossed_at_ms: start + 3000,
          captured_at_ms: start + 3000,
          unresolved_sprint: false,
          state: 'accepted',
          deleted: false,
          insert_before_crossing_id: null,
        }],
      }],
      timedOnly: [],
    });
  });
});
