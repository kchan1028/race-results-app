import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

function moduleUrl(path, imports = {}) {
  let source = readFileSync(new URL(path, import.meta.url), 'utf8');
  for (const [specifier, url] of Object.entries(imports)) source = source.replace(specifier, url);
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  });
  return 'data:text/javascript;base64,' + Buffer.from(outputText).toString('base64');
}

const registrations = await import(moduleUrl('../../src/shared/import/registrations.ts', {
  './csv': moduleUrl('../../src/shared/import/csv.ts'),
}));
const { previewRegistrations } = registrations;

// All riders, licences and contact details below are fictional.
const futureYear = new Date().getUTCFullYear() + 1;
const csv = [
  '﻿First Name,Last Name,Email,Phone,Team,Category Entered,Bib,License Number,Date of Birth,Emergency Contact',
  'Ana,Rider,ana@example.test,555-0101,"Fixture Team, East",Women 1/2/3,101,F100001,1990-04-02,Pat 555-0199',
  'Ben,"Quote ""BQ"" Rider",ben@example.test,555-0102,,Men 4/5,102,,1985-11-30,',
  '',
  `Cy,Rider,cy@example.test,555-0103,Fixture Team,Men 4/5,102,f100001,${futureYear}-01-01,Sam\r\nDee,,dee@example.test,,,,x7,,,`,
].join('\n');

const rows = (lines) => lines.join('\n') + '\n';

test('exports only the preview, so raw columns can never reach a caller', () => {
  assert.deepEqual(Object.keys(registrations), ['previewRegistrations']);
});

test('keeps only the allowlisted fields and reads quoted fields, CRLF and a byte-order mark', () => {
  const { entries } = previewRegistrations(csv);
  for (const entry of entries) {
    assert.deepEqual(Object.keys(entry).sort(), ['bib', 'birthYear', 'category', 'licence', 'name', 'row', 'team']);
  }
  const text = JSON.stringify(entries);
  for (const secret of ['example.test', '555-01', 'Pat', 'Sam', '04-02']) assert.equal(text.includes(secret), false, secret);
  assert.deepEqual(entries[0], {
    row: 2, name: 'Ana Rider', team: 'Fixture Team, East', category: 'Women 1/2/3', bib: 101, licence: 'F100001', birthYear: 1990,
  });
  assert.equal(entries[1].name, 'Ben Quote "BQ" Rider');
});

test('lists every preview problem with its spreadsheet row, counting blank rows', () => {
  const { problems } = previewRegistrations(csv);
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

test('rejects malformed quoting instead of guessing', () => {
  assert.throws(() => previewRegistrations(rows(['Name,Team', 'Ana,"Fixture', 'Ben,Team'])), /Row 2 opens a quoted field that never closes/);
  assert.throws(() => previewRegistrations(rows(['Name,Category', '"Ana"Rider,W'])), /Row 2 has text after a closing quote/);
  assert.throws(() => previewRegistrations(rows(['Name,Category', 'Ana"Rider,W'])), /Row 2 has a quote inside an unquoted field/);
  assert.equal(previewRegistrations(rows(['Name,Category', '"Ana, line\nbreak",W'])).entries[0].name, 'Ana, line\nbreak');
});

test('a blank licence is never a duplicate', () => {
  assert.deepEqual(previewRegistrations(rows(['Name,License,Category', 'A,,X', 'B,,X'])).problems, []);
});

test('only approved headers feed kept fields, so contact columns never can', () => {
  const { entries } = previewRegistrations(rows(['Rider Name,Email,Mobile Phone,State,Country,Category', 'Ana,a@example.test,555,CA,USA,W']));
  assert.deepEqual(entries[0], { row: 2, name: 'Ana', team: null, category: 'W', bib: null, licence: null, birthYear: null });
});

test('the most explicit header wins and identical headers are rejected as ambiguous', () => {
  const { entries } = previewRegistrations(rows(['Number,Name,Bib,Race,Race Category', '7,Ana,101,Fixture Crit,Women 1/2/3']));
  assert.deepEqual([entries[0].bib, entries[0].category], [101, 'Women 1/2/3']);
  assert.throws(() => previewRegistrations(rows(['Name,Bib,bib', 'Ana,1,2'])), /more than one "Bib" column/);
});

test('a row with the wrong number of columns is reported and left out', () => {
  const { entries, problems } = previewRegistrations(rows(['Name,Email,Team,Category', 'ana@example.test,Club,Women 1/2/3', 'Ben,ben@example.test,Club,Men']));
  assert.deepEqual(problems.map(({ row, kind }) => [row, kind]), [[2, 'wrong-column-count']]);
  assert.deepEqual(entries.map(({ name }) => name), ['Ben']);
});

test('birth dates count only as real dates and are never repeated in messages', () => {
  const values = ['not a date', '01/02/90', 'wrong rider, see 1990', '1990-99-99', '2/30/1991', '1990', '1990-04-02', '4/2/1990'];
  const { entries, problems } = previewRegistrations(rows(['Name,Category,Date of Birth', ...values.map((value) => `Rider,W,"${value}"`)]));
  assert.deepEqual(problems.map(({ row, kind }) => [row, kind]), [2, 3, 4, 5, 6, 7].map((row) => [row, 'invalid-birth-year']));
  assert.deepEqual(entries.map(({ birthYear }) => birthYear), [null, null, null, null, null, null, 1990, 1990]);
  assert.equal(problems.some(({ message }) => values.some((value) => message.includes(value))), false);
});

test('the demo import file previews cleanly and keeps no contact details', () => {
  const demo = readFileSync(new URL('../../supabase/demo/twilight-import.csv', import.meta.url), 'utf8');
  const { entries, problems } = previewRegistrations(demo);
  assert.deepEqual(problems, []);
  assert.equal(entries.length, 46);
  assert.deepEqual([...new Set(entries.map((entry) => entry.category))].sort(), ['Cat 3', 'Cat 4', 'Pro/1/2', 'Women Open']);
  assert.ok(entries.every((entry) => /^D9\d{5}$/.test(entry.licence) && entry.bib !== null));
  assert.ok(!JSON.stringify(entries).includes('@'));
});
