// @covers supabase/migrations/20261226100000_result_change_log.sql
// @covers supabase/tests/result_change_log.sql
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { expect, test } from '@playwright/test';

const repoRoot = process.cwd();
const changeLogMigration = '20261226100000_result_change_log.sql';
const appendOnly = '55000';

const outcomeFunction = `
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
`;

type CommandResult = {
  status: number | null;
  stdout: string;
  stderr: string;
};

type ChangeRow = {
  action: string;
  actor: string | null;
  reason: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
};

type Wave = {
  ownerId: string;
  officialId: string;
  clubId: string;
  eventId: string;
  waveId: string;
  categoryId: string;
  riderId: string;
  entryId: string;
  crossingId: string;
  phoneId: string;
  name: string;
  bib: number;
};

let containerId = '';
let changeLogInstalled = false;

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

function waitUntil(sql: string, accepted: (value: string) => boolean, label: string) {
  let last = '';
  for (let attempt = 0; attempt < 80; attempt += 1) {
    last = psql(sql);
    if (accepted(last)) return last;
    spawnSync('sleep', ['0.1']);
  }
  throw new Error(`Timed out waiting for ${label}. Last value: ${last}`);
}

function wave(name: string, bib: number): Wave {
  return {
    ownerId: randomUUID(),
    officialId: randomUUID(),
    clubId: randomUUID(),
    eventId: randomUUID(),
    waveId: randomUUID(),
    categoryId: randomUUID(),
    riderId: randomUUID(),
    entryId: randomUUID(),
    crossingId: randomUUID(),
    phoneId: randomUUID(),
    name,
    bib,
  };
}

function seedWave(item: Wave, licence = 'PRIVATE-FIXTURE') {
  return `
    insert into auth.users (id) values ('${item.ownerId}'), ('${item.officialId}');
    insert into public.organizations (id, name) values ('${item.clubId}', '${item.name} club');
    insert into public.organization_organizers (organization_id, user_id) values ('${item.clubId}', '${item.ownerId}');
    insert into public.events (id, organization_id, name, event_date, venue, timezone, discipline)
      values ('${item.eventId}', '${item.clubId}', '${item.name}', '2030-04-06', 'Fixture park', 'UTC', 'road');
    insert into public.event_staff_assignments (event_id, user_id, role)
      values ('${item.eventId}', '${item.officialId}', 'official');
    insert into public.races (id, event_id, name, scheduled_start_ms, lap_count)
      values ('${item.waveId}', '${item.eventId}', '${item.name} wave', 0, 3);
    insert into public.categories (id, race_id, name) values ('${item.categoryId}', '${item.waveId}', 'Fixture');
    insert into public.riders (id, organization_id, name, licence_number, birth_year)
      values ('${item.riderId}', '${item.clubId}', '${item.name} rider', '${licence}', 1990);
    insert into public.entries (id, event_id, race_id, category_id, rider_id, bib)
      values ('${item.entryId}', '${item.eventId}', '${item.waveId}', '${item.categoryId}', '${item.riderId}', ${item.bib});
    insert into public.race_starts (race_id, version, gun_ms, source, entered_by)
      values ('${item.waveId}', 1, 1000, 'radio', '${item.officialId}');
    insert into public.crossings (crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms,
      clock_offset_ms, source, state, device_id, operator_id)
      values ('${item.crossingId}', 1, '${randomUUID()}', '${item.waveId}', ${item.bib}, 5000, 5000, 0,
        'manual', 'accepted', '${item.phoneId}', '${item.officialId}');
  `;
}

function asOwner(ownerId: string) {
  return `
    set local role authenticated;
    select set_config('request.jwt.claims', json_build_object('sub', '${ownerId}')::text, true);
  `;
}

function loggedRows(raceId: string) {
  return `
    select coalesce(json_agg(json_build_object(
      'action', change.action, 'actor', change.actor_id, 'reason', change.reason,
      'before', change.before, 'after', change.after
    ) order by change.id), '[]'::json)
    from public.result_changes as change where change.race_id = '${raceId}'
  `;
}

function applyMigrations(included: (name: string) => boolean) {
  const migrations = readdirSync(path.join(repoRoot, 'supabase/migrations'))
    .filter((name) => name.endsWith('.sql') && included(name))
    .sort();
  for (const migration of migrations) {
    psql(readFileSync(path.join(repoRoot, 'supabase/migrations', migration), 'utf8'));
  }
}

function installChangeLog() {
  if (changeLogInstalled) return;
  // Later migrations build on the log, so they follow it here in their real order.
  applyMigrations((name) => name >= changeLogMigration);
  changeLogInstalled = true;
}

function openSession(applicationName: string, sql: string) {
  const child: ChildProcess = spawn('docker', [
    'exec', '-i', containerId,
    'psql', '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '--tuples-only', '--no-align',
  ]);
  let output = '';
  child.stdout?.on('data', (chunk: Buffer) => { output += chunk.toString(); });
  child.stderr?.on('data', (chunk: Buffer) => { output += chunk.toString(); });
  child.stdin?.end(`set application_name to '${applicationName}';\n${sql}`);
  return {
    child,
    output: () => output,
  };
}

function waitForExit(child: ChildProcess) {
  if (child.exitCode !== null) return Promise.resolve(child.exitCode);
  return new Promise<number | null>((resolve) => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      resolve(null);
    }, 15_000);
    child.once('exit', (code) => {
      clearTimeout(timer);
      resolve(code);
    });
  });
}

test.describe('result change log', () => {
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
    applyMigrations((name) => name < changeLogMigration);
  });

  test.afterAll(() => {
    if (containerId) docker(['stop', containerId]);
  });

  test('installing the log copies a wave that is still released and skips one already withdrawn @smoke', () => {
    const published = wave('Still released', 101);
    const withdrawn = wave('Already withdrawn', 201);
    const sharedOfficial = published.officialId;
    withdrawn.officialId = sharedOfficial;
    withdrawn.ownerId = published.ownerId;
    withdrawn.clubId = published.clubId;
    withdrawn.eventId = published.eventId;

    psql(`
      begin isolation level serializable;
      ${seedWave(published)}
      insert into public.races (id, event_id, name, scheduled_start_ms, lap_count)
        values ('${withdrawn.waveId}', '${withdrawn.eventId}', '${withdrawn.name} wave', 0, 3);
      insert into public.categories (id, race_id, name) values ('${withdrawn.categoryId}', '${withdrawn.waveId}', 'Fixture');
      insert into public.riders (id, organization_id, name, licence_number, birth_year)
        values ('${withdrawn.riderId}', '${withdrawn.clubId}', '${withdrawn.name} rider', 'HIDDEN-FIXTURE', 1991);
      insert into public.entries (id, event_id, race_id, category_id, rider_id, bib)
        values ('${withdrawn.entryId}', '${withdrawn.eventId}', '${withdrawn.waveId}', '${withdrawn.categoryId}', '${withdrawn.riderId}', ${withdrawn.bib});
      insert into public.race_starts (race_id, version, gun_ms, source, entered_by)
        values ('${withdrawn.waveId}', 1, 1000, 'radio', '${sharedOfficial}');
      insert into public.crossings (crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms,
        clock_offset_ms, source, state, device_id, operator_id)
        values ('${withdrawn.crossingId}', 1, '${randomUUID()}', '${withdrawn.waveId}', ${withdrawn.bib}, 5000, 5000, 0,
          'manual', 'accepted', '${withdrawn.phoneId}', '${sharedOfficial}');
      select timing_private.append_freeze('${published.waveId}', '${sharedOfficial}', 'road-finish-v1');
      select timing_private.append_freeze('${withdrawn.waveId}', '${sharedOfficial}', 'road-finish-v1');
      ${asOwner(published.ownerId)}
      select public.set_wave_publication('${published.waveId}', 1);
      select public.set_wave_publication('${withdrawn.waveId}', 1);
      select public.set_wave_publication('${withdrawn.waveId}', null);
      commit;
    `);

    installChangeLog();

    const copied = JSON.parse(psql(`select json_build_object(
      'published', (${loggedRows(published.waveId)}),
      'withdrawn', (${loggedRows(withdrawn.waveId)})
    )::text;`)) as { published: ChangeRow[]; withdrawn: ChangeRow[] };

    expect(copied.published).toEqual([
      { action: 'released', actor: null, reason: null, before: null, after: { snapshot: 1 } },
    ]);
    expect(copied.withdrawn).toEqual([]);

    const continued = JSON.parse(psql(`
      begin isolation level serializable;
      ${asOwner(published.ownerId)}
      select public.set_wave_publication('${withdrawn.waveId}', 1);
      reset role;
      update public.riders set name = 'Corrected rider', licence_number = 'OTHER-FIXTURE'
        where id = '${published.riderId}';
      update public.riders set birth_year = 1992 where id = '${published.riderId}';
      select json_build_object(
        'published', (${loggedRows(published.waveId)}),
        'withdrawn', (${loggedRows(withdrawn.waveId)}),
        'privateText', (select coalesce(string_agg(concat(change.before, change.after), ' '), '')
          from public.result_changes as change
          where change.race_id in ('${published.waveId}', '${withdrawn.waveId}'))
      )::text;
      rollback;
    `)) as { published: ChangeRow[]; withdrawn: ChangeRow[]; privateText: string };

    expect(continued.withdrawn).toEqual([
      { action: 'released', actor: published.ownerId, reason: null, before: null, after: { snapshot: 1 } },
    ]);
    expect(continued.published.map((row) => row.action)).toEqual(['released', 'rider']);
    expect(continued.published[1]).toMatchObject({
      actor: published.ownerId,
      before: { rider: published.riderId, bib: published.bib, name: 'Still released rider', hidden: false },
      after: { rider: published.riderId, bib: published.bib, name: 'Corrected rider', hidden: false },
    });
    expect(continued.privateText).not.toContain('FIXTURE');
    expect(continued.privateText).not.toContain('birth');
  });

  test('the first release is logged once, and later edits cannot change the log @smoke', () => {
    const item = wave('First release', 101);
    const quiet = wave('Never released', 202);
    quiet.ownerId = item.ownerId;
    quiet.officialId = item.officialId;
    quiet.clubId = item.clubId;
    quiet.eventId = item.eventId;

    installChangeLog();

    const observed = JSON.parse(psql(`
      ${outcomeFunction}
      begin isolation level serializable;
      ${seedWave(item)}
      insert into public.races (id, event_id, name, scheduled_start_ms, lap_count)
        values ('${quiet.waveId}', '${quiet.eventId}', '${quiet.name} wave', 0, 3);
      insert into public.categories (id, race_id, name) values ('${quiet.categoryId}', '${quiet.waveId}', 'Fixture');
      insert into public.riders (id, organization_id, name) values ('${quiet.riderId}', '${quiet.clubId}', '${quiet.name} rider');
      insert into public.entries (id, event_id, race_id, category_id, rider_id, bib)
        values ('${quiet.entryId}', '${quiet.eventId}', '${quiet.waveId}', '${quiet.categoryId}', '${quiet.riderId}', ${quiet.bib});
      insert into public.crossings (crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms,
        clock_offset_ms, source, state, device_id, operator_id)
        values ('${quiet.crossingId}', 1, '${randomUUID()}', '${quiet.waveId}', ${quiet.bib}, 5000, 5000, 0,
          'manual', 'accepted', '${quiet.phoneId}', '${item.officialId}');
      select timing_private.append_freeze('${item.waveId}', '${item.officialId}', 'road-finish-v1');
      create temp table mark (before_count bigint);
      insert into mark select count(*) from public.result_changes where race_id = '${item.waveId}';
      ${asOwner(item.ownerId)}
      select public.set_wave_publication('${item.waveId}', 1);
      select public.set_wave_publication('${item.waveId}', 1);
      reset role;
      update public.riders set name = 'Renamed rider', licence_number = 'OTHER-FIXTURE' where id = '${item.riderId}';
      select public.set_wave_publication('${item.waveId}', null);
      update public.entries set team = 'Fixture team' where id = '${item.entryId}';
      update public.entries set team = 'Fixture team' where id = '${item.entryId}';
      select json_build_object(
        'beforeRelease', (select before_count from mark),
        'rows', (${loggedRows(item.waveId)}),
        'quiet', (${loggedRows(quiet.waveId)}),
        'privateText', (select coalesce(string_agg(concat(change.before, change.after), ' '), '')
          from public.result_changes as change where change.race_id = '${item.waveId}'),
        'edited', pg_temp.outcome($stmt$update public.result_changes set reason = 'Edited' where race_id = '${item.waveId}'$stmt$),
        'deleted', pg_temp.outcome($stmt$delete from public.result_changes where race_id = '${item.waveId}'$stmt$),
        'apiCanTouchLog', (
          select bool_or(has_table_privilege(role_name, 'public.result_changes', privilege))
          from (values ('anon'), ('authenticated'), ('service_role')) as roles(role_name)
          cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE')) as privileges(privilege)
        )
      )::text;
      rollback;
    `)) as {
      beforeRelease: number;
      rows: ChangeRow[];
      quiet: ChangeRow[];
      privateText: string;
      edited: string;
      deleted: string;
      apiCanTouchLog: boolean;
    };

    expect(observed.beforeRelease).toBe(0);
    expect(observed.quiet).toEqual([]);
    expect(observed.rows.map((row) => row.action)).toEqual(['released', 'rider', 'withdrawn', 'entry']);
    expect(observed.rows[0]).toMatchObject({
      actor: item.ownerId, before: null, after: { snapshot: 1 },
    });
    expect(observed.rows[1]).toMatchObject({
      actor: item.ownerId,
      before: { name: 'First release rider', hidden: false },
      after: { name: 'Renamed rider', bib: item.bib },
    });
    expect(observed.rows[2]).toMatchObject({
      actor: item.ownerId, before: { snapshot: 1 }, after: null,
    });
    expect(observed.rows[3]).toMatchObject({
      actor: item.ownerId, before: { team: null }, after: { team: 'Fixture team', bib: item.bib },
    });
    expect(observed.rows.filter((row) => row.action === 'entry')).toHaveLength(1);
    expect(observed.privateText).not.toContain('FIXTURE');
    expect(observed.privateText).not.toContain('birth');
    expect(observed.edited).toBe(appendOnly);
    expect(observed.deleted).toBe(appendOnly);
    expect(observed.apiCanTouchLog).toBe(false);
  });

  test('a rider edit waits for a release in progress and is still logged', async () => {
    const item = wave('Concurrent release', 301);
    installChangeLog();
    psql(`
      begin isolation level serializable;
      ${seedWave(item, 'CONCURRENT-FIXTURE')}
      select timing_private.append_freeze('${item.waveId}', '${item.officialId}', 'road-finish-v1');
      commit;
    `);

    const holder = openSession('change-log-holder', `
      begin;
      ${asOwner(item.ownerId)}
      select public.set_wave_publication('${item.waveId}', 1);
      reset role;
      select pg_sleep(4);
      commit;
    `);
    try {
      waitUntil(
        `select count(*) from pg_stat_activity
         where application_name = 'change-log-holder' and query like '%pg_sleep%'`,
        (value) => value === '1',
        'the release lock',
      );
      const changer = openSession('change-log-changer', `
        begin;
        select set_config('request.jwt.claims', json_build_object('sub', '${item.ownerId}')::text, true);
        update public.riders set name = 'Saved during release', licence_number = 'DURING-FIXTURE'
          where id = '${item.riderId}';
        commit;
      `);
      const waited = waitUntil(
        `select coalesce(wait_event_type, 'none') from pg_stat_activity
         where application_name = 'change-log-changer' and state = 'active'`,
        (value) => value === 'Lock',
        'the rider edit to wait',
      );
      expect(waited).toBe('Lock');
      expect(await waitForExit(holder.child), holder.output()).toBe(0);
      expect(await waitForExit(changer.child), changer.output()).toBe(0);
    } finally {
      if (holder.child.exitCode === null) holder.child.kill('SIGKILL');
    }

    const rows = JSON.parse(psql(`select (${loggedRows(item.waveId)})::text;`)) as ChangeRow[];
    expect(rows.map((row) => row.action)).toEqual(['released', 'rider']);
    expect(rows[0]).toMatchObject({ actor: item.ownerId, before: null, after: { snapshot: 1 } });
    expect(rows[1]).toMatchObject({
      actor: item.ownerId,
      before: { name: 'Concurrent release rider', bib: item.bib, hidden: false },
      after: { name: 'Saved during release', bib: item.bib, hidden: false },
    });
    expect(JSON.stringify(rows)).not.toContain('FIXTURE');
  });

  test('the change log database script passes', () => {
    installChangeLog();
    psql(readFileSync(path.join(repoRoot, 'supabase/tests/result_change_log.sql'), 'utf8'));
  });
});
