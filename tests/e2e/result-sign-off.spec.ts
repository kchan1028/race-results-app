// @covers supabase/migrations/20261226110000_result_sign_off.sql
// @covers supabase/tests/result_sign_off.sql
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { expect, test } from '@playwright/test';

const repoRoot = process.cwd();
const checkViolation = '23514';
const notOfficial = '42501';
const stale = 'P0015';
const signed = 'P0017';
const unreleased = '55000';
const badReason = '22023';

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

type Wave = {
  ownerId: string;
  officialId: string;
  timerId: string;
  clubId: string;
  eventId: string;
  waveId: string;
  otherWaveId: string;
  categoryId: string;
  otherCategoryId: string;
  riderId: string;
  movedRiderId: string;
  entryId: string;
  movedEntryId: string;
  crossingId: string;
  phoneId: string;
};

type SignOffChange = {
  action: string;
  reason: string | null;
  mine: boolean;
  byAccount: boolean;
  before: { snapshot?: number } | null;
  after: { snapshot?: number; n?: number } | null;
};

type SignOffView = {
  eventName: string;
  waveName: string;
  timezone: string;
  released: number | null;
  official: number | null;
  version: number;
  current: boolean;
  changeCount: number;
  categories: { name: string; bibs: number[] }[];
  changes: SignOffChange[];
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

function openSession(applicationName: string, sql: string) {
  const child = spawn('docker', [
    'exec', '-i', containerId,
    'psql', '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '--tuples-only', '--no-align',
  ]);
  let output = '';
  child.stdout.on('data', (chunk: Buffer) => { output += chunk.toString(); });
  child.stderr.on('data', (chunk: Buffer) => { output += chunk.toString(); });
  const finished = new Promise<string>((resolve) => child.once('close', () => resolve(output)));
  child.stdin.end(`set application_name to '${applicationName}';\n${sql}\n`);
  return finished;
}

function waitForSession(applicationName: string, condition: string) {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    const found = psql(`select count(*) from pg_stat_activity
      where application_name = '${applicationName}' and ${condition}`);
    if (found === '1') return;
    spawnSync('sleep', ['0.1']);
  }
  throw new Error(`Timed out waiting for ${applicationName}: ${condition}`);
}

function wave(): Wave {
  return {
    ownerId: randomUUID(),
    officialId: randomUUID(),
    timerId: randomUUID(),
    clubId: randomUUID(),
    eventId: randomUUID(),
    waveId: randomUUID(),
    otherWaveId: randomUUID(),
    categoryId: randomUUID(),
    otherCategoryId: randomUUID(),
    riderId: randomUUID(),
    movedRiderId: randomUUID(),
    entryId: randomUUID(),
    movedEntryId: randomUUID(),
    crossingId: randomUUID(),
    phoneId: randomUUID(),
  };
}

function claim(userId: string) {
  return `select set_config('request.jwt.claims', json_build_object('sub', '${userId}')::text, true);`;
}

function seed(item: Wave) {
  return `
    insert into auth.users (id) values ('${item.ownerId}'), ('${item.officialId}'), ('${item.timerId}');
    insert into public.organizations (id, name) values ('${item.clubId}', 'Sign-off club');
    insert into public.organization_organizers (organization_id, user_id) values ('${item.clubId}', '${item.ownerId}');
    insert into public.events (id, organization_id, name, event_date, venue, timezone, discipline)
      values ('${item.eventId}', '${item.clubId}', 'Sign-off race', '2030-04-06', 'Fixture park', 'UTC', 'road');
    insert into public.event_staff_assignments (event_id, user_id, role)
      values ('${item.eventId}', '${item.officialId}', 'official'), ('${item.eventId}', '${item.timerId}', 'timer');
    insert into public.races (id, event_id, name, scheduled_start_ms, lap_count)
      values ('${item.waveId}', '${item.eventId}', 'Signed wave', 0, 1);
    insert into public.categories (id, race_id, name) values ('${item.categoryId}', '${item.waveId}', 'Fixture A');
    insert into public.races (id, event_id, name, scheduled_start_ms, lap_count)
      values ('${item.otherWaveId}', '${item.eventId}', 'Other wave', 0, 1);
    insert into public.categories (id, race_id, name) values ('${item.otherCategoryId}', '${item.otherWaveId}', 'Fixture B');
    insert into public.riders (id, organization_id, name) values
      ('${item.riderId}', '${item.clubId}', 'Synthetic rider'),
      ('${item.movedRiderId}', '${item.clubId}', 'Moving rider');
    insert into public.entries (id, event_id, race_id, category_id, rider_id, bib) values
      ('${item.entryId}', '${item.eventId}', '${item.waveId}', '${item.categoryId}', '${item.riderId}', 101),
      ('${item.movedEntryId}', '${item.eventId}', '${item.waveId}', '${item.categoryId}', '${item.movedRiderId}', 102);
    insert into public.race_devices (race_id, device_id, role, active_from_ms)
      values ('${item.waveId}', '${item.phoneId}', 'primary', 0);
    insert into public.race_starts (race_id, version, gun_ms, source, entered_by)
      values ('${item.waveId}', 1, 1000, 'radio', '${item.officialId}');
    insert into public.crossings (crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms,
      clock_offset_ms, source, state, device_id, operator_id)
      values ('${item.crossingId}', 1, '${randomUUID()}', '${item.waveId}', 101, 5000, 5000, 0,
        'manual', 'accepted', '${item.phoneId}', '${item.timerId}');
  `;
}

// Sign-off runs at read committed. Approvals need serializable, so this saves the snapshot as an approval does.
function freeze(item: Wave) {
  return `select timing_private.write_snapshot('${item.waveId}', '${item.officialId}', 'road-finish-v1',
    timing_private.freeze_view('${item.waveId}', '${item.officialId}'), 'official')`;
}

function publish(item: Wave, snapshot: number) {
  return `
    ${claim(item.ownerId)}
    select public.set_wave_publication('${item.waveId}', ${snapshot});
  `;
}

function laterCrossing(item: Wave) {
  return `
    insert into public.crossings (crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms,
      clock_offset_ms, source, state, device_id, operator_id)
      values ('${item.crossingId}', 2, '${randomUUID()}', '${item.waveId}', 101, 5000, 5100, 0,
        'manual', 'accepted', '${item.phoneId}', '${item.timerId}');
  `;
}

function outcome(statement: string) {
  return `pg_temp.outcome($stmt$${statement}$stmt$)`;
}

function hidesAccounts(view: SignOffView, item: Wave) {
  const text = JSON.stringify(view);
  expect(text).not.toContain(item.ownerId);
  expect(text).not.toContain(item.officialId);
  expect(text).not.toContain(item.timerId);
  for (const change of view.changes) {
    expect(Object.keys(change).sort()).toEqual(
      ['action', 'after', 'atMs', 'before', 'byAccount', 'id', 'mine', 'reason'].sort(),
    );
  }
}

test.describe('official result sign-off', () => {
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
  });

  test.afterAll(() => {
    if (containerId) docker(['stop', containerId]);
  });

  test('an official signs the current release, and a repeated request changes nothing @smoke', () => {
    const item = wave();
    const observed = JSON.parse(psql(`
      ${outcomeFunction}
      begin;
      ${seed(item)}
      ${freeze(item)};
      ${publish(item, 1)}
      ${claim(item.officialId)}
      select public.sign_off_wave('${item.waveId}', 1, 0);
      select json_build_object(
        'retry', ${outcome(`select public.sign_off_wave('${item.waveId}', 1, 0)`)},
        'view', public.load_wave_sign_off('${item.waveId}'),
        'signedCount', (
          select count(*) from public.result_changes as change
          where change.race_id = '${item.waveId}' and change.action = 'signed_off'
        )
      )::text;
      rollback;
    `)) as { retry: string; view: SignOffView; signedCount: number };

    expect(observed.retry).toBe('accepted');
    expect(observed.signedCount).toBe(1);
    expect(observed.view).toMatchObject({
      eventName: 'Sign-off race',
      waveName: 'Signed wave',
      timezone: 'UTC',
      released: 1,
      official: 1,
      version: 1,
      current: true,
      changeCount: 2,
      categories: [{ name: 'Fixture A', bibs: [101, 102] }],
    });
    expect(observed.view.changes[0]).toMatchObject({
      action: 'signed_off', reason: null, mine: true, byAccount: true, before: null, after: { snapshot: 1 },
    });
    expect(observed.view.changes[1]).toMatchObject({
      action: 'released', reason: null, mine: false, byAccount: true, before: null, after: { snapshot: 1 },
    });
    hidesAccounts(observed.view, item);
  });

  test('a signed wave refuses result changes and still stores a late phone crossing @smoke', () => {
    const item = wave();
    const observed = JSON.parse(psql(`
      ${outcomeFunction}
      begin;
      ${seed(item)}
      ${freeze(item)};
      ${publish(item, 1)}
      ${laterCrossing(item)}
      ${freeze(item)};
      ${publish(item, 2)}
      ${claim(item.officialId)}
      select public.sign_off_wave('${item.waveId}', 2, 0);
      create temp table probe (label text primary key, code text);
      insert into probe values
        ('ruling', ${outcome(`insert into public.entry_rulings (entry_id, version, client_id, kind, source, made_by, made_at_ms)
          values ('${item.entryId}', 1, '${randomUUID()}', 'dnf', 'judge', '${item.officialId}', 1)`)}),
        ('removal', ${outcome(`select public.remove_official_crossing('${item.waveId}', '${item.crossingId}', 2, '${randomUUID()}', 'Wrong rider')`)}),
        ('placement', ${outcome(`insert into public.crossings (crossing_id, version, client_id, race_id, bib, captured_at_ms,
            clock_offset_ms, source, state, device_id, operator_id, placement_evidence, insert_before_crossing_id, insert_before_version)
          values ('${randomUUID()}', 1, '${randomUUID()}', '${item.waveId}', 101, 8000, 0, 'manual', 'accepted',
            '${item.phoneId}', '${item.officialId}', 'judge', '${item.crossingId}', 2)`)}),
        ('gun', ${outcome(`insert into public.race_starts (race_id, version, gun_ms, source, entered_by)
          values ('${item.waveId}', 2, 1500, 'radio', '${item.officialId}')`)}),
        ('approval', ${outcome(freeze(item))}),
        ('roster', ${outcome(`update public.entries set team = 'Changed' where id = '${item.entryId}'`)}),
        ('removalOfEntry', ${outcome(`delete from public.entries where id = '${item.entryId}'`)}),
        ('name', ${outcome(`update public.riders set name = 'Changed' where id = '${item.riderId}'`)});
      ${claim(item.ownerId)}
      insert into probe values
        ('withdraw', ${outcome(`select public.set_wave_publication('${item.waveId}', null)`)}),
        ('olderRelease', ${outcome(`select public.set_wave_publication('${item.waveId}', 1)`)});
      insert into probe values
        ('sameRoster', ${outcome(`update public.entries set team = team where id = '${item.entryId}'`)}),
        ('repeatedEntry', ${outcome(`insert into public.entries (event_id, race_id, category_id, rider_id, bib)
          values ('${item.eventId}', '${item.waveId}', '${item.categoryId}', '${item.riderId}', 101)
          on conflict (event_id, bib) do update set team = entries.team`)}),
        ('hide', ${outcome(`update public.riders set hide_from_public_results = true where id = '${item.riderId}'`)});
      insert into public.crossings (crossing_id, version, client_id, race_id, bib, captured_at_ms, crossed_at_ms,
        clock_offset_ms, source, state, device_id, operator_id)
        values ('${randomUUID()}', 1, '${randomUUID()}', '${item.waveId}', 101, 9000, 9000, 0,
          'manual', 'accepted', '${item.phoneId}', '${item.timerId}');
      ${claim(item.officialId)}
      select json_build_object(
        'codes', (select json_object_agg(label, code) from probe),
        'view', public.load_wave_sign_off('${item.waveId}'),
        'lateSaved', (select count(*) from public.crossings where race_id = '${item.waveId}' and crossed_at_ms = 9000),
        'hidden', (select hide_from_public_results from public.riders where id = '${item.riderId}')
      )::text;
      rollback;
    `)) as { codes: Record<string, string>; view: SignOffView; lateSaved: number; hidden: boolean };

    expect(observed.codes).toEqual({
      ruling: signed,
      removal: signed,
      placement: signed,
      gun: signed,
      approval: signed,
      roster: signed,
      removalOfEntry: signed,
      name: signed,
      withdraw: signed,
      olderRelease: signed,
      sameRoster: 'accepted',
      repeatedEntry: 'accepted',
      hide: 'accepted',
    });
    expect(observed.lateSaved).toBe(1);
    expect(observed.hidden).toBe(true);
    expect(observed.view.official).toBe(2);
    expect(observed.view.released).toBe(2);
    expect(observed.view.version).toBe(1);
    expect(observed.view.current).toBe(false);
    hidesAccounts(observed.view, item);
  });

  test('a signed wave refuses a new entry, a move in, and a bib correction, and keeps the released roster', () => {
    const item = wave();
    const incomingRiderId = randomUUID();
    const incomingEntryId = randomUUID();
    const addedRiderId = randomUUID();
    const addedEntryId = randomUUID();
    const observed = JSON.parse(psql(`
      ${outcomeFunction}
      begin;
      ${seed(item)}
      insert into public.riders (id, organization_id, name) values
        ('${incomingRiderId}', '${item.clubId}', 'Incoming rider'),
        ('${addedRiderId}', '${item.clubId}', 'Added rider');
      insert into public.entries (id, event_id, race_id, category_id, rider_id, bib)
        values ('${incomingEntryId}', '${item.eventId}', '${item.otherWaveId}', '${item.otherCategoryId}',
          '${incomingRiderId}', 201);
      ${freeze(item)};
      ${publish(item, 1)}
      ${claim(item.officialId)}
      select public.sign_off_wave('${item.waveId}', 1, 0);
      create temp table probe (label text primary key, code text);
      insert into probe values
        ('newEntry', ${outcome(`insert into public.entries (id, event_id, race_id, category_id, rider_id, bib)
          values ('${addedEntryId}', '${item.eventId}', '${item.waveId}', '${item.categoryId}', '${addedRiderId}', 103)`)}),
        ('moveIn', ${outcome(`update public.entries set race_id = '${item.waveId}', category_id = '${item.categoryId}'
          where id = '${incomingEntryId}'`)}),
        ('bibCorrection', ${outcome(`select public.correct_measured_bib('${item.waveId}', '${item.crossingId}', 1, 102, '${randomUUID()}', 'judge')`)});
      select public.reopen_wave('${item.waveId}', 1, 'Roster check');
      insert into public.entries (id, event_id, race_id, category_id, rider_id, bib)
        values ('${addedEntryId}', '${item.eventId}', '${item.waveId}', '${item.categoryId}', '${addedRiderId}', 103);
      update public.entries set race_id = '${item.waveId}', category_id = '${item.categoryId}'
        where id = '${incomingEntryId}';
      select public.correct_measured_bib('${item.waveId}', '${item.crossingId}', 1, 102, '${randomUUID()}', 'judge');
      select json_build_object(
        'codes', (select json_object_agg(label, code) from probe),
        'view', public.load_wave_sign_off('${item.waveId}'),
        'added', (select race_id = '${item.waveId}' from public.entries where id = '${addedEntryId}'),
        'moved', (select race_id = '${item.waveId}' from public.entries where id = '${incomingEntryId}'),
        'corrected', (
          select bib = 102 and bib_correction_evidence = 'judge'
          from public.crossings where crossing_id = '${item.crossingId}' and version = 2
        )
      )::text;
      rollback;
    `)) as { codes: Record<string, string>; view: SignOffView; added: boolean; moved: boolean; corrected: boolean };

    expect(observed.codes).toEqual({ newEntry: signed, moveIn: signed, bibCorrection: signed });
    expect(observed.added).toBe(true);
    expect(observed.moved).toBe(true);
    expect(observed.corrected).toBe(true);
    expect(observed.view.official).toBeNull();
    expect(observed.view.released).toBe(1);
    expect(observed.view.categories).toEqual([{ name: 'Fixture A', bibs: [101, 102] }]);
    hidesAccounts(observed.view, item);
  });

  test('the sign-off view returns the newest 200 changes and the full count', () => {
    const item = wave();
    const observed = JSON.parse(psql(`
      begin;
      ${seed(item)}
      ${freeze(item)};
      ${publish(item, 1)}
      ${claim(item.officialId)}
      select public.sign_off_wave('${item.waveId}', 1, 0);
      insert into public.result_changes (race_id, actor_id, action, after)
      select '${item.waveId}', '${item.officialId}', 'entry', jsonb_build_object('n', g.n)
      from generate_series(1, 199) as g(n);
      select public.load_wave_sign_off('${item.waveId}')::text;
      rollback;
    `)) as SignOffView;

    expect(observed.changeCount).toBe(201);
    expect(observed.changes).toHaveLength(200);
    expect(observed.changes[0]).toMatchObject({ action: 'entry', mine: true, byAccount: true, after: { n: 199 } });
    expect(observed.changes.filter((change) => change.action === 'entry')).toHaveLength(199);
    expect(observed.changes[199]).toMatchObject({ action: 'signed_off', after: { snapshot: 1 } });
    hidesAccounts(observed, item);
  });

  test('only the assigned official can sign the latest released snapshot', () => {
    const item = wave();
    const observed = JSON.parse(psql(`
      ${outcomeFunction}
      begin;
      ${seed(item)}
      ${freeze(item)};
      ${claim(item.officialId)}
      create temp table probe (label text primary key, code text);
      insert into probe values
        ('unreleased', ${outcome(`select public.sign_off_wave('${item.waveId}', 1, 0)`)}),
        ('unsignedOfficial', ${outcome(`update public.races set official_snapshot_seq = 1 where id = '${item.waveId}'`)});
      ${publish(item, 1)}
      insert into probe values
        ('otherSnapshot', ${outcome(`update public.races set official_snapshot_seq = 2 where id = '${item.waveId}'`)}),
        ('organizer', ${outcome(`select public.sign_off_wave('${item.waveId}', 1, 0)`)});
      ${claim(item.timerId)}
      insert into probe values
        ('timer', ${outcome(`select public.sign_off_wave('${item.waveId}', 1, 0)`)}),
        ('timerRead', ${outcome(`select public.load_wave_sign_off('${item.waveId}')`)});
      ${claim(item.officialId)}
      insert into probe values ('ready', public.load_wave_sign_off('${item.waveId}') ->> 'current');
      ${laterCrossing(item)}
      insert into probe values ('outdated', ${outcome(`select public.sign_off_wave('${item.waveId}', 1, 0)`)});
      ${freeze(item)};
      insert into probe values
        ('unreleasedSnapshot', ${outcome(`select public.sign_off_wave('${item.waveId}', 2, 0)`)}),
        ('olderRelease', ${outcome(`select public.sign_off_wave('${item.waveId}', 1, 0)`)});
      ${publish(item, 2)}
      ${claim(item.officialId)}
      insert into probe values ('signed', ${outcome(`select public.sign_off_wave('${item.waveId}', 2, 0)`)});
      select json_build_object(
        'codes', (select json_object_agg(label, code) from probe),
        'official', (select official_snapshot_seq from public.races where id = '${item.waveId}'),
        'version', (select sign_off_version from public.races where id = '${item.waveId}'),
        'staffSign', has_function_privilege('authenticated', 'public.sign_off_wave(uuid,integer,integer)', 'execute'),
        'staffReopen', has_function_privilege('authenticated', 'public.reopen_wave(uuid,integer,text)', 'execute'),
        'staffRead', has_function_privilege('authenticated', 'public.load_wave_sign_off(uuid)', 'execute'),
        'anonSign', has_function_privilege('anon', 'public.sign_off_wave(uuid,integer,integer)', 'execute'),
        'serviceSign', has_function_privilege('service_role', 'public.sign_off_wave(uuid,integer,integer)', 'execute'),
        'privateFunctions', (
          select count(*) from pg_proc as fn
          join pg_namespace as ns on ns.oid = fn.pronamespace
          where ns.nspname = 'timing_private' and fn.proname in (
            'refuse_if_signed_off', 'lock_signed_results', 'lock_signed_release',
            'snapshot_is_current', 'require_wave_official'
          )
        ),
        'privateExecutable', (
          select coalesce(bool_or(has_function_privilege(role_name, fn.oid, 'execute')), false)
          from pg_proc as fn
          join pg_namespace as ns on ns.oid = fn.pronamespace
          cross join (values ('anon'), ('authenticated'), ('service_role')) as roles(role_name)
          where ns.nspname = 'timing_private' and fn.proname in (
            'refuse_if_signed_off', 'lock_signed_results', 'lock_signed_release',
            'snapshot_is_current', 'require_wave_official'
          )
        )
      )::text;
      rollback;
    `)) as {
      codes: Record<string, string>;
      official: number;
      version: number;
      staffSign: boolean;
      staffReopen: boolean;
      staffRead: boolean;
      anonSign: boolean;
      serviceSign: boolean;
      privateFunctions: number;
      privateExecutable: boolean;
    };

    expect(observed.codes).toMatchObject({
      unreleased,
      unsignedOfficial: checkViolation,
      otherSnapshot: checkViolation,
      organizer: notOfficial,
      timer: notOfficial,
      timerRead: notOfficial,
      ready: 'true',
      outdated: stale,
      unreleasedSnapshot: stale,
      olderRelease: stale,
      signed: 'accepted',
    });
    expect(observed.official).toBe(2);
    expect(observed.version).toBe(1);
    expect(observed.staffSign).toBe(true);
    expect(observed.staffReopen).toBe(true);
    expect(observed.staffRead).toBe(true);
    expect(observed.anonSign).toBe(false);
    expect(observed.serviceSign).toBe(false);
    expect(observed.privateFunctions).toBe(5);
    expect(observed.privateExecutable).toBe(false);
  });

  test('reopening needs a reason, and a delayed request cannot undo a newer decision', () => {
    const item = wave();
    const kept = 'p'.repeat(500);
    const observed = JSON.parse(psql(`
      ${outcomeFunction}
      begin;
      ${seed(item)}
      ${freeze(item)};
      ${publish(item, 1)}
      ${claim(item.officialId)}
      select public.sign_off_wave('${item.waveId}', 1, 0);
      create temp table probe (label text primary key, code text);
      insert into probe values
        ('blank', ${outcome(`select public.reopen_wave('${item.waveId}', 1, E' \\t\\n')`)}),
        ('tooLong', ${outcome(`select public.reopen_wave('${item.waveId}', 1, '${'x'.repeat(501)}')`)});
      select public.reopen_wave('${item.waveId}', 1, 'Recheck');
      select public.sign_off_wave('${item.waveId}', 1, 2);
      insert into probe values
        ('delayedReopen', ${outcome(`select public.reopen_wave('${item.waveId}', 1, 'Recheck')`)}),
        ('staleReopen', ${outcome(`select public.reopen_wave('${item.waveId}', 2, 'Late protest')`)});
      select public.reopen_wave('${item.waveId}', 3, ' ${kept} ');
      create temp table reopen_view as select public.load_wave_sign_off('${item.waveId}') as value;
      insert into probe values
        ('delayedSign', ${outcome(`select public.sign_off_wave('${item.waveId}', 1, 0)`)}),
        ('secondReopen', ${outcome(`select public.reopen_wave('${item.waveId}', 3, 'Late protest')`)}),
        ('current', ((select value from reopen_view) ->> 'current'));
      insert into probe values ('ruling', ${outcome(`insert into public.entry_rulings (entry_id, version, client_id, kind, source, made_by, made_at_ms)
        values ('${item.entryId}', 1, '${randomUUID()}', 'dq', 'judge', '${item.officialId}', 1)`)});
      update public.entries set race_id = '${item.otherWaveId}', category_id = '${item.otherCategoryId}'
        where id = '${item.movedEntryId}';
      insert into probe values ('moved', ${outcome(`select public.sign_off_wave('${item.waveId}', 1, 4)`)});
      select json_build_object(
        'codes', (select json_object_agg(label, code) from probe),
        'view', (select value from reopen_view),
        'version', (select sign_off_version from public.races where id = '${item.waveId}'),
        'moved', (select race_id = '${item.otherWaveId}' from public.entries where id = '${item.movedEntryId}')
      )::text;
      rollback;
    `)) as { codes: Record<string, string>; view: SignOffView; version: number; moved: boolean };

    expect(observed.codes).toMatchObject({
      blank: badReason,
      tooLong: badReason,
      delayedReopen: stale,
      staleReopen: stale,
      delayedSign: stale,
      secondReopen: stale,
      current: 'true',
      ruling: 'accepted',
      moved: stale,
    });
    expect(observed.version).toBe(4);
    expect(observed.moved).toBe(true);
    expect(observed.view.official).toBeNull();
    expect(observed.view.released).toBe(1);
    expect(observed.view.changes[0]).toMatchObject({
      action: 'reopened', reason: kept, mine: true, byAccount: true, before: { snapshot: 1 },
    });
    hidesAccounts(observed.view, item);
  });

  for (const action of ['sign', 'reopen'] as const) {
    test(`an official removed while their ${action} request waits is refused`, async () => {
      const item = wave();
      psql(`
        begin;
        ${seed(item)}
        ${freeze(item)};
        ${publish(item, 1)}
        ${action === 'reopen' ? `${claim(item.officialId)} select public.sign_off_wave('${item.waveId}', 1, 0);` : ''}
        commit;
      `);
      const removal = openSession(`${action}-removal`, `
        begin;
        select from public.races where id = '${item.waveId}' for update;
        delete from public.event_staff_assignments where event_id = '${item.eventId}' and user_id = '${item.officialId}';
        select pg_sleep(3);
        commit;
      `);
      waitForSession(`${action}-removal`, "query like '%pg_sleep%'");
      const request = openSession(`${action}-request`, `
        ${outcomeFunction}
        begin;
        ${claim(item.officialId)}
        select ${outcome(action === 'sign'
          ? `select public.sign_off_wave('${item.waveId}', 1, 0)`
          : `select public.reopen_wave('${item.waveId}', 1, 'Late protest')`)};
        commit;
      `);
      waitForSession(`${action}-request`, "wait_event_type = 'Lock'");
      await removal;
      expect(await request).toContain(notOfficial);
      expect(psql(`select coalesce(official_snapshot_seq, 0) from public.races where id = '${item.waveId}'`))
        .toBe(action === 'reopen' ? '1' : '0');
    });
  }

  test('an assignment replaced while a sign-off waits for it is refused', async () => {
    const item = wave();
    psql(`begin; ${seed(item)} ${freeze(item)}; ${publish(item, 1)} commit;`);
    const assignment = `event_id = '${item.eventId}' and user_id = '${item.officialId}'`;
    const replacement = openSession('role-replacement', `
      begin;
      delete from public.event_staff_assignments where ${assignment};
      insert into public.event_staff_assignments (event_id, user_id, role)
        values ('${item.eventId}', '${item.officialId}', 'official');
      select pg_sleep(3);
      commit;
    `);
    waitForSession('role-replacement', "query like '%pg_sleep%'");
    const signing = openSession('replaced-official', `
      ${outcomeFunction}
      begin;
      ${claim(item.officialId)}
      select ${outcome(`select public.sign_off_wave('${item.waveId}', 1, 0)`)};
      commit;
    `);
    waitForSession('replaced-official', "wait_event_type = 'Lock'");
    await replacement;
    expect(await signing).toContain(notOfficial);
  });

  test('a result change saved while a sign-off waits stops that sign-off', async () => {
    const item = wave();
    psql(`begin; ${seed(item)} ${freeze(item)}; ${publish(item, 1)} commit;`);
    const change = openSession('late-change', `begin; ${laterCrossing(item)} select pg_sleep(3); commit;`);
    waitForSession('late-change', "query like '%pg_sleep%'");
    const signing = openSession('waiting-sign-off', `
      ${outcomeFunction}
      begin;
      ${claim(item.officialId)}
      select ${outcome(`select public.sign_off_wave('${item.waveId}', 1, 0)`)};
      commit;
    `);
    waitForSession('waiting-sign-off', "wait_event_type = 'Lock'");
    await change;
    expect(await signing).toContain(stale);
    for (const level of ['repeatable read', 'serializable']) {
      expect(psql(`
        ${outcomeFunction}
        begin isolation level ${level};
        ${claim(item.officialId)}
        select ${outcome(`select public.sign_off_wave('${item.waveId}', 1, 0)`)};
        rollback;
      `)).toBe('55000');
    }
  });

  // Each change begins first, then waits while the wave it affects is signed.
  const move = (item: Wave) => `update public.entries set race_id = '${item.otherWaveId}',
    category_id = '${item.otherCategoryId}' where id = '${item.entryId}';`;
  const rename = (item: Wave) => `update public.riders set name = 'Renamed late' where id = '${item.riderId}'`;
  const signsOther = (item: Wave) => {
    const other = { ...item, waveId: item.otherWaveId };
    return `${move(item)}
      insert into public.race_starts (race_id, version, gun_ms, source, entered_by)
        values ('${item.otherWaveId}', 1, 1000, 'radio', '${item.officialId}');
      ${freeze(other)}; ${publish(other, 1)}
      ${claim(item.officialId)} select public.sign_off_wave('${item.otherWaveId}', 1, 0);`;
  };
  const lateChanges = [
    {
      name: 'rename, with the rider then entered',
      before: (item: Wave) => `delete from public.entries where id = '${item.entryId}';`,
      signing: (item: Wave) => `insert into public.entries (event_id, race_id, category_id, rider_id, bib)
        values ('${item.eventId}', '${item.waveId}', '${item.categoryId}', '${item.riderId}', 101);
        ${freeze(item)}; ${publish(item, 1)}
        ${claim(item.officialId)} select public.sign_off_wave('${item.waveId}', 1, 0);`,
      change: rename,
    },
    { name: 'rename, with the rider then moved', before: () => '', signing: signsOther, change: rename },
    {
      name: 'ruling, with the rider then moved',
      before: () => '',
      signing: signsOther,
      change: (item: Wave) => `insert into public.entry_rulings (entry_id, version, client_id, kind, source, made_by, made_at_ms)
        values ('${item.entryId}', 1, '${randomUUID()}', 'dq', 'judge', '${item.officialId}', 1)`,
    },
    {
      name: 'rename, with a withdrawn wave then released again',
      before: (item: Wave) => `${freeze(item)}; ${publish(item, 1)}
        select public.set_wave_publication('${item.waveId}', null); ${move(item)}`,
      // The older snapshot still scores the moved rider, so the wave is signed directly here.
      signing: (item: Wave) => `${publish(item, 1)}
        update public.races set official_snapshot_seq = 1 where id = '${item.waveId}';`,
      change: rename,
    },
  ];
  for (const late of lateChanges) {
    for (const level of ['read committed', 'repeatable read']) {
      test(`a ${level} ${late.name} and signed, is refused`, async () => {
        const item = wave();
        psql(`begin; ${seed(item)} ${late.before(item)} commit;`);
        const change = openSession('early-change', `
          ${outcomeFunction}
          begin isolation level ${level};
          select count(*) from public.riders;
          select pg_sleep(2);
          select ${outcome(late.change(item))};
          commit;
        `);
        waitForSession('early-change', "query like '%pg_sleep%'");
        psql(`begin; ${late.signing(item)} commit;`);
        expect(await change).toContain(level === 'read committed' ? signed : '40001');
      });
    }
  }

  test('the sign-off database script passes', () => {
    psql(readFileSync(path.join(repoRoot, 'supabase/tests/result_sign_off.sql'), 'utf8'));
  });
});
