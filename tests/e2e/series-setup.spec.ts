// @covers supabase/migrations/20261225130000_series_setup.sql
// @covers supabase/tests/series_setup.sql
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { expect, test } from '@playwright/test';

const repoRoot = process.cwd();
const organizerRefusal = '42501 You must be assigned to organize events for this club.';
const staleSetup = 'P0016 This series changed. Reload it before saving.';
const foreignEvent = '23503 Choose events from this club.';
const pointsRefusal = '22023 List the points for each place, from 0 to 10,000, for up to 200 places.';
const nameRefusal = '22023 Enter a name for the series.';
const multiplierRefusal = '22023 Each event needs a multiplier from 1 to 10.';
const oneSeries = '23505 An event can belong to only one series, once.';

type SeriesEvent = { id: string; multiplier: number };
type SeriesSetup = {
  id: string;
  name: string;
  version: number;
  points: { place: number; points: number }[];
  tie_breaks: string[];
  events: SeriesEvent[];
};
type ClubEvent = { id: string; name: string; event_date: string; series_id: string | null };
type ListedClub = {
  organization_id: string;
  organization_name: string;
  series: SeriesSetup[];
  events: ClubEvent[];
};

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

function saveCall(
  organizationId: string,
  seriesId: string,
  nameSql: string,
  pointsSql: string,
  rulesSql: string,
  eventsSql: string,
  version: number,
) {
  return `public.save_series_setup('${organizationId}'::uuid, '${seriesId}'::uuid, ${nameSql}, ${pointsSql}, ${rulesSql}, ${eventsSql}, ${version})`;
}

function asUser(userId: string) {
  return `perform set_config('request.jwt.claims', json_build_object('sub', '${userId}')::text, true);`;
}

function record(key: string, call: string) {
  return `
    begin
      perform ${call};
      outcome := 'ok';
    exception when others then
      outcome := sqlstate || ' ' || sqlerrm;
    end;
    report := report || jsonb_build_object('${key}', to_jsonb(outcome));
  `;
}

function recordRows(key: string) {
  return `
    report := report || jsonb_build_object('${key}', coalesce((
      select jsonb_agg(to_jsonb(listed)) from public.list_my_series_setup() as listed
    ), '[]'::jsonb));
  `;
}

function orderedSeries(series: SeriesSetup[]) {
  return series.map((item) => ({
    ...item,
    events: [...item.events].sort((left, right) => left.id.localeCompare(right.id)),
  }));
}

function run(body: string) {
  const payload = psql(`
    begin;
    create temp table series_setup_report (payload jsonb);
    do $body$
    declare
      report jsonb := '{}'::jsonb;
      outcome text;
    begin
      ${body}
      reset role;
      insert into series_setup_report values (report);
    end
    $body$;
    select payload from series_setup_report;
    commit;
  `);
  return JSON.parse(payload) as Record<string, unknown>;
}

function clubFixture(clubName: string) {
  const clubId = randomUUID();
  const ownerId = randomUUID();
  const hillsId = randomUUID();
  const streetsId = randomUUID();
  const inserts = `
    insert into auth.users (id) values ('${ownerId}');
    insert into public.organizations (id, name) values ('${clubId}', '${clubName}');
    insert into public.organization_organizers (organization_id, user_id) values ('${clubId}', '${ownerId}');
    insert into public.events (id, organization_id, name, event_date, venue, timezone, discipline) values
      ('${hillsId}', '${clubId}', 'Setup hills', '2030-04-06', 'Fixture park', 'UTC', 'road'),
      ('${streetsId}', '${clubId}', 'Setup streets', '2030-04-07', 'Fixture park', 'UTC', 'criterium');
  `;
  return { clubId, ownerId, hillsId, streetsId, inserts };
}

function holdClubSaveLock(clubId: string) {
  const child: ChildProcess = spawn('docker', [
    'exec', '-i', containerId,
    'psql', '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres',
  ]);
  child.stdout?.resume();
  child.stderr?.resume();
  child.on('error', () => {});
  child.stdin?.end(`
    begin;
    select pg_advisory_xact_lock(hashtextextended('save_series_setup:' || '${clubId}'::uuid::text, 0));
    select pg_sleep(30) where 'series-setup-lock-hold' <> '';
    commit;
  `);
  return child;
}

function waitForLockHolder() {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const count = psql(`
      select count(*) from pg_stat_activity
      where state = 'active' and query like '%' || 'pg_sleep' || '(30)%';
    `);
    if (count === '1') return;
    spawnSync('sleep', ['0.1']);
  }
  throw new Error('The club save lock was not held.');
}

function releaseLockHolder(child: ChildProcess) {
  psql(`
    select pg_terminate_backend(pid) from pg_stat_activity
    where query like '%' || 'pg_sleep' || '(30)%';
  `);
  child.kill('SIGKILL');
}

test.describe('series setup', () => {
  test.describe.configure({ timeout: 180_000 });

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

  test('an organizer saves a trimmed series and an exact retry keeps that version @smoke', () => {
    const { clubId, ownerId, hillsId, streetsId, inserts } = clubFixture('Series setup club');
    const seriesId = randomUUID();
    const created = saveCall(
      clubId,
      seriesId,
      "' Spring series '",
      'array[20, 17, 17]',
      "array['most wins', 'best last result']",
      `jsonb_build_array(jsonb_build_object('id', '${hillsId}', 'multiplier', 1), jsonb_build_object('id', '${streetsId}', 'multiplier', 2))`,
      0,
    );
    const retried = saveCall(
      clubId,
      seriesId,
      "'Spring series'",
      'array[20, 17, 17]',
      "array['most wins', 'best last result']",
      `jsonb_build_array(jsonb_build_object('id', '${streetsId}', 'multiplier', 2), jsonb_build_object('id', '${hillsId}', 'multiplier', 1))`,
      0,
    );

    const report = run(`
      ${inserts}
      set local role authenticated;
      ${asUser(ownerId)}
      ${record('created', created)}
      ${record('retried', retried)}
      ${recordRows('rows')}
    `);
    const rows = report.rows as ListedClub[];

    expect(report.created).toBe('ok');
    expect(report.retried).toBe('ok');
    expect(rows).toHaveLength(1);
    expect(rows[0].organization_id).toBe(clubId);
    expect(rows[0].organization_name).toBe('Series setup club');
    expect(orderedSeries(rows[0].series)).toEqual([{
      id: seriesId,
      name: 'Spring series',
      version: 1,
      points: [
        { place: 1, points: 20 },
        { place: 2, points: 17 },
        { place: 3, points: 17 },
      ],
      tie_breaks: ['most wins', 'best last result'],
      events: [
        { id: hillsId, multiplier: 1 },
        { id: streetsId, multiplier: 2 },
      ].sort((left, right) => left.id.localeCompare(right.id)),
    }]);
    expect(rows[0].events).toEqual([
      { id: hillsId, name: 'Setup hills', event_date: '2030-04-06', series_id: seriesId },
      { id: streetsId, name: 'Setup streets', event_date: '2030-04-07', series_id: seriesId },
    ]);
  });

  test('a newer edit sticks, and a stale or differently placed retry does not replace it @smoke', () => {
    const { clubId, ownerId, hillsId, streetsId, inserts } = clubFixture('Series edit club');
    const seriesId = randomUUID();
    const created = saveCall(
      clubId,
      seriesId,
      "'Spring series'",
      'array[20, 17, 17]',
      "array['most wins', 'best last result']",
      `jsonb_build_array(jsonb_build_object('id', '${hillsId}', 'multiplier', 1), jsonb_build_object('id', '${streetsId}', 'multiplier', 2))`,
      0,
    );
    const edited = saveCall(
      clubId,
      seriesId,
      "'Summer series'",
      'array[10, 5]',
      "array['best last result']",
      `jsonb_build_array(jsonb_build_object('id', '${streetsId}', 'multiplier', 10))`,
      1,
    );
    const stale = saveCall(
      clubId,
      seriesId,
      "'Spring series'",
      'array[20, 17, 17]',
      "array['most wins', 'best last result']",
      `jsonb_build_array(jsonb_build_object('id', '${hillsId}', 'multiplier', 1), jsonb_build_object('id', '${streetsId}', 'multiplier', 2))`,
      0,
    );

    const report = run(`
      ${inserts}
      set local role authenticated;
      ${asUser(ownerId)}
      ${record('created', created)}
      ${record('edited', edited)}
      ${record('retriedEdit', edited)}
      ${recordRows('afterEdit')}
      ${record('stale', stale)}
      ${recordRows('afterStale')}
      reset role;
      update public.series_points set place = 3 where series_id = '${seriesId}' and place = 2;
      set local role authenticated;
      ${asUser(ownerId)}
      ${record('differentPlaces', edited)}
      ${recordRows('afterPlaces')}
    `);
    const afterEdit = (report.afterEdit as ListedClub[])[0];
    const afterStale = (report.afterStale as ListedClub[])[0];
    const afterPlaces = (report.afterPlaces as ListedClub[])[0];
    const summer = {
      id: seriesId,
      name: 'Summer series',
      version: 2,
      points: [
        { place: 1, points: 10 },
        { place: 2, points: 5 },
      ],
      tie_breaks: ['best last result'],
      events: [{ id: streetsId, multiplier: 10 }],
    };

    expect(report.created).toBe('ok');
    expect(report.edited).toBe('ok');
    // The lost reply still names the version from before this edit. The saved setup matches, so it stays.
    expect(report.retriedEdit).toBe('ok');
    expect(orderedSeries(afterEdit.series)).toEqual([summer]);
    expect(afterEdit.events).toEqual([
      { id: hillsId, name: 'Setup hills', event_date: '2030-04-06', series_id: null },
      { id: streetsId, name: 'Setup streets', event_date: '2030-04-07', series_id: seriesId },
    ]);
    expect(report.stale).toBe(staleSetup);
    expect(afterStale.series).toEqual(afterEdit.series);
    // Points at 1st and 3rd are not the setup that awarded them to 1st and 2nd.
    expect(report.differentPlaces).toBe(staleSetup);
    expect(orderedSeries(afterPlaces.series)).toEqual([{
      ...summer,
      points: [
        { place: 1, points: 10 },
        { place: 3, points: 5 },
      ],
    }]);
  });

  test('a timer, another club, a missing series, and another club\'s event are refused alike', () => {
    const club = clubFixture('Series owner club');
    const other = clubFixture('Other setup club');
    const timerId = randomUUID();
    const seriesId = randomUUID();
    const otherSeriesId = randomUUID();
    const missingId = randomUUID();
    const saved = saveCall(
      club.clubId,
      seriesId,
      "'Spring series'",
      'array[20]',
      'array[]::text[]',
      `jsonb_build_array(jsonb_build_object('id', '${club.hillsId}', 'multiplier', 1))`,
      0,
    );
    const foreign = (version: number) => saveCall(
      club.clubId,
      seriesId,
      "'Taken'",
      'array[20]',
      "'{}'::text[]",
      `jsonb_build_array(jsonb_build_object('id', '${other.hillsId}', 'multiplier', 1))`,
      version,
    );

    const report = run(`
      ${club.inserts}
      ${other.inserts}
      insert into auth.users (id) values ('${timerId}');
      insert into public.event_staff_assignments (event_id, user_id, role)
        values ('${club.hillsId}', '${timerId}', 'timer');
      set local role authenticated;
      ${asUser(club.ownerId)}
      ${record('created', saved)}
      ${recordRows('ownerRows')}
      ${asUser(timerId)}
      ${recordRows('timerRows')}
      ${record('timerSave', saveCall(club.clubId, seriesId, "'Timer series'", 'array[20]', "'{}'", "'[]'::jsonb", 1))}
      ${asUser(other.ownerId)}
      ${recordRows('otherRows')}
      ${record('otherClubSave', saveCall(club.clubId, seriesId, "'Taken'", 'array[20]', "'{}'", "'[]'::jsonb", 1))}
      ${record('movedSeries', saveCall(other.clubId, seriesId, "'Taken'", 'array[20]', "'{}'", "'[]'::jsonb", 1))}
      ${asUser(club.ownerId)}
      ${record('foreignEvent', foreign(1))}
      ${asUser(other.ownerId)}
      ${record('otherSeries', saveCall(
        other.clubId,
        otherSeriesId,
        "'Other series'",
        'array[20]',
        "'{}'",
        `jsonb_build_array(jsonb_build_object('id', '${other.hillsId}', 'multiplier', 1))`,
        0,
      ))}
      ${asUser(club.ownerId)}
      ${record('foreignEventInSeries', foreign(1))}
      ${record('missing', saveCall(club.clubId, missingId, "'Taken'", 'array[20]', "'{}'", "'[]'::jsonb", 1))}
      ${record('foreignSeries', saveCall(club.clubId, otherSeriesId, "'Taken'", 'array[20]', "'{}'", "'[]'::jsonb", 1))}
      ${recordRows('ownerAfter')}
    `);
    const ownerRows = report.ownerRows as ListedClub[];
    const otherRows = report.otherRows as ListedClub[];
    const ownerAfter = report.ownerAfter as ListedClub[];

    expect(report.created).toBe('ok');
    expect(report.timerRows).toEqual([]);
    expect(report.timerSave).toBe(organizerRefusal);
    expect(otherRows).toHaveLength(1);
    expect(otherRows[0].series).toEqual([]);
    expect(report.otherClubSave).toBe(organizerRefusal);
    expect(report.movedSeries).toBe(organizerRefusal);
    expect(report.foreignEvent).toBe(foreignEvent);
    expect(report.otherSeries).toBe('ok');
    expect(report.foreignEventInSeries).toBe(report.foreignEvent);
    expect(report.missing).toBe(organizerRefusal);
    expect(report.foreignSeries).toBe(report.missing);
    expect(ownerAfter[0].series).toEqual(ownerRows[0].series);
  });

  test('a refused save leaves the setup unchanged', () => {
    const { clubId, ownerId, hillsId, streetsId, inserts } = clubFixture('Series refusal club');
    const other = clubFixture('Series refusal other club');
    const seriesId = randomUUID();
    const secondSeriesId = randomUUID();
    const rangeSeriesId = randomUUID();
    const saved = saveCall(
      clubId,
      seriesId,
      "'Spring series'",
      'array[20]',
      'array[]::text[]',
      `jsonb_build_array(jsonb_build_object('id', '${streetsId}', 'multiplier', 1))`,
      0,
    );
    const refused = [
      ['blank', saveCall(clubId, seriesId, "' '", 'array[20]', 'array[]::text[]', "'[]'::jsonb", 1), nameRefusal],
      ['whitespace', saveCall(clubId, seriesId, "E'\\t\\r\\n'", 'array[20]', 'array[]::text[]', "'[]'::jsonb", 1), nameRefusal],
      ['noPoints', saveCall(clubId, seriesId, "'Bad'", 'array[]::integer[]', 'array[]::text[]', "'[]'::jsonb", 1), pointsRefusal],
      ['negativePoints', saveCall(clubId, seriesId, "'Bad'", 'array[-1]', 'array[]::text[]', "'[]'::jsonb", 1), pointsRefusal],
      ['nullPoint', saveCall(clubId, seriesId, "'Bad'", 'array[20, null]::integer[]', 'array[]::text[]', "'[]'::jsonb", 1), pointsRefusal],
      ['hugePoints', saveCall(clubId, seriesId, "'Bad'", 'array[10001]', 'array[]::text[]', "'[]'::jsonb", 1), pointsRefusal],
      ['tooManyPlaces', saveCall(clubId, seriesId, "'Bad'", 'array_fill(1, array[201])', 'array[]::text[]', "'[]'::jsonb", 1), pointsRefusal],
      ['unknownRule', saveCall(clubId, seriesId, "'Bad'", 'array[20]', "array['most seconds']", "'[]'::jsonb", 1), '23514'],
      ['zeroMultiplier', saveCall(clubId, seriesId, "'Bad'", 'array[20]', 'array[]::text[]', `jsonb_build_array(jsonb_build_object('id', '${hillsId}', 'multiplier', 0))`, 1), multiplierRefusal],
      ['largeMultiplier', saveCall(clubId, seriesId, "'Bad'", 'array[20]', 'array[]::text[]', `jsonb_build_array(jsonb_build_object('id', '${hillsId}', 'multiplier', 11))`, 1), multiplierRefusal],
      ['repeatedEvent', saveCall(clubId, seriesId, "'Bad'", 'array[20]', 'array[]::text[]', `jsonb_build_array(jsonb_build_object('id', '${hillsId}', 'multiplier', 1), jsonb_build_object('id', '${hillsId}', 'multiplier', 1))`, 1), oneSeries],
      ['foreignEvent', saveCall(clubId, seriesId, "'Bad'", 'array[20]', 'array[]::text[]', `jsonb_build_array(jsonb_build_object('id', '${other.hillsId}', 'multiplier', 1))`, 1), foreignEvent],
      ['secondSeries', saveCall(clubId, secondSeriesId, "'Second series'", 'array[20]', "'{}'", `jsonb_build_array(jsonb_build_object('id', '${streetsId}', 'multiplier', 1))`, 0), oneSeries],
    ] as const;
    const accepted = saveCall(
      clubId,
      rangeSeriesId,
      "'Range series'",
      'array[0, 10000]',
      'array[]::text[]',
      `jsonb_build_array(jsonb_build_object('id', '${hillsId}', 'multiplier', 10))`,
      0,
    );

    const report = run(`
      ${inserts}
      ${other.inserts}
      set local role authenticated;
      ${asUser(ownerId)}
      ${record('created', saved)}
      ${recordRows('before')}
      ${refused.map(([key, call]) => record(key, call)).join('\n')}
      ${recordRows('after')}
      ${record('accepted', accepted)}
      ${recordRows('acceptedRows')}
    `);

    expect(report.created).toBe('ok');
    for (const [key, , expected] of refused) {
      const outcome = report[key] as string;
      expect(outcome.startsWith('23514') ? '23514' : outcome).toBe(expected);
    }
    expect((report.after as ListedClub[])[0].series).toEqual((report.before as ListedClub[])[0].series);
    expect(report.accepted).toBe('ok');
    const acceptedSeries = ((report.acceptedRows as ListedClub[])[0].series).find((item) => item.id === rangeSeriesId);
    expect(acceptedSeries).toEqual({
      id: rangeSeriesId,
      name: 'Range series',
      version: 1,
      points: [
        { place: 1, points: 0 },
        { place: 2, points: 10000 },
      ],
      tie_breaks: [],
      events: [{ id: hillsId, multiplier: 10 }],
    });
  });

  test('one club saves while another club holds the save lock', () => {
    const club = clubFixture('Locked setup club');
    const other = clubFixture('Unlocked setup club');
    const seriesId = randomUUID();
    const otherSeriesId = randomUUID();
    const created = saveCall(club.clubId, seriesId, "'Locked series'", 'array[20]', "'{}'", "'[]'::jsonb", 0);

    const setup = run(`
      ${club.inserts}
      ${other.inserts}
      set local role authenticated;
      ${asUser(club.ownerId)}
      ${record('created', created)}
    `);
    expect(setup.created).toBe('ok');

    const holder = holdClubSaveLock(club.clubId);
    try {
      waitForLockHolder();
      const report = run(`
        set local role authenticated;
        set local lock_timeout = '500ms';
        ${asUser(other.ownerId)}
        ${record('otherSave', saveCall(other.clubId, otherSeriesId, "'Other series'", 'array[20]', "'{}'", `jsonb_build_array(jsonb_build_object('id', '${other.hillsId}', 'multiplier', 1))`, 0))}
        ${recordRows('otherRows')}
        ${asUser(club.ownerId)}
        ${record('blocked', saveCall(club.clubId, seriesId, "'Renamed series'", 'array[20]', "'{}'", "'[]'::jsonb", 1))}
        ${recordRows('rows')}
      `);
      const otherRows = report.otherRows as ListedClub[];
      const rows = report.rows as ListedClub[];

      expect(report.otherSave).toBe('ok');
      expect(otherRows[0].series.map((item) => item.name)).toEqual(['Other series']);
      expect(report.blocked).toBe('55P03 canceling statement due to lock timeout');
      expect(rows[0].series.map((item) => [item.name, item.version])).toEqual([['Locked series', 1]]);
    } finally {
      releaseLockHolder(holder);
    }
  });

  test('the series setup database script passes', () => {
    psql(readFileSync(path.join(repoRoot, 'supabase/tests/series_setup.sql'), 'utf8'));
  });
});
