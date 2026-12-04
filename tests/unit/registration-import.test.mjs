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
  const records = parseCsv(csv);
  assert.deepEqual(records.map(({ row }) => row), [1, 2, 3, 5, 6]);
  assert.equal(records[0].cells[0], 'First Name');
  assert.equal(records[1].cells[4], 'Fixture Team, East');
  assert.equal(records[2].cells[1], 'Quote "BQ" Rider');
  assert.deepEqual(parseCsv('a,"line\nbreak"\n'), [{ row: 1, cells: ['a', 'line\nbreak'] }]);
});

test('rejects a file whose quoted field never closes instead of dropping later riders', () => {
  assert.throws(() => parseCsv('Name,Team\nAna,"Fixture\nBen,Team\n'), /Row 2 opens a quoted field that never closes/);
});

test('keeps only the allowlisted fields; contact columns never leave the module', () => {
  const [header, ...records] = parseCsv(csv);
  const { entries } = buildImportPreview(records, mapColumns(header.cells));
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
  const [header, ...records] = parseCsv(csv);
  const { problems } = buildImportPreview(records, mapColumns(header.cells));
  // Row 4 is blank in the file, so Cy is row 5 and Dee is row 6.
  assert.deepEqual(problems.map(({ row, kind }) => [row, kind]), [
    [5, 'duplicate-bib'],
    [5, 'duplicate-licence'],
    [5, 'invalid-birth-year'],
    [6, 'missing-category'],
    [6, 'invalid-bib'],
  ]);
  assert.match(problems[0].message, /repeats bib 102 from row 3/);
});

test('a blank licence is never a duplicate, and a manual mapping wins over the automatic one', () => {
  const records = [{ row: 2, cells: ['A', '', 'X'] }, { row: 3, cells: ['B', '', 'X'] }];
  assert.deepEqual(buildImportPreview(records, { name: 0, licence: 1, category: 2 }).problems, []);
  assert.deepEqual(mapColumns(['Name', 'Race', 'Wave'], { category: 2 }), { name: 0, category: 2 });
});

test('a manual mapping can never send a contact column into a kept field', () => {
  const headers = ['Rider', 'Email', 'Mobile Phone', 'Emergency Contact Name', 'Home Address'];
  for (const index of [1, 2, 3, 4]) {
    assert.throws(() => mapColumns(headers, { name: index }), RangeError);
  }
  assert.deepEqual(mapColumns(headers, { name: 0 }), { name: 0 });
});
