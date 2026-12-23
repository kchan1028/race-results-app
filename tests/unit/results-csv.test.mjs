import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

function moduleUrl(path, imports = {}) {
  let source = readFileSync(new URL(path, import.meta.url), 'utf8');
  for (const [specifier, url] of Object.entries(imports)) source = source.replaceAll(specifier, url);
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  });
  return 'data:text/javascript;base64,' + Buffer.from(outputText).toString('base64');
}

const { resultsCsv, resultsFileName, resultsContentDisposition } = await import(moduleUrl('../../src/shared/results/results-csv.ts', {
  './clock': moduleUrl('../../src/shared/results/clock.ts'),
}));

const header = 'Place,Bib,Name,Team,Category,Laps,Time,Gap,Status,Points';

function file(rows) {
  return resultsCsv(rows);
}

function row(overrides = {}) {
  return {
    place: 1, bib: 101, name: 'Ana Rider', team: 'Fixture Team', category: 'Women 1/2/3',
    laps: null, time: 3_661_000, gap: null, status: 'OK', ...overrides,
  };
}

test('writes the results columns, a quoted comma, empty points, and a trailing line break', () => {
  const csv = file([
    row({ team: 'Fixture Team, East', name: 'Ben "BQ" Rider' }),
    row({ place: 2, bib: 102, name: 'Cy Rider', team: null, category: '', laps: 19, time: null, gap: 0, status: 'DNF' }),
  ]);
  assert.equal(csv.startsWith(`\uFEFF${header}\r\n`), true);
  assert.equal(csv.endsWith('\r\n'), true);
  const lines = csv.slice(1).split('\r\n');
  assert.deepEqual(lines, [
    header,
    '1,101,"Ben ""BQ"" Rider","Fixture Team, East",Women 1/2/3,,1:01:01,,OK,',
    "2,102,Cy Rider,,,19,,'+0:00:00,DNF,",
    '',
  ]);
});

test('leaves the first place gap blank and clocks every measured time', () => {
  const csv = file([
    row({ gap: 1_500 }),
    row({ place: 2, bib: 102, time: 500, gap: 500, status: 'PULLED' }),
    row({ place: null, bib: 103, time: null, gap: null, status: 'DNS' }),
    row({ place: 4, bib: 104, time: 90_000, gap: -1, status: 'OK' }),
  ]);
  const lines = csv.slice(1).split('\r\n');
  assert.equal(lines[1].split(',')[6], '1:01:01');
  assert.equal(lines[1].split(',')[7], '');
  assert.match(lines[2], /,0:00:00,'\+0:00:00,PULLED,$/);
  assert.match(lines[3], /^,103,/);
  assert.match(lines[4], /,0:01:30,,OK,$/);
});

test('prefixes a cell that a spreadsheet would treat as a formula', () => {
  const csv = file([
    row({ name: '=HYPERLINK("http://example.test")', team: '+east', category: '-Ada', status: '@ok' }),
    row({ place: 2, bib: 7, name: '\tAda', team: 'A, B' }),
  ]);
  assert.match(csv, /"'=HYPERLINK\(""http:\/\/example.test""\)"/);
  assert.match(csv, /,'\+east,/);
  assert.match(csv, /,'-Ada,/);
  assert.match(csv, /,'@ok,/);
  assert.match(csv, /,'\tAda,"A, B"/);
});

test('keeps a short safe file name and drops line breaks and quotes', () => {
  assert.equal(resultsFileName('  Women "A"\r\nFinal  '), 'Women AFinal.csv');
  assert.equal(resultsFileName('   \n"  '), 'results.csv');
  assert.equal(resultsFileName('x'.repeat(90)).length, 84);
  assert.equal(
    resultsContentDisposition(`Men's 4`),
    `attachment; filename="results.csv"; filename*=UTF-8''Men%27s%204.csv`,
  );
});
