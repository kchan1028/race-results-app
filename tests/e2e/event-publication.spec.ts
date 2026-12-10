// @covers supabase/migrations/20261210190000_event_publication.sql
// @covers supabase/migrations/20261210191000_public_event_reads.sql
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { expect, test } from '@playwright/test';

const repoRoot = process.cwd();

// Fixed fictional identifiers so each test can address the shared fixture directly.
const ids = {
  clubA: '00000000-0000-4000-8000-0000000000a1',
  clubB: '00000000-0000-4000-8000-0000000000b1',
  ownerA: '00000000-0000-4000-8000-00000000a001',
  ownerB: '00000000-0000-4000-8000-00000000b001',
  official: '00000000-0000-4000-8000-00000000c001',
  event: '00000000-0000-4000-8000-00000000e001',
  draftEvent: '00000000-0000-4000-8000-00000000e002',
  privateEvent: '00000000-0000-4000-8000-00000000e003',
  waveOne: '00000000-0000-4000-8000-00000000f001',
  waveTwo: '00000000-0000-4000-8000-00000000f002',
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

function psqlResult(sql: string) {
  return docker(
    ['exec', '-i', containerId, 'psql', '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '--tuples-only', '--no-align'],
    sql,
  );
}

function psql(sql: string) {
  const result = psqlResult(sql);
  expect(result.status, result.stderr).toBe(0);
  return result.stdout.trim().split('\n').filter((line) => line.length > 0).at(-1) ?? '';
}

// Runs one statement as a signed-in user inside a transaction that is always rolled back.
function asUser(user: string, sql: string) {
  return psqlResult(`begin;
    set local role authenticated;
    select set_config('request.jwt.claims', json_build_object('sub', '${user}')::text, true);
    ${sql};
    rollback;`);
}

function asPublicServer(sql: string) {
  return psql(`begin; set local role race_freeze_executor; ${sql}; rollback;`);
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

const fixture = `
insert into auth.users(id) values ('${ids.ownerA}'), ('${ids.ownerB}'), ('${ids.official}');
insert into public.organizations(id, name) values
  ('${ids.clubA}', 'Synthetic alpha club'), ('${ids.clubB}', 'Synthetic beta club');
insert into public.organization_organizers values ('${ids.clubA}', '${ids.ownerA}'), ('${ids.clubB}', '${ids.ownerB}');
insert into public.events(id, organization_id, name, event_date, venue, timezone, discipline, public_visibility, published) values
  ('${ids.event}', '${ids.clubA}', 'Synthetic harbor race', '2031-05-10', 'Fixture harbor', 'UTC', 'road', true, true),
  ('${ids.draftEvent}', '${ids.clubA}', 'Synthetic harbor draft', '2031-05-11', 'Fixture harbor', 'UTC', 'road', true, false),
  ('${ids.privateEvent}', '${ids.clubA}', 'Synthetic harbor private', '2031-05-12', 'Fixture harbor', 'UTC', 'road', false, true);
insert into public.event_staff_assignments values ('${ids.event}', '${ids.official}', 'official');
insert into public.races(id, event_id, name, scheduled_start_ms, lap_count) values
  ('${ids.waveOne}', '${ids.event}', 'Fixture wave one', 0, 3),
  ('${ids.waveTwo}', '${ids.event}', 'Fixture wave two', 1000, 3);
insert into public.race_starts(race_id, version, gun_ms, source, entered_by) values
  ('${ids.waveOne}', 1, 1100, 'radio', '${ids.ownerA}'),
  ('${ids.waveTwo}', 1, 2100, 'radio', '${ids.ownerA}');
insert into public.result_snapshots(
  race_id, seq, frozen_by, engine_version, gun_time_version,
  crossings_watermark, rulings_watermark, created_after_official_load, device_evidence, scoring_context
) values
  ('${ids.waveOne}', 1, '${ids.official}', 'road-finish-v1', 1, '{}', '{}', false, '[]', '{"devices":[]}'),
  ('${ids.waveTwo}', 1, '${ids.official}', 'road-finish-v1', 1, '{}', '{}', false, '[]', '{"devices":[]}'),
  ('${ids.waveTwo}', 2, '${ids.official}', 'road-finish-v1', 1, '{}', '{}', false, '[]', '{"devices":[]}');
insert into public.events(organization_id, name, event_date, venue, timezone, discipline, public_visibility, published)
  select '${ids.clubB}', format('Paging fixture %s', n), date '2032-01-01' + n, 'Paging park', 'UTC', 'criterium', true, true
  from generate_series(1, 32) as n;
`;

test.describe('Event publication rules', () => {
  test.describe.configure({ mode: 'serial', timeout: 180_000 });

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
    psql(fixture);
  });

  test.afterAll(() => {
    if (containerId) docker(['stop', containerId]);
  });

  test('an owner cannot release a snapshot that belongs to another wave @smoke', () => {
    const crossWave = asUser(ids.ownerA, `select public.set_wave_publication('${ids.waveOne}', 2)`);
    expect(crossWave.status).toBeGreaterThan(0);
    expect(crossWave.stderr).toContain('foreign key');

    const ownWave = asUser(ids.ownerA, `select public.set_wave_publication('${ids.waveTwo}', 2)`);
    expect(ownWave.status, ownWave.stderr).toBe(0);
  });

  test('an owner from another club cannot manage this event @smoke', () => {
    const eventChange = asUser(ids.ownerB, `select public.set_event_publication('${ids.event}', false, false)`);
    expect(eventChange.status).toBeGreaterThan(0);
    expect(eventChange.stderr).toContain('An event owner or club admin must manage visibility.');

    const waveChange = asUser(ids.ownerB, `select public.set_wave_publication('${ids.waveOne}', 1)`);
    expect(waveChange.status).toBeGreaterThan(0);
    expect(waveChange.stderr).toContain('An event owner or club admin must manage results publication.');

    expect(psql(`select public_visibility::text || ':' || published::text from public.events where id = '${ids.event}'`))
      .toBe('true:true');

    const otherClubList = asUser(ids.ownerB, `select count(*) from public.list_my_event_publication() where event_id = '${ids.event}'`);
    expect(otherClubList.status, otherClubList.stderr).toBe(0);
    expect(otherClubList.stdout.trim().split('\n').at(-1)).toBe('0');
  });

  test('the owner list reports released and latest snapshots per wave in start order', () => {
    const listed = psql(`begin;
      set local role authenticated;
      select set_config('request.jwt.claims', json_build_object('sub', '${ids.ownerA}')::text, true);
      select public.set_wave_publication('${ids.waveOne}', 1);
      select waves::text from public.list_my_event_publication() where event_id = '${ids.event}';
      rollback;`);
    const waves = JSON.parse(listed);
    expect(waves).toEqual([
      { id: ids.waveOne, name: 'Fixture wave one', published_snapshot_seq: 1, latest_snapshot_seq: 1 },
      { id: ids.waveTwo, name: 'Fixture wave two', published_snapshot_seq: null, latest_snapshot_seq: 2 },
    ]);
  });

  test('drafts and private events stay out of public search and event pages', () => {
    const listed = asPublicServer(
      "select coalesce(json_agg(name order by name), '[]')::text from timing_private.list_public_events('synthetic harbor', 2031, null, 0)",
    );
    expect(JSON.parse(listed)).toEqual(['Synthetic harbor race']);

    expect(asPublicServer(`select (timing_private.read_public_event('${ids.draftEvent}') is null)::text`)).toBe('true');
    expect(asPublicServer(`select (timing_private.read_public_event('${ids.privateEvent}') is null)::text`)).toBe('true');
  });

  test('public search marks results only after a wave is released', () => {
    expect(asPublicServer(
      "select has_results::text from timing_private.list_public_events('synthetic harbor race', null, null, 0)",
    )).toBe('false');

    const released = psql(`begin;
      update public.races set published_snapshot_seq = 1 where id = '${ids.waveOne}';
      set local role race_freeze_executor;
      select json_build_object(
        'listed', (select has_results from timing_private.list_public_events('synthetic harbor race', null, null, 0)),
        'waves', (select json_agg(wave ->> 'has_results') from jsonb_array_elements(timing_private.read_public_event('${ids.event}') -> 'waves') as wave),
        'released', timing_private.read_public_result('${ids.event}', '${ids.waveOne}') -> 'snapshot' ->> 'snapshotSeq',
        'unreleased', timing_private.read_public_result('${ids.event}', '${ids.waveTwo}') is null
      )::text;
      rollback;`);
    expect(JSON.parse(released)).toEqual({ listed: true, waves: ['true', 'false'], released: '1', unreleased: true });
  });

  test('public search pages hold 31 rows to signal a next page, newest first', () => {
    const page = (offset: number) => JSON.parse(asPublicServer(
      `select coalesce(json_agg(name), '[]')::text from timing_private.list_public_events('paging fixture', null, 'criterium', ${offset})`,
    ));

    const first = page(0);
    expect(first).toHaveLength(31);
    expect(first[0]).toBe('Paging fixture 32');
    expect(page(30)).toEqual(['Paging fixture 2', 'Paging fixture 1']);
    expect(page(-5)).toEqual(first);
  });

  test('frozen replay stays limited to officials and matches the public snapshot', () => {
    const replay = psql(`begin;
      update public.races set published_snapshot_seq = 2 where id = '${ids.waveTwo}';
      select json_build_object(
        'official', timing_private.replay_frozen_wave('${ids.waveTwo}', 2, '${ids.official}'),
        'owner', timing_private.replay_frozen_wave('${ids.waveTwo}', 2, '${ids.ownerA}'),
        'public', timing_private.read_public_result('${ids.event}', '${ids.waveTwo}') -> 'snapshot'
      )::text;
      rollback;`);
    const observed = JSON.parse(replay);
    expect(observed.owner).toBeNull();
    expect(observed.official).toMatchObject({ raceId: ids.waveTwo, snapshotSeq: 2, gunTimeMs: 2100 });
    expect(observed.public).toEqual(observed.official);
  });
});
