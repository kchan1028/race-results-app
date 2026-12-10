// @covers supabase/migrations/20261210190000_event_publication.sql
// @covers supabase/migrations/20261210191000_public_event_reads.sql
// @covers supabase/tests/event_publication.sql
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { expect, test } from '@playwright/test';

const repoRoot = process.cwd();
const PUBLICATION_MIGRATION = '20261210190000_event_publication.sql';
const FOREIGN_KEY_VIOLATION = '23503';
const INSUFFICIENT_PRIVILEGE = '42501';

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

// Runs as postgres inside the caller's transaction. Ids are kept in transaction settings so
// later statements under other roles can read them without touching a temp table.
const fixture = `
create function pg_temp.outcome(statement text) returns text
language plpgsql
as $$
begin
  execute statement;
  return 'accepted';
exception when others then
  return sqlstate;
end;
$$;

do $$
declare
  club uuid;
  event uuid;
  draft_event uuid;
  wave uuid;
  second_wave uuid;
  category uuid;
  shown_rider uuid;
  hidden_rider uuid;
  owner uuid := gen_random_uuid();
  official uuid := gen_random_uuid();
  timer uuid := gen_random_uuid();
begin
  insert into auth.users(id) values (owner), (official), (timer);
  insert into public.organizations(name) values ('Fixture Velo Club') returning id into club;
  insert into public.organization_organizers values (club, owner);
  insert into public.events(organization_id, name, event_date, venue, timezone, discipline)
    values (club, 'Fixture Hill Climb', '2031-05-10', 'Fixture summit', 'UTC', 'road') returning id into event;
  insert into public.events(organization_id, name, event_date, venue, timezone, discipline)
    values (club, 'Fixture Draft Crit', '2031-05-11', 'Fixture summit', 'UTC', 'criterium') returning id into draft_event;
  insert into public.event_staff_assignments values (event, official, 'official'), (event, timer, 'timer');
  insert into public.races(event_id, name, scheduled_start_ms, lap_count)
    values (event, 'Fixture wave one', 0, 3) returning id into wave;
  insert into public.races(event_id, name, scheduled_start_ms, lap_count)
    values (event, 'Fixture wave two', 60000, 3) returning id into second_wave;
  insert into public.categories(race_id, name) values (wave, 'Fixture Cat B') returning id into category;
  insert into public.categories(race_id, name) values (wave, 'Fixture Cat A');
  insert into public.riders(organization_id, name, licence_number, birth_year)
    values (club, 'Fixture Shown Rider', 'LIC-SHOWN-FIXTURE', 1987) returning id into shown_rider;
  insert into public.riders(organization_id, name, licence_number, birth_year, hide_from_public_results)
    values (club, 'Fixture Hidden Rider', 'LIC-HIDDEN-FIXTURE', 1991, true) returning id into hidden_rider;
  insert into public.entries(event_id, race_id, category_id, rider_id, bib, team)
    values (event, wave, category, shown_rider, 11, 'Fixture Team'),
           (event, wave, category, hidden_rider, 12, 'Fixture Team');
  insert into public.race_starts(race_id, version, gun_ms, source, entered_by)
    values (wave, 1, 1100, 'radio', owner), (second_wave, 1, 2200, 'radio', owner);
  insert into public.result_snapshots(
    race_id, seq, frozen_by, engine_version, gun_time_version,
    crossings_watermark, rulings_watermark, created_after_official_load, device_evidence, scoring_context
  ) values
    (wave, 1, owner, 'road-finish-v1', 1, '{}', '{}', false, '[]', '{"devices":[]}'),
    (second_wave, 1, owner, 'road-finish-v1', 1, '{}', '{}', false, '[]', '{"devices":[]}'),
    (second_wave, 2, owner, 'road-finish-v1', 1, '{}', '{}', false, '[]', '{"devices":[]}');

  perform set_config('fixture.event', event::text, true);
  perform set_config('fixture.draft_event', draft_event::text, true);
  perform set_config('fixture.wave', wave::text, true);
  perform set_config('fixture.second_wave', second_wave::text, true);
  perform set_config('fixture.owner', owner::text, true);
  perform set_config('fixture.official', official::text, true);
  perform set_config('fixture.timer', timer::text, true);
end;
$$;
do $$ begin
  execute format('grant usage on schema %I to authenticated', pg_my_temp_schema()::regnamespace);
end $$;
`;

function as(user: 'owner' | 'timer') {
  return `set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', current_setting('fixture.${user}'))::text, true);`;
}

const ids = {
  event: "current_setting('fixture.event')::uuid",
  draftEvent: "current_setting('fixture.draft_event')::uuid",
  wave: "current_setting('fixture.wave')::uuid",
  secondWave: "current_setting('fixture.second_wave')::uuid",
};

test.describe('event publication and public reads', () => {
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
      if (migration === PUBLICATION_MIGRATION) {
        // An event that existed before publication rules shipped.
        psql(`
          with club as (insert into public.organizations(name) values ('Fixture Legacy Club') returning id)
          insert into public.events(organization_id, name, event_date, venue, timezone, discipline)
          select id, 'Fixture Legacy Event', '2029-03-03', 'Fixture old park', 'UTC', 'road' from club;
        `);
      }
      psql(readFileSync(path.join(repoRoot, 'supabase/migrations', migration), 'utf8'));
    }
  });

  test.afterAll(() => {
    if (containerId) docker(['stop', containerId]);
  });

  test('the publication SQL check passes against every migration @smoke', () => {
    psql(readFileSync(path.join(repoRoot, 'supabase/tests/event_publication.sql'), 'utf8'));
  });

  test('events created before the migration stay private and unpublished @smoke', () => {
    const observed = JSON.parse(psql(`
      select json_build_object(
        'visibility', public_visibility, 'published', published,
        'columnDefault', (select column_default from information_schema.columns
          where table_schema = 'public' and table_name = 'events' and column_name = 'public_visibility')
      )::text from public.events where name = 'Fixture Legacy Event';
    `));

    expect(observed.visibility).toBe(false);
    expect(observed.published).toBe(false);
    expect(observed.columnDefault).toBe('true');
  });

  test('public reads expose only released results with name, team and categories @smoke', () => {
    const observed = JSON.parse(psql(`
      begin;
      ${fixture}
      ${as('owner')}
      select public.set_event_publication(${ids.event}, true, true);
      select public.set_wave_publication(${ids.wave}, 1);
      select set_config('fixture.manage', (
        select json_agg(json_build_object('name', event_name, 'visibility', public_visibility,
          'published', published, 'waves', waves) order by event_name)
        from public.list_my_event_publication())::text, true);
      reset role;
      set local role race_freeze_executor;
      select json_build_object(
        'manage', current_setting('fixture.manage')::json,
        'event', timing_private.read_public_event(${ids.event}),
        'result', timing_private.read_public_result(${ids.event}, ${ids.wave}),
        'unreleasedWave', timing_private.read_public_result(${ids.event}, ${ids.secondWave}),
        'draftEvent', timing_private.read_public_event(${ids.draftEvent})
      )::text;
      rollback;
    `));

    const managed = observed.manage.find((row: { name: string }) => row.name === 'Fixture Hill Climb');
    expect(managed).toMatchObject({ visibility: true, published: true });
    expect(managed.waves.map((wave: { name: string }) => wave.name)).toEqual(['Fixture wave one', 'Fixture wave two']);
    expect(managed.waves[0]).toMatchObject({ published_snapshot_seq: 1, latest_snapshot_seq: 1 });
    expect(managed.waves[1]).toMatchObject({ published_snapshot_seq: null, latest_snapshot_seq: 2 });

    expect(observed.event).toMatchObject({ name: 'Fixture Hill Climb', club: 'Fixture Velo Club', discipline: 'road' });
    expect(observed.event.waves.map((wave: { has_results: boolean }) => wave.has_results)).toEqual([true, false]);
    expect(observed.event.waves[0].categories.map((category: { name: string }) => category.name))
      .toEqual(['Fixture Cat A', 'Fixture Cat B']);

    expect(observed.result.snapshot).toMatchObject({ snapshotSeq: 1, gunTimeMs: 1100 });
    expect(observed.result.roster).toEqual([{ bib: 11, name: 'Fixture Shown Rider', team: 'Fixture Team' }]);
    const resultText = JSON.stringify(observed.result);
    expect(resultText).not.toContain('Fixture Hidden Rider');
    expect(resultText).not.toContain('LIC-');
    expect(resultText).not.toContain('1987');

    expect(observed.unreleasedWave).toBeNull();
    expect(observed.draftEvent).toBeNull();
  });

  test('a wave can release only its own snapshot, and only an event owner can release it', () => {
    const observed = JSON.parse(psql(`
      begin;
      ${fixture}
      ${as('owner')}
      select json_build_object(
        'otherWaveSnapshot', pg_temp.outcome(format('select public.set_wave_publication(%L, 2)', ${ids.wave})),
        'missingSnapshot', pg_temp.outcome(format('select public.set_wave_publication(%L, 9)', ${ids.secondWave})),
        'unknownWave', pg_temp.outcome(format('select public.set_wave_publication(%L, 1)', gen_random_uuid())),
        'unknownEvent', pg_temp.outcome(format('select public.set_event_publication(%L, true, true)', gen_random_uuid())),
        'laterSnapshot', pg_temp.outcome(format('select public.set_wave_publication(%L, 2)', ${ids.secondWave})),
        'withdraw', pg_temp.outcome(format('select public.set_wave_publication(%L, null)', ${ids.secondWave}))
      )::text;
      rollback;
    `));

    expect(observed.otherWaveSnapshot).toBe(FOREIGN_KEY_VIOLATION);
    expect(observed.missingSnapshot).toBe(FOREIGN_KEY_VIOLATION);
    expect(observed.unknownWave).toBe(INSUFFICIENT_PRIVILEGE);
    expect(observed.unknownEvent).toBe(INSUFFICIENT_PRIVILEGE);
    expect(observed.laterSnapshot).toBe('accepted');
    expect(observed.withdraw).toBe('accepted');

    const timer = JSON.parse(psql(`
      begin;
      ${fixture}
      ${as('timer')}
      select json_build_object(
        'listed', (select count(*) from public.list_my_event_publication()),
        'event', pg_temp.outcome(format('select public.set_event_publication(%L, true, true)', ${ids.event})),
        'wave', pg_temp.outcome(format('select public.set_wave_publication(%L, 1)', ${ids.wave}))
      )::text;
      rollback;
    `));

    expect(timer).toEqual({ listed: 0, event: INSUFFICIENT_PRIVILEGE, wave: INSUFFICIENT_PRIVILEGE });
  });

  test('event search matches name, venue or club and honours filters', () => {
    const observed = JSON.parse(psql(`
      begin;
      ${fixture}
      insert into public.events(organization_id, name, event_date, venue, timezone, discipline, public_visibility, published)
      select organization_id, 'Fixture Page Event ' || n, '2032-01-01'::date + n, 'Fixture paging park', 'UTC', 'road', true, true
      from public.events, generate_series(1, 35) as n where id = ${ids.event};
      update public.events set published = true where id = ${ids.draftEvent};
      update public.events set public_visibility = false where id = ${ids.draftEvent};
      update public.events set published = true where id = ${ids.event};
      set local role race_freeze_executor;
      select json_build_object(
        'byClub', (select json_agg(name order by name) from timing_private.list_public_events('  FIXTURE VELO  ', 2031, null, 0)),
        'byVenue', (select json_agg(name) from timing_private.list_public_events('summit', null, null, 0)),
        'wrongYear', (select count(*) from timing_private.list_public_events('summit', 2030, null, 0)),
        'wrongDiscipline', (select count(*) from timing_private.list_public_events('summit', null, 'criterium', 0)),
        'firstPage', (select count(*) from timing_private.list_public_events('paging park', null, null, 0)),
        'negativeOffset', (select count(*) from timing_private.list_public_events('paging park', null, null, -5)),
        'secondPage', (select count(*) from timing_private.list_public_events('paging park', null, null, 30)),
        'newestFirst', (select name from timing_private.list_public_events('paging park', null, null, 0) limit 1),
        'nullNeedle', (select count(*) from timing_private.list_public_events(null, 2031, null, 0))
      )::text;
      rollback;
    `));

    // The private event stays out even though its page is marked published.
    expect(observed.byClub).toEqual(['Fixture Hill Climb']);
    expect(observed.byVenue).toEqual(['Fixture Hill Climb']);
    expect(observed.wrongYear).toBe(0);
    expect(observed.wrongDiscipline).toBe(0);
    expect(observed.firstPage).toBe(31);
    expect(observed.negativeOffset).toBe(31);
    expect(observed.secondPage).toBe(5);
    expect(observed.newestFirst).toBe('Fixture Page Event 35');
    expect(observed.nullNeedle).toBe(1);
  });

  test('public read functions stay server-only and official replay still checks the official', () => {
    const observed = JSON.parse(psql(`
      begin;
      ${fixture}
      select json_build_object(
        'browserRead', (select bool_or(has_function_privilege(role_name, fn, 'execute'))
          from unnest(array['anon', 'authenticated']) as role_name,
          unnest(array['timing_private.list_public_events(text,integer,text,integer)',
            'timing_private.read_public_event(uuid)', 'timing_private.read_public_result(uuid,uuid)']) as fn),
        'serverManages', (select bool_or(has_function_privilege('race_freeze_executor', fn, 'execute'))
          from unnest(array['public.set_event_publication(uuid,boolean,boolean)',
            'public.set_wave_publication(uuid,integer)', 'public.list_my_event_publication()']) as fn),
        'anonManages', has_function_privilege('anon', 'public.set_wave_publication(uuid,integer)', 'execute'),
        'officialReplay', timing_private.replay_frozen_wave(${ids.wave}, 1, current_setting('fixture.official')::uuid)
          = timing_private.frozen_wave_payload(${ids.wave}, 1),
        'timerReplay', timing_private.replay_frozen_wave(${ids.wave}, 1, current_setting('fixture.timer')::uuid)
      )::text;
      rollback;
    `));

    expect(observed).toEqual({
      browserRead: false,
      serverManages: false,
      anonManages: false,
      officialReplay: true,
      timerReplay: null,
    });
  });
});
