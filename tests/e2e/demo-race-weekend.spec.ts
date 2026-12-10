// @covers scripts/local-demo-data.sh
// @covers supabase/demo/demo-seed.sql
// @covers supabase/demo/twilight-import.csv
// @covers supabase/tests/demo/demo_seed.sql
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';

import { expect, test } from '@playwright/test';

import { previewRegistrations } from '../../src/shared/import/registrations';

const repoRoot = process.cwd();

type WaveRow = {
  event: string;
  waveNo: number;
  category: string;
  fieldSize: number;
};

type EventRow = {
  key: string;
  name: string;
  date: string;
  discipline: string;
};

type DockerCall = { args: string[] };
type ExecCall = { args: string[]; stdin: string };

function source(relativePath: string) {
  return readFileSync(join(repoRoot, relativePath), 'utf8');
}

function insertBody(sql: string, table: string) {
  const marker = `insert into ${table}`;
  const start = sql.indexOf(marker);
  expect(start, marker).toBeGreaterThanOrEqual(0);
  return sql.slice(start, sql.indexOf(';', start));
}

function demoEvents(sql: string): EventRow[] {
  return [...insertBody(sql, 'demo_events').matchAll(
    /\('(\w+)', '([^']+)', '(\d{4}-\d{2}-\d{2})', '[^']+', '(\w+)'\)/g,
  )].map((match) => ({
    key: match[1],
    name: match[2],
    date: match[3],
    discipline: match[4],
  }));
}

function demoWaves(sql: string): WaveRow[] {
  return [...insertBody(sql, 'demo_waves').matchAll(
    /\('(\w+)', (\d+), '[^']+', '\d{2}:\d{2}', \d+, '([^']+)', (\d+)\)/g,
  )].map((match) => ({
    event: match[1],
    waveNo: Number(match[2]),
    category: match[3],
    fieldSize: Number(match[4]),
  }));
}

function fieldTotals(events: EventRow[], waves: WaveRow[]) {
  return Object.fromEntries(events.map((event) => {
    const rows = waves.filter((wave) => wave.event === event.key);
    return [event.key, {
      waves: new Set(rows.map((wave) => wave.waveNo)).size,
      entries: rows.reduce((sum, wave) => sum + wave.fieldSize, 0),
    }];
  }));
}

// Saturday takes the start of each category pool and Sunday the end. Same split as the seed.
function weekendRiders(waves: WaveRow[]) {
  const maxByCategory = new Map<string, number>();
  for (const wave of waves) {
    if (wave.event === 'twilight') continue;
    maxByCategory.set(wave.category, Math.max(maxByCategory.get(wave.category) ?? 0, wave.fieldSize));
  }
  let riders = 0;
  let bothDays = 0;
  for (const [category, biggest] of maxByCategory) {
    const pool = Math.ceil(biggest * 1.25);
    riders += pool;
    const hills = waves.find((wave) => wave.event === 'hills' && wave.category === category)?.fieldSize ?? 0;
    const streets = waves.find((wave) => wave.event === 'streets' && wave.category === category)?.fieldSize ?? 0;
    const overlapEnd = Math.min(hills, pool);
    const overlapStart = Math.max(1, pool - streets + 1);
    if (hills > 0 && streets > 0 && overlapEnd >= overlapStart) bothDays += overlapEnd - overlapStart + 1;
  }
  return { riders, bothDays, licences: new Set(Array.from({ length: riders }, (_, index) => `D${900001 + index}`)) };
}

const DOCKER_STUB = `const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(process.env.DOCKER_LOG, JSON.stringify({ args }) + '\\n');
if (args[0] === 'ps') {
  process.stdout.write(fs.readFileSync(process.env.PS_OUTPUT_FILE));
  process.exit(0);
}
if (args[0] === 'exec') {
  const chunks = [];
  process.stdin.on('data', (chunk) => chunks.push(chunk));
  process.stdin.on('end', () => {
    fs.appendFileSync(process.env.DOCKER_SQL, JSON.stringify({
      args,
      stdin: Buffer.concat(chunks).toString('utf8'),
    }) + '\\n');
    const status = Number(process.env.PSQL_STATUS || '0');
    if (status !== 0) {
      process.stderr.write('psql failed\\n');
      process.exit(status);
    }
    process.stdout.write('PSQL_NOISE\\n');
    process.exit(0);
  });
  return;
}
process.stderr.write('unexpected docker command\\n');
process.exit(1);
`;

function readJsonLines<T>(filePath: string): T[] {
  const text = readFileSync(filePath, 'utf8').trim();
  if (!text) return [];
  return text.split('\n').map((line) => JSON.parse(line) as T);
}

function runLoader(options: { checkStatus: number; psOutput: string; psqlStatus?: number }) {
  const root = mkdtempSync(join(tmpdir(), 'demo-race-'));
  try {
    const bin = join(root, 'bin');
    mkdirSync(join(root, 'scripts'), { recursive: true });
    mkdirSync(join(root, 'supabase/demo'), { recursive: true });
    mkdirSync(bin);
    const script = source('scripts/local-demo-data.sh');
    const seed = source('supabase/demo/demo-seed.sql');
    const loaderPath = join(root, 'scripts/local-demo-data.sh');
    writeFileSync(loaderPath, script);
    chmodSync(loaderPath, 0o755);
    writeFileSync(join(root, 'supabase/demo/demo-seed.sql'), seed);
    const checkLog = join(root, 'check.log');
    const dockerLog = join(root, 'docker.log');
    const sqlLog = join(root, 'sql.log');
    const psOutput = join(root, 'ps-output.txt');
    writeFileSync(checkLog, '');
    writeFileSync(dockerLog, '');
    writeFileSync(sqlLog, '');
    writeFileSync(psOutput, options.psOutput);
    const checkPath = join(root, 'scripts/local-stack-start.sh');
    writeFileSync(checkPath, `#!/bin/bash
printf '%s\\n' "$*" >> "$CHECK_LOG"
exit ${options.checkStatus}
`);
    chmodSync(checkPath, 0o755);
    const stubJs = join(root, 'stub.js');
    writeFileSync(stubJs, DOCKER_STUB);
    const dockerPath = join(bin, 'docker');
    writeFileSync(dockerPath, `#!/bin/bash
exec node ${JSON.stringify(stubJs)} "$@"
`);
    chmodSync(dockerPath, 0o755);

    const result = spawnSync(loaderPath, [], {
      encoding: 'utf8',
      timeout: 10_000,
      env: {
        ...process.env,
        PATH: `${bin}${delimiter}${process.env.PATH ?? ''}`,
        CHECK_LOG: checkLog,
        DOCKER_LOG: dockerLog,
        DOCKER_SQL: sqlLog,
        PS_OUTPUT_FILE: psOutput,
        PSQL_STATUS: String(options.psqlStatus ?? 0),
      },
    });

    return {
      status: result.status,
      stdout: result.stdout ?? '',
      stderr: `${result.stderr ?? ''}${result.error ? `\n${result.error.message}` : ''}`,
      checks: readFileSync(checkLog, 'utf8'),
      docker: readJsonLines<DockerCall>(dockerLog),
      sql: readJsonLines<ExecCall>(sqlLog),
      seed,
      script,
    };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test('the demo weekend matches the loader and the database check @smoke', () => {
  const seed = source('supabase/demo/demo-seed.sql');
  const check = source('supabase/tests/demo/demo_seed.sql');
  const loader = source('scripts/local-demo-data.sh');
  const events = demoEvents(seed);
  const waves = demoWaves(seed);
  const totals = fieldTotals(events, waves);
  const riders = weekendRiders(waves);

  expect(events.map(({ name, date, discipline }) => [name, date, discipline])).toEqual([
    ['Demo Hills Road Race', '2030-04-13', 'road'],
    ['Demo Streets Criterium', '2030-04-14', 'criterium'],
    ['Demo Twilight Criterium', '2030-05-02', 'criterium'],
  ]);
  expect(totals).toEqual({
    hills: { waves: 12, entries: 418 },
    streets: { waves: 12, entries: 313 },
    twilight: { waves: 3, entries: 0 },
  });
  expect(waves.filter((wave) => wave.event === 'twilight').every((wave) => wave.fieldSize === 0)).toBe(true);
  expect(riders).toMatchObject({ riders: 563, bothDays: 171 });
  expect(riders.bothDays).toBeGreaterThanOrEqual(100);

  const summary = events
    .map((event) => `${event.name}: ${totals[event.key].waves} waves, ${totals[event.key].entries} entries`)
    .join('; ');
  expect(check).toContain(summary);
  expect(check).toContain(`count(*) <> ${riders.riders} or count(distinct name) <> ${riders.riders}`);
  expect(check).toContain("licence_number !~ '^D9[0-9]{5}$'");
  expect(check).toContain('having count(distinct event_id) = 2');
  expect(check).toContain(') < 100 then');

  expect(loader).toContain('Demo Hills Road Race (2030-04-13): 12 waves, 418 riders entered');
  expect(loader).toContain('Demo Streets Criterium (2030-04-14): 12 waves, 313 riders entered');
  expect(loader).toContain('Demo Twilight Criterium (2030-05-02): 3 waves, empty start list.');
  expect(loader).not.toContain('demo_seed.sql');

  const publicInserts = [...seed.matchAll(/insert into public\.(\w+)/g)].map((match) => match[1]);
  expect(publicInserts).toEqual(['organizations', 'events', 'races', 'categories', 'riders', 'entries', 'race_devices', 'race_starts', 'crossings']);
  expect(seed.match(/on conflict[\s\S]*?do nothing/g)).toHaveLength(publicInserts.length);
  expect(seed).toContain("'D' || (900000 + rider_no)");
  expect(seed).toContain("'Demo Cycling Club'");
  expect(seed.includes('@')).toBe(false);
  expect(seed.toLowerCase()).not.toContain('delete from');
  expect(seed.toLowerCase()).not.toMatch(/\bupdate public\./);

  const startList = seed.slice(seed.indexOf('create temp table demo_entries'), seed.indexOf('insert into public.entries'));
  expect(insertBody(seed, 'public.entries')).toBe(
    'insert into public.entries (event_id, race_id, category_id, rider_id, bib, team)\n'
      + 'select event_id, race_id, category_id, rider_id, bib, team from demo_entries\n'
      + 'on conflict do nothing',
  );
  expect(startList).toContain("wave.event_key = 'hills'");
  expect(startList).toContain("wave.event_key = 'streets'");
  expect(startList).not.toContain('twilight');
  const crossingsInsert = insertBody(seed, 'public.crossings');
  expect(seed.indexOf('lock table public.race_starts, public.crossings in share row exclusive mode;'))
    .toBeLessThan(seed.indexOf('create temp table demo_untimed'));
  expect(seed.indexOf('lock table public.race_starts')).toBeGreaterThanOrEqual(0);
  expect(crossingsInsert).toContain('where wave.id in (select id from demo_untimed)');
  expect(insertBody(seed, 'public.race_starts')).toContain('where wave.id in (select id from demo_untimed)');
  expect(crossingsInsert).toContain("start.entered_by = md5('demo:starter')::uuid");
  expect(seed).toContain("from demo_waves where event_key <> 'twilight')\n  and not exists (select from public.race_starts where race_id = wave.id)");
  expect(crossingsInsert).toContain('from demo_entries as seeded');
  expect(seed).toContain('  and not exists (select from public.crossings where race_id = wave.id);');
});

test('the twilight import previews cleanly and half its riders already raced @smoke', () => {
  const seed = source('supabase/demo/demo-seed.sql');
  const waves = demoWaves(seed);
  const { licences } = weekendRiders(waves);
  const twilightCategories = [...new Set(
    waves.filter((wave) => wave.event === 'twilight').map((wave) => wave.category),
  )].sort();
  const csv = source('supabase/demo/twilight-import.csv');
  const { entries, problems } = previewRegistrations(csv);

  expect(problems).toEqual([]);
  expect(entries).toHaveLength(46);
  expect([...new Set(entries.map((entry) => entry.category))].sort()).toEqual(twilightCategories);
  expect(twilightCategories).toEqual(['Cat 3', 'Cat 4', 'Pro/1/2', 'Women Open']);
  expect(entries.every((entry) => (
    entry.licence !== null
    && /^D9\d{5}$/.test(entry.licence)
    && entry.bib !== null
    && entry.birthYear !== null
  ))).toBe(true);
  expect(JSON.stringify(entries).includes('@')).toBe(false);
  expect(csv.split('\n').filter((line) => line.includes('@'))).toHaveLength(46);
  expect(entries.filter((entry) => entry.licence !== null && licences.has(entry.licence))).toHaveLength(23);
});

test('the demo loader writes the seed only after the loopback check passes @smoke', () => {
  const refused = runLoader({
    checkStatus: 1,
    psOutput: 'supabase_db_race-results-app\n',
  });
  expect(refused.status).toBe(1);
  expect(refused.stdout).toBe('');
  expect(refused.stderr).toBe('Restart it with: supabase stop && scripts/local-stack-start.sh\n');
  expect(refused.checks).toBe('--check\n');
  expect(refused.docker).toEqual([]);
  expect(refused.sql).toEqual([]);

  const missing = runLoader({
    checkStatus: 0,
    psOutput: 'supabase_kong_race-results-app\n',
  });
  expect(missing.status).toBe(1);
  expect(missing.stdout).toBe('');
  expect(missing.stderr).toBe('The local stack isn’t running. Run: scripts/local-stack-start.sh\n');
  expect(missing.docker.map((call) => call.args)).toEqual([['ps', '--format', '{{.Names}}']]);
  expect(missing.sql).toEqual([]);

  const loaded = runLoader({
    checkStatus: 0,
    psOutput: 'supabase_db_other\nsupabase_db_race-results-app\n',
  });
  const banner = loaded.script.match(/cat <<'DONE'\n([\s\S]*?)\nDONE\n/);
  expect(banner).not.toBeNull();
  expect(loaded.status).toBe(0);
  expect(loaded.stderr).toBe('');
  expect(loaded.stdout).toBe(`${banner?.[1]}\n`);
  expect(loaded.stdout).not.toContain('PSQL_NOISE');
  expect(loaded.checks).toBe('--check\n');
  expect(loaded.docker.map((call) => call.args[0])).toEqual(['ps', 'exec']);
  expect(loaded.sql).toEqual([{
    args: [
      'exec', '-i', 'supabase_db_race-results-app',
      'psql', '-X', '-q', '-v', 'ON_ERROR_STOP=1', '--single-transaction', '-f', '-',
      '-U', 'postgres', '-d', 'postgres',
    ],
    stdin: loaded.seed,
  }]);

  const failed = runLoader({
    checkStatus: 0,
    psOutput: 'supabase_db_race-results-app\n',
    psqlStatus: 1,
  });
  expect(failed.status).toBe(1);
  expect(failed.stdout).toBe('');
  expect(failed.stderr).toBe('psql failed\n');
  expect(failed.sql).toHaveLength(1);
  expect(failed.sql[0]?.stdin).toBe(failed.seed);
});
