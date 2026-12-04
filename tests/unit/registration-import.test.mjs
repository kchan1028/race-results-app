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
  const { entries } = buildImportPreview(header.cells, records, mapColumns(header.cells));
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
  const { problems } = buildImportPreview(header.cells, records, mapColumns(header.cells));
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

test('a blank licence is never a duplicate', () => {
  const records = [{ row: 2, cells: ['A', '', 'X'] }, { row: 3, cells: ['B', '', 'X'] }];
  assert.deepEqual(buildImportPreview(['Name', 'Licence', 'Category'], records, { name: 0, licence: 1, category: 2 }).problems, []);
});

test('only an approved header can feed a kept field, so contact columns never can', () => {
  const headers = ['Rider Name', 'Email', 'Mobile Phone', 'State', 'Country', 'Team'];
  assert.deepEqual(mapColumns(headers), { name: 0, team: 5 });
  for (const index of [1, 2, 3, 4]) {
    assert.throws(() => buildImportPreview(headers, [], { name: 0, team: index }), RangeError);
  }
});

test('rejects text after a closing quote instead of guessing', () => {
  assert.throws(() => parseCsv('Name,Category\n"Ana"Rider,W\n'), /Row 2 has text after a closing quote/);
  assert.throws(() => parseCsv('Name,Category\nAna"Rider,W\n'), /Row 2 has a quote inside an unquoted field/);
  assert.deepEqual(parseCsv('"Ana",W\n')[0].cells, ['Ana', 'W']);
});

test('a row with the wrong number of columns is reported and left out', () => {
  const [header, ...records] = parseCsv('Name,Email,Team,Category\nana@example.test,Club,Women 1/2/3\nBen,ben@example.test,Club,Men\n');
  const { entries, problems } = buildImportPreview(header.cells, records, mapColumns(header.cells));
  assert.deepEqual(problems.map(({ row, kind }) => [row, kind]), [[2, 'wrong-column-count']]);
  assert.deepEqual(entries.map(({ name }) => name), ['Ben']);
  assert.equal(JSON.stringify(entries).includes('example.test'), false);
});

test('a birth date with no usable year is reported, not silently dropped', () => {
  const headers = ['Name', 'Category', 'Date of Birth'];
  const values = ['not a date', '01/02/90', 'wrong rider, see 1990', '1990-99-99', '2/30/1991', '1990', '1990-04-02', '4/2/1990'];
  const records = values.map((value, index) => ({ row: index + 2, cells: ['Rider', 'W', value] }));
  const { entries, problems } = buildImportPreview(headers, records, mapColumns(headers));
  assert.deepEqual(problems.map(({ row, kind }) => [row, kind]), [2, 3, 4, 5, 6, 7].map((row) => [row, 'invalid-birth-year']));
  assert.deepEqual(entries.map(({ birthYear }) => birthYear), [null, null, null, null, null, null, 1990, 1990]);
  assert.equal(problems.some(({ message }) => values.some((value) => message.includes(value))), false);
});

test('the most explicit header wins and identical headers are rejected as ambiguous', () => {
  assert.deepEqual(mapColumns(['Number', 'Name', 'Bib', 'Category']), { bib: 2, name: 1, category: 3 });
  assert.throws(() => mapColumns(['Name', 'Bib', 'bib']), /more than one "Bib" column/);
});
