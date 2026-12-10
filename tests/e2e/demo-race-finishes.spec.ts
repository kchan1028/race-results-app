// @covers supabase/demo/demo-seed.sql
// @covers supabase/tests/demo/demo_seed.sql
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { expect, test } from '@playwright/test';

const repoRoot = process.cwd();

// The database check and the loader docs both promise these counts.
const FINISH_SUMMARY = 'Demo Hills Road Race: 12 gun times, 387 finishes; Demo Streets Criterium: 12 gun times, 289 finishes; Demo Twilight Criterium: 0 gun times, 0 finishes';

const HILLS_WAVE_1 = "md5('demo:wave:hills:1')::uuid";
const HILLS_WAVE_2 = "md5('demo:wave:hills:2')::uuid";
const STREETS_WAVE_12 = "md5('demo:wave:streets:12')::uuid";
const STAFF = "md5('demo:staff')::uuid";
const STAFF_DEVICE = "md5('demo:staff-device:hills:2')::uuid";
const STAFF_CROSSING = "md5('demo:staff-crossing')::uuid";

type CleanReport = {
  summary: string;
  hillsEntries: number;
  streetsEntries: number;
  twilightEntries: number;
  guns: number;
  finishes: number;
  devices: number;
  maxStartVersion: number;
  maxCrossingVersion: number;
  hills1Finishes: number;
  hills2Finishes: number;
  streets12Finishes: number;
  hillsProSpread: number;
  streetsProSpread: number;
  fingerprint: string;
  problems: string[];
};

type GuardReport = {
  guns: number;
  finishes: number;
  twilightTimed: number;
  hills1GunMs: number;
  hills1Source: string;
  hills1EnteredBy: string;
  hills1Crossings: number;
  hills1Devices: number;
  hills1Entries: number;
  streets12Guns: number;
  streets12Devices: number;
  streets12CrossingId: string;
  streets12CrossingCount: number;
  streets12Crossing: { bib: number; crossed_at_ms: number; device_id: string; operator_id: string };
  hills2Finishes: number;
  hills2GunMs: number;
  hills2ScheduledMs: number;
  hills2Source: string;
  hills2EnteredBy: string;
  hills2Devices: string[];
  hills2FinishDevices: string[];
  hills2Ordered: boolean;
  staffId: string;
  starterId: string;
  staffDeviceId: string;
};

const CLEAN_REPORT = `
select json_build_object(
  'summary', (
    select string_agg(format('%s: %s gun times, %s finishes', event.name, gun_times, finishes), '; ' order by event.event_date)
    from public.events as event
    cross join lateral (
      select count(*) as gun_times from public.race_starts as start
      join public.races as wave on wave.id = start.race_id
      where wave.event_id = event.id
    ) as starts
    cross join lateral (
      select count(*) as finishes from public.crossings as crossing
      join public.races as wave on wave.id = crossing.race_id
      where wave.event_id = event.id and crossing.state = 'accepted'
    ) as crossings
    where event.organization_id = md5('demo:club')::uuid
  ),
  'hillsEntries', (select count(*) from public.entries where event_id = md5('demo:event:hills')::uuid),
  'streetsEntries', (select count(*) from public.entries where event_id = md5('demo:event:streets')::uuid),
  'twilightEntries', (select count(*) from public.entries where event_id = md5('demo:event:twilight')::uuid),
  'guns', (select count(*) from public.race_starts),
  'finishes', (select count(*) from public.crossings),
  'devices', (select count(*) from public.race_devices),
  'maxStartVersion', (select max(version) from public.race_starts),
  'maxCrossingVersion', (select max(version) from public.crossings),
  'hills1Finishes', (select count(*) from public.crossings where race_id = ${HILLS_WAVE_1}),
  'hills2Finishes', (select count(*) from public.crossings where race_id = ${HILLS_WAVE_2}),
  'streets12Finishes', (select count(*) from public.crossings where race_id = ${STREETS_WAVE_12}),
  'hillsProSpread', (
    select max(crossed_at_ms) - min(crossed_at_ms) from public.crossings where race_id = md5('demo:wave:hills:12')::uuid
  ),
  'streetsProSpread', (
    select max(crossed_at_ms) - min(crossed_at_ms) from public.crossings where race_id = ${STREETS_WAVE_12}
  ),
  'fingerprint', (
    select md5(string_agg(row_text, ',' order by row_text)) from (
      select race_id::text || ':' || gun_ms::text || ':' || source || ':' || entered_by::text as row_text
      from public.race_starts
      union all
      select race_id::text || ':' || device_id::text || ':' || role from public.race_devices
      union all
      select race_id::text || ':' || bib::text || ':' || crossed_at_ms::text || ':' || device_seq::text || ':' || state
      from public.crossings
    ) as rows
  ),
  'problems', (
    select coalesce(json_agg(problem order by problem), '[]'::json)
    from (
      select format('gun %s', wave.id) as problem
      from public.races as wave
      join public.events as event on event.id = wave.event_id
      left join public.race_starts as start on start.race_id = wave.id and start.version = 1
      where event.organization_id = md5('demo:club')::uuid
        and event.name <> 'Demo Twilight Criterium'
        and (
          start.gun_ms is distinct from wave.scheduled_start_ms + 60000
          or start.source is distinct from 'starter_phone'
          or start.entered_by is distinct from md5('demo:starter')::uuid
          or (select count(*) from public.race_starts as saved where saved.race_id = wave.id) <> 1
        )
      union all
      select format('device %s', wave.id) as problem
      from public.races as wave
      join public.events as event on event.id = wave.event_id
      where event.name <> 'Demo Twilight Criterium'
        and (
          select count(*) from public.race_devices as device
          where device.race_id = wave.id and device.role = 'primary' and device.active_from_ms = 0
            and device.device_id = md5('demo:device:' || wave.id)::uuid
        ) <> 1
      union all
      select format('twilight %s', wave.id) as problem
      from public.races as wave
      join public.events as event on event.id = wave.event_id
      where event.name = 'Demo Twilight Criterium'
        and (
          exists (select from public.race_devices where race_id = wave.id)
          or exists (select from public.race_starts where race_id = wave.id)
          or exists (select from public.crossings where race_id = wave.id)
        )
      union all
      select format('crossing %s', crossing.crossing_id) as problem
      from public.crossings as crossing
      where crossing.state <> 'accepted'
        or crossing.source <> 'manual'
        or crossing.version <> 1
        or crossing.clock_offset_ms <> 0
        or crossing.captured_at_ms is distinct from crossing.crossed_at_ms
        or crossing.operator_id is distinct from md5('demo:timer')::uuid
        or crossing.device_id is distinct from md5('demo:device:' || crossing.race_id)::uuid
        or crossing.crossed_at_ms <= (
          select start.gun_ms from public.race_starts as start
          where start.race_id = crossing.race_id and start.version = 1
        )
        or not exists (
          select from public.entries as entry
          where entry.race_id = crossing.race_id and entry.bib = crossing.bib
        )
      union all
      select format('order %s', wave.id) as problem
      from public.races as wave
      where exists (select from public.crossings where race_id = wave.id)
        and (
          select array_agg(crossing.device_seq order by crossing.crossed_at_ms, crossing.crossing_id)
          from public.crossings as crossing where crossing.race_id = wave.id
        ) is distinct from (
          select array_agg(place::bigint order by place)
          from generate_series(1, (
            select count(*)::integer from public.crossings where race_id = wave.id
          )) as place
        )
      union all
      select format('gap %s %s', event.discipline, next_crossing.crossed_at_ms - crossing.crossed_at_ms) as problem
      from public.crossings as crossing
      join public.crossings as next_crossing
        on next_crossing.race_id = crossing.race_id
        and next_crossing.version = 1
        and next_crossing.device_seq = crossing.device_seq + 1
      join public.races as wave on wave.id = crossing.race_id
      join public.events as event on event.id = wave.event_id
      where crossing.version = 1
        and (
          (event.discipline = 'road' and next_crossing.crossed_at_ms - crossing.crossed_at_ms <= 2000)
          or (event.discipline = 'criterium'
            and (next_crossing.crossed_at_ms - crossing.crossed_at_ms < 101
              or next_crossing.crossed_at_ms - crossing.crossed_at_ms > 499))
        )
      union all
      select format('duplicate finish %s %s', race_id, bib) as problem
      from public.crossings
      where version = 1
      group by race_id, bib
      having count(*) > 1
      union all
      select format('extra finishes %s', wave.id) as problem
      from public.races as wave
      where (select count(*) from public.crossings where race_id = wave.id)
        > (select count(*) from public.entries where race_id = wave.id)
    ) as found
  )
)::text
`;

const GUARD_REPORT = `
select json_build_object(
  'guns', (select count(*) from public.race_starts),
  'finishes', (select count(*) from public.crossings),
  'twilightTimed', (
    select count(*) from public.race_starts as start
    join public.races as wave on wave.id = start.race_id
    join public.events as event on event.id = wave.event_id
    where event.name = 'Demo Twilight Criterium'
  ) + (
    select count(*) from public.crossings as crossing
    join public.races as wave on wave.id = crossing.race_id
    join public.events as event on event.id = wave.event_id
    where event.name = 'Demo Twilight Criterium'
  ),
  'hills1GunMs', (select gun_ms from public.race_starts where race_id = ${HILLS_WAVE_1}),
  'hills1Source', (select source from public.race_starts where race_id = ${HILLS_WAVE_1}),
  'hills1EnteredBy', (select entered_by::text from public.race_starts where race_id = ${HILLS_WAVE_1}),
  'hills1Crossings', (select count(*) from public.crossings where race_id = ${HILLS_WAVE_1}),
  'hills1Devices', (select count(*) from public.race_devices where race_id = ${HILLS_WAVE_1}),
  'hills1Entries', (select count(*) from public.entries where race_id = ${HILLS_WAVE_1}),
  'streets12Guns', (select count(*) from public.race_starts where race_id = ${STREETS_WAVE_12}),
  'streets12Devices', (select count(*) from public.race_devices where race_id = ${STREETS_WAVE_12}),
  'streets12CrossingId', (select crossing_id::text from public.crossings where race_id = ${STREETS_WAVE_12}),
  'streets12CrossingCount', (select count(*) from public.crossings where race_id = ${STREETS_WAVE_12}),
  'streets12Crossing', (select json_build_object('bib', bib, 'crossed_at_ms', crossed_at_ms, 'device_id', device_id, 'operator_id', operator_id) from public.crossings where race_id = ${STREETS_WAVE_12}),
  'hills2Finishes', (select count(*) from public.crossings where race_id = ${HILLS_WAVE_2}),
  'hills2GunMs', (select gun_ms from public.race_starts where race_id = ${HILLS_WAVE_2}),
  'hills2ScheduledMs', (select scheduled_start_ms from public.races where id = ${HILLS_WAVE_2}),
  'hills2Source', (select source from public.race_starts where race_id = ${HILLS_WAVE_2}),
  'hills2EnteredBy', (select entered_by::text from public.race_starts where race_id = ${HILLS_WAVE_2}),
  'hills2Devices', (select coalesce(json_agg(device_id::text order by device_id::text), '[]'::json)
    from public.race_devices where race_id = ${HILLS_WAVE_2}),
  'hills2FinishDevices', (select coalesce(json_agg(distinct device_id::text), '[]'::json)
    from public.crossings where race_id = ${HILLS_WAVE_2}),
  'hills2Ordered', (
    select coalesce(bool_and(next_crossing.crossed_at_ms > crossing.crossed_at_ms), false)
    from public.crossings as crossing
    join public.crossings as next_crossing
      on next_crossing.race_id = crossing.race_id and next_crossing.device_seq = crossing.device_seq + 1
    where crossing.race_id = ${HILLS_WAVE_2}
  ),
  'staffId', ${STAFF}::text,
  'starterId', md5('demo:starter')::uuid::text,
  'staffDeviceId', ${STAFF_DEVICE}::text,
  'staffCrossingId', ${STAFF_CROSSING}::text,
  'staffCrossingDevice', md5('demo:staff-device')::uuid::text
)::text
`;

type CommandResult = {
  status: number | null;
  stdout: string;
  stderr: string;
};

let containerId = '';
let clean: CleanReport;

function docker(args: string[], input?: string): CommandResult {
  const result = spawnSync('docker', args, { input, encoding: 'utf8' });
  return {
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: `${result.stderr ?? ''}${result.error ? result.error.message : ''}`,
  };
}

function psql(sql: string, database = 'postgres') {
  const result = docker(
    ['exec', '-i', containerId, 'psql', '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', database, '--tuples-only', '--no-align'],
    sql,
  );
  expect(result.status, result.stderr).toBe(0);
  return result.stdout.trim().split('\n').filter((line) => line.length > 0).at(-1) ?? '';
}

function loadSeed(database: string) {
  const seed = readFileSync(path.join(repoRoot, 'supabase/demo/demo-seed.sql'), 'utf8');
  const result = docker(
    ['exec', '-i', containerId, 'psql', '-X', '-q', '-v', 'ON_ERROR_STOP=1', '--single-transaction', '-f', '-', '-U', 'postgres', '-d', database],
    seed,
  );
  expect(result.status, result.stderr).toBe(0);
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

test.describe('loaded demo weekend', () => {
  test.describe.configure({ mode: 'serial', timeout: 240_000 });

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
    psql('create database guard template postgres');
    loadSeed('postgres');
  });

  test.afterAll(() => {
    if (containerId) docker(['stop', containerId]);
  });

  test('each weekend wave has a gun and an accepted finish order, and twilight is untimed', () => {
    clean = JSON.parse(psql(CLEAN_REPORT)) as CleanReport;

    expect(clean.summary).toBe(FINISH_SUMMARY);
    expect(clean.hillsEntries).toBe(418);
    expect(clean.streetsEntries).toBe(313);
    expect(clean.twilightEntries).toBe(0);
    expect(clean.guns).toBe(24);
    expect(clean.finishes).toBe(387 + 289);
    expect(clean.devices).toBe(24);
    expect(clean.maxStartVersion).toBe(1);
    expect(clean.maxCrossingVersion).toBe(1);
    expect(clean.hills1Finishes).toBeGreaterThan(10);
    expect(clean.hills2Finishes).toBeGreaterThan(10);
    expect(clean.streets12Finishes).toBeGreaterThan(10);
    expect(clean.hillsProSpread).toBeGreaterThan(60_000);
    expect(clean.streetsProSpread).toBeGreaterThan(1_000);
    expect(clean.streetsProSpread).toBeLessThan(20_000);
    expect(clean.problems).toEqual([]);
  });

  test('loading the demo weekend again does not add guns, devices or finishes', () => {
    loadSeed('postgres');
    const again = JSON.parse(psql(CLEAN_REPORT)) as CleanReport;

    expect(again.fingerprint).toBe(clean.fingerprint);
    expect(again.guns).toBe(clean.guns);
    expect(again.finishes).toBe(clean.finishes);
    expect(again.devices).toBe(clean.devices);
    expect(again.maxStartVersion).toBe(1);
    expect(again.maxCrossingVersion).toBe(1);
    expect(again.problems).toEqual([]);
  });

  test('a wave that already has a gun, a crossing, or a primary device is not retimed', () => {
    psql(`
      insert into public.organizations (id, name)
      values (md5('demo:club')::uuid, 'Demo Cycling Club');
      insert into public.events (id, organization_id, name, event_date, venue, timezone, discipline) values
        (md5('demo:event:hills')::uuid, md5('demo:club')::uuid, 'Demo Hills Road Race', '2030-04-13', 'Demo Ridge Loop', 'America/Los_Angeles', 'road'),
        (md5('demo:event:streets')::uuid, md5('demo:club')::uuid, 'Demo Streets Criterium', '2030-04-14', 'Demo Civic Center', 'America/Los_Angeles', 'criterium');
      insert into public.races (id, event_id, name, scheduled_start_ms, lap_count) values
        (${HILLS_WAVE_1}, md5('demo:event:hills')::uuid, 'Novice', 3600000, 3),
        (${HILLS_WAVE_2}, md5('demo:event:hills')::uuid, 'Masters 3/4', 3600000, 4),
        (${STREETS_WAVE_12}, md5('demo:event:streets')::uuid, 'Pro/1/2', 3600000, 40);
      insert into public.race_starts (race_id, version, gun_ms, source, entered_by)
      values (${HILLS_WAVE_1}, 1, 42, 'radio', ${STAFF});
      insert into public.crossings (
        crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms,
        clock_offset_ms, source, state, device_id, operator_id, device_seq
      ) values (
        ${STAFF_CROSSING}, 1, md5('demo:staff-client')::uuid, ${STREETS_WAVE_12}, 1201, 5000, 5000,
        0, 'manual', 'accepted', md5('demo:staff-device')::uuid, ${STAFF}, 1
      );
      insert into public.race_devices (race_id, device_id, role, active_from_ms)
      values (${HILLS_WAVE_2}, ${STAFF_DEVICE}, 'primary', 0);
    `, 'guard');
    loadSeed('guard');
    const guard = JSON.parse(psql(GUARD_REPORT, 'guard')) as GuardReport & { staffCrossingId: string; staffCrossingDevice: string };

    expect(guard.hills1GunMs).toBe(42);
    expect(guard.hills1Source).toBe('radio');
    expect(guard.hills1EnteredBy).toBe(guard.staffId);
    expect(guard.hills1Crossings).toBe(0);
    expect(guard.hills1Devices).toBe(0);
    expect(guard.hills1Entries).toBeGreaterThan(10);

    expect(guard.streets12Guns).toBe(0);
    expect(guard.streets12Devices).toBe(0);
    expect(guard.streets12CrossingCount).toBe(1);
    expect(guard.streets12CrossingId).toBe(guard.staffCrossingId);
    expect(guard.streets12Crossing).toEqual({
      bib: 1201, crossed_at_ms: 5000, device_id: guard.staffCrossingDevice, operator_id: guard.staffId,
    });

    expect(guard.hills2Devices).toEqual([guard.staffDeviceId]);
    expect(guard.hills2FinishDevices).toEqual([guard.staffDeviceId]);
    expect(guard.hills2Finishes).toBe(clean.hills2Finishes);
    expect(guard.hills2GunMs).toBe(guard.hills2ScheduledMs + 60_000);
    expect(guard.hills2Source).toBe('starter_phone');
    expect(guard.hills2EnteredBy).toBe(guard.starterId);
    expect(guard.hills2Ordered).toBe(true);

    expect(guard.guns).toBe(23);
    expect(guard.finishes).toBe(clean.finishes - clean.hills1Finishes - clean.streets12Finishes + 1);
    expect(guard.twilightTimed).toBe(0);
  });
});
