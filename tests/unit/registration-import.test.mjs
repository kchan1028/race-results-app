import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

const source = readFileSync(new URL('../../src/shared/import/registrations.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
});
const { parseCsv, mapColumns, buildImportPreview } = await import(
  'data:text/javascript;base64,' + Buffer.from(outputText).toString('base64')
);

// All riders, licences and contact details below are fictional.
const csv = [
  '﻿First Name,Last Name,Email,Phone,Team,Category Entered,Bib,License Number,Date of Birth,Emergency Contact',
  'Ana,Rider,ana@example.test,555-0101,"Fixture Team, East",Women 1/2/3,101,F100001,1990-04-02,Pat 555-0199',
  'Ben,"Quote ""BQ"" Rider",ben@example.test,555-0102,,Men 4/5,102,,1985-11-30,',
  '',
  'Cy,Rider,cy@example.test,555-0103,Fixture Team,Men 4/5,102,f100001,2031-01-01,Sam\r\nDee,,dee@example.test,,,,x7,,,',
].join('\n');

test('parses quoted fields, doubled quotes, CRLF, a byte-order mark and blank lines', () => {
  const rows = parseCsv(csv);
  assert.equal(rows.length, 5);
  assert.equal(rows[0][0], 'First Name');
  assert.equal(rows[1][4], 'Fixture Team, East');
  assert.equal(rows[2][1], 'Quote "BQ" Rider');
  assert.deepEqual(parseCsv('a,"line\nbreak"\n'), [['a', 'line\nbreak']]);
});

test('keeps only the allowlisted fields; contact columns never leave the module', () => {
  const [headers, ...rows] = parseCsv(csv);
  const { entries } = buildImportPreview(rows, mapColumns(headers));
  for (const entry of entries) {
    assert.deepEqual(Object.keys(entry).sort(), ['bib', 'birthYear', 'category', 'licence', 'name', 'row', 'team']);
  }
  const text = JSON.stringify(entries);
  for (const secret of ['example.test', '555-01', 'Pat', 'Sam']) assert.equal(text.includes(secret), false, secret);
  assert.deepEqual(entries[0], {
    row: 2, name: 'Ana Rider', team: 'Fixture Team, East', category: 'Women 1/2/3', bib: 101, licence: 'F100001', birthYear: 1990,
  });
});

test('lists every preview problem with its spreadsheet row', () => {
  const [headers, ...rows] = parseCsv(csv);
  const { problems } = buildImportPreview(rows, mapColumns(headers));
  assert.deepEqual(problems.map(({ row, kind }) => [row, kind]), [
    [4, 'duplicate-bib'],
    [4, 'duplicate-licence'],
    [4, 'invalid-birth-year'],
    [5, 'missing-category'],
    [5, 'invalid-bib'],
  ]);
  assert.match(problems[0].message, /repeats bib 102 from row 3/);
});

test('a blank licence is never a duplicate, and a manual mapping wins over the automatic one', () => {
  const rows = [['A', '', 'X'], ['B', '', 'X']];
  assert.deepEqual(buildImportPreview(rows, { name: 0, licence: 1, category: 2 }).problems, []);
  assert.deepEqual(mapColumns(['Name', 'Race', 'Wave'], { category: 2 }), { name: 0, category: 2 });
});
