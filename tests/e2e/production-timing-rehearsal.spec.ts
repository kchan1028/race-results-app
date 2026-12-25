// @covers playwright.timing-rehearsal.config.ts
// @covers playwright.offline.config.ts
// @covers tests/rehearsal/**
// @covers scripts/rehearse-timing.sh
// @covers supabase/tests/fixtures/production-timing-rehearsal.sql
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { expect, test } from '@playwright/test';

const playwrightCli = path.join(process.cwd(), 'node_modules/@playwright/test/cli.js');

function listedTests(config: string): string {
  const listed = spawnSync(process.execPath, [playwrightCli, 'test', '--config', config, '--list'], { encoding: 'utf8' });
  expect(listed.status, listed.stderr).toBe(0);
  return listed.stdout;
}

test('rehearsal configs run the production scenarios and the offline reload @smoke', () => {
  const production = listedTests('playwright.timing-rehearsal.config.ts');
  const offline = listedTests('playwright.offline.config.ts');

  expect(production).toContain('production-timing.spec.ts');
  expect(production).not.toContain('timing-offline-reload.spec.ts');
  expect(production).toContain('the timing console and judge complete the synthetic freeze and comparison');
  expect(production).toContain('a clean wave is approved when its timer ends it, without an official');
  expect(production).toContain('released results give the series its standings');
  expect(production).toContain('an official signs off released results, which locks them until they are reopened');
  expect(production).toContain('Total: 4 tests in 1 file');
  expect(offline).toContain('timing-offline-reload.spec.ts');
  expect(offline).not.toContain('production-timing.spec.ts');
  expect(offline).toContain('Total: 1 test in 1 file');
});

const reviewedWave = '20000000-0000-4000-8000-000000000003';
const cleanWave = '20000000-0000-4000-8000-000000000006';
const officialAccount = '10000000-0000-4000-8000-000000000001';
const timerAccount = '10000000-0000-4000-8000-000000000002';

function waveChecks(script: string) {
  return [...script.matchAll(/check_wave "\$(\w+)" (\S+) "([\s\S]*?)"/g)].map((match) => ({
    wave: match[1],
    expected: match[2],
    query: match[3].replace(/\s+/g, ' ').trim(),
  }));
}

test('the runner scores the clean wave apart from the wave an official must approve @smoke', () => {
  const script = readFileSync('scripts/rehearse-timing.sh', 'utf8');
  expect(script).toContain(`reviewed_wave=${reviewedWave}`);
  expect(script).toContain(`clean_wave=${cleanWave}`);
  expect(script.match(/test "\$\(run_sql/g)).toHaveLength(1);
  expect(script).toContain('check_wave() { test "$(run_sql -At -v wave="$1" <<<"$3")" = "$2" || { echo "Expected $2 from: $3" >&2; exit 1; }; }');
  const rulings = 'select count(*) from public.entry_rulings as ruling join public.entries as entry on entry.id = ruling.entry_id where entry.race_id = :\'wave\'';
  const loads = 'select count(*) from public.official_result_loads where race_id = :\'wave\'';
  const crossings = 'select count(*) from public.crossings where race_id = :\'wave\'';
  const reports = 'select crossing_count from public.device_wave_events where race_id = :\'wave\'';
  const needsOfficial = 'select needs_official from public.races where id = :\'wave\'';
  expect(waveChecks(script)).toEqual([
    { wave: 'reviewed_wave', expected: 'official:true', query: `select string_agg(approval || ':' || (frozen_by = '${officialAccount}')::text, ',') from public.result_snapshots where race_id = :'wave'` },
    { wave: 'reviewed_wave', expected: '1', query: rulings },
    { wave: 'reviewed_wave', expected: '1', query: 'select count(*) from public.result_snapshots as snapshot join public.race_confirmations as confirmation on confirmation.id = snapshot.confirmation_id where snapshot.race_id = :\'wave\' and confirmation.ruling_watermark = snapshot.rulings_watermark and confirmation.ruling_watermark <> jsonb_build_object()' },
    { wave: 'reviewed_wave', expected: '1', query: loads },
    { wave: 'reviewed_wave', expected: '12', query: reports },
    { wave: 'reviewed_wave', expected: '15', query: crossings },
    { wave: 'reviewed_wave', expected: '1', query: 'select count(*) from public.crossings as revised join public.crossings as original using (race_id, crossing_id) where race_id = :\'wave\' and original.version = 1 and original.bib is null and revised.bib = 103 and revised.bib_correction_evidence is not null and revised.crossed_at_ms = original.crossed_at_ms' },
    { wave: 'reviewed_wave', expected: '1', query: 'select count(*) from public.crossings where race_id = :\'wave\' and deleted and version = 2 and device_seq is null' },
    { wave: 'reviewed_wave', expected: 't', query: needsOfficial },
    { wave: 'clean_wave', expected: 'automatic:true', query: `select string_agg(approval || ':' || (frozen_by = '${timerAccount}')::text, ',') from public.result_snapshots where race_id = :'wave'` },
    { wave: 'clean_wave', expected: 'f', query: needsOfficial },
    { wave: 'clean_wave', expected: '0', query: rulings },
    { wave: 'clean_wave', expected: '3', query: crossings },
    { wave: 'clean_wave', expected: '0', query: loads },
    { wave: 'clean_wave', expected: 'released,signed_off,reopened', query: 'select string_agg(action, \',\' order by id) from public.result_changes where race_id = :\'wave\'' },
    { wave: 'clean_wave', expected: '3', query: reports },
  ]);
});

test('the clean wave fixture has its own riders and phone @smoke', () => {
  const fixture = readFileSync('supabase/tests/fixtures/production-timing-rehearsal.sql', 'utf8');
  const splitAt = fixture.indexOf('A second wave with no problems');
  const cleanFixture = fixture.slice(splitAt);
  const reviewedFixture = fixture.slice(0, splitAt);
  expect(splitAt).toBeGreaterThan(fixture.indexOf('preselected_for_shadow = true'));
  expect(cleanFixture).toContain(`'${cleanWave}', '20000000-0000-4000-8000-000000000002', 'Clean wave', 1000, 24`);
  expect(cleanFixture).toContain('for bib in 201..203 loop');
  expect(cleanFixture).toContain("'20000000-0000-4000-8000-000000000008','primary',1000");
  expect(cleanFixture).toContain(`'${cleanWave}','20000000-0000-4000-8000-000000000008'`);
  expect(cleanFixture).toContain(`'${timerAccount}'`);
  expect(cleanFixture).not.toContain(reviewedWave);
  expect(cleanFixture).not.toContain('20000000-0000-4000-8000-000000000005');
  expect(reviewedFixture).toContain('for bib in 101..103 loop');
  expect(reviewedFixture).toContain('for bib in 104..112 loop');
  expect(reviewedFixture).not.toContain('201..203');
});

test('wave review loads the requested wave, and each scenario states its outcome @smoke', () => {
  const service = readFileSync('tests/rehearsal/timing-service.cjs', 'utf8');
  const reviewHandler = service.slice(
    service.indexOf("resource === '/rest/v1/rpc/load_official_wave_review'"),
    service.indexOf("resource === '/rest/v1/rpc/list_wave_entry_rulings'"),
  );
  expect(reviewHandler).toContain('const args = await bodyOf(req)');
  expect(reviewHandler).toContain('load_official_wave_review($1)');
  expect(reviewHandler).toContain('[args.wave_id]');
  expect(reviewHandler).not.toContain(reviewedWave);
  expect(reviewHandler).not.toContain(cleanWave);

  const scenario = readFileSync('tests/rehearsal/production-timing.spec.ts', 'utf8');
  const cleanAt = scenario.indexOf('a clean wave is approved when its timer ends it, without an official');
  const cleanScenario = scenario.slice(cleanAt);
  expect(cleanScenario).toContain(`'${cleanWave}'`);
  expect(cleanScenario).toContain("getByText('Results approved automatically.')");
  expect(cleanScenario).toContain('const finishers = [202, 201, 203]');
  expect(cleanScenario).not.toContain(reviewedWave);
  expect(scenario.slice(0, cleanAt)).toContain("getByText('An official needs to approve this wave on Wave review: some crossings need fixing.')");
});

test('the timing service refuses a database that is not on loopback @smoke', () => {
  const refused = spawnSync(process.execPath, ['tests/rehearsal/timing-service.cjs'], {
    encoding: 'utf8',
    env: { ...process.env, RACE_TEST_POSTGRES_URL: 'postgresql://postgres:fixture@example.invalid:5432/postgres' },
  });
  expect(refused.status).not.toBe(0);
  expect(refused.stderr).toContain('127.0.0.1');
  expect(refused.stderr).not.toContain('fixture@');
});
