// @covers src/shared/import/csv.ts
// @covers src/shared/import/registrations.ts
import { expect, test } from '@playwright/test';

import * as registrations from '../../src/shared/import/registrations';

const { previewRegistrations } = registrations;

// All riders, licences and contact details below are fictional.
const thisYear = new Date().getUTCFullYear();
const futureYear = thisYear + 1;

function csv(lines: readonly string[]): string {
  return `${lines.join('\n')}\n`;
}

const bikeRegExport = `﻿${[
  'First Name,Last Name,Email,Phone,Team,Category Entered,Bib,License Number,Date of Birth,Emergency Contact',
  'Ana,Rider,ana@example.test,555-0101,"Fixture Team, East",Women 1/2/3,101,F100001,1990-04-02,Pat 555-0199',
  'Ben,"Quote ""BQ"" Rider",ben@example.test,555-0102,,Men 4/5,102,,1985-11-30,',
  '',
  `Cy,Rider,cy@example.test,555-0103,Fixture Team,Men 4/5,102,f100001,${futureYear}-01-01,Sam`,
  'Dee,,dee@example.test,,,,x7,,,',
].join('\r\n')}\r\n`;

test('a registration preview keeps the allowlisted fields and drops contact columns @smoke', () => {
  expect(Object.keys(registrations)).toEqual(['previewRegistrations']);

  const { entries } = previewRegistrations(bikeRegExport);

  expect(entries).toEqual([
    {
      row: 2,
      name: 'Ana Rider',
      team: 'Fixture Team, East',
      category: 'Women 1/2/3',
      bib: 101,
      licence: 'F100001',
      birthYear: 1990,
    },
    {
      row: 3,
      name: 'Ben Quote "BQ" Rider',
      team: null,
      category: 'Men 4/5',
      bib: 102,
      licence: null,
      birthYear: 1985,
    },
    {
      row: 5,
      name: 'Cy Rider',
      team: 'Fixture Team',
      category: 'Men 4/5',
      bib: 102,
      licence: 'f100001',
      birthYear: null,
    },
    {
      row: 6,
      name: 'Dee',
      team: null,
      category: '',
      bib: null,
      licence: null,
      birthYear: null,
    },
  ]);
  const text = JSON.stringify(previewRegistrations(bikeRegExport));
  for (const secret of ['example.test', '555-01', 'Pat', 'Sam', '1990-04-02', '1985-11-30', `${futureYear}-01-01`]) {
    expect(text.includes(secret), secret).toBe(false);
  }
});

test('preview problems use the spreadsheet row and never repeat a birth date @smoke', () => {
  const { problems } = previewRegistrations(bikeRegExport);

  expect(problems).toEqual([
    { row: 5, kind: 'duplicate-bib', message: 'Row 5 repeats bib 102 from row 3.' },
    { row: 5, kind: 'duplicate-licence', message: 'Row 5 repeats licence f100001 from row 2.' },
    { row: 5, kind: 'invalid-birth-year', message: "Row 5 has a birth year or date that can't be read." },
    { row: 6, kind: 'missing-category', message: 'Row 6 has no category.' },
    { row: 6, kind: 'invalid-bib', message: 'Row 6 has bib "x7"; use a whole number above 0.' },
  ]);
});

test('approved headers win by specificity and contact headers cannot fill a kept field @smoke', () => {
  const explicit = previewRegistrations(csv([
    'Number,Name,Bib,Race,Race Category,Email',
    '7,Ana,101,Fixture Crit,Women 1/2/3,ana@example.test',
  ]));
  expect(explicit.entries[0]).toEqual({
    row: 2, name: 'Ana', team: null, category: 'Women 1/2/3', bib: 101, licence: null, birthYear: null,
  });
  expect(JSON.stringify(explicit)).not.toContain('example.test');

  const contact = previewRegistrations(csv([
    'Rider Name,Email,Mobile Phone,State,Country,Category',
    'Ana,a@example.test,555,CA,USA,W',
  ]));
  expect(contact.entries[0]).toEqual({
    row: 2, name: 'Ana', team: null, category: 'W', bib: null, licence: null, birthYear: null,
  });
  expect(JSON.stringify(contact)).not.toContain('example.test');
  expect(JSON.stringify(contact)).not.toContain('555');

  const joined = previewRegistrations(csv([
    'Name,First Name,Last Name,Club,Category',
    ',Ana,Rider,East Club,W',
    'Full Name,Ignored,Also,West Club,M',
  ]));
  expect(joined.entries.map(({ name, team }) => [name, team])).toEqual([
    ['Ana Rider', 'East Club'],
    ['Full Name', 'West Club'],
  ]);

  expect(() => previewRegistrations(csv(['Name,Bib,bib', 'Ana,1,2']))).toThrow(RangeError);
  expect(() => previewRegistrations(csv(['Name,Bib,bib', 'Ana,1,2']))).toThrow(/more than one "Bib" column/);
});

test('malformed quotes are rejected and a quoted line break stays one field', () => {
  expect(() => previewRegistrations(csv(['Name,Team', 'Ana,"Fixture', 'Ben,Team']))).toThrow(SyntaxError);
  expect(() => previewRegistrations(csv(['Name,Team', 'Ana,"Fixture', 'Ben,Team']))).toThrow(
    /Row 2 opens a quoted field that never closes/,
  );
  expect(() => previewRegistrations(csv(['Name,Category', '"Ana"Rider,W']))).toThrow(
    /Row 2 has text after a closing quote/,
  );
  expect(() => previewRegistrations(csv(['Name,Category', 'Ana"Rider,W']))).toThrow(
    /Row 2 has a quote inside an unquoted field/,
  );

  const preview = previewRegistrations('Name,Category\n"Ana, line\nbreak",W\nBen,M\n');
  expect(preview.problems).toEqual([]);
  expect(preview.entries.map(({ row, name, category }) => [row, name, category])).toEqual([
    [2, 'Ana, line\nbreak', 'W'],
    [3, 'Ben', 'M'],
  ]);
});

test('a blank licence is not a duplicate and a short or long row is left out', () => {
  expect(previewRegistrations(csv(['Name,License,Category', 'A,,X', 'B,,X'])).problems).toEqual([]);

  const preview = previewRegistrations(csv([
    'Name,Email,Team,Category',
    'ana@example.test,Club,Women 1/2/3',
    'Ben,ben@example.test,Club,Men',
    'Cee,cee@example.test,Club,Men,extra',
  ]));
  expect(preview.problems).toEqual([
    {
      row: 2,
      kind: 'wrong-column-count',
      message: 'Row 2 has 3 columns but the header has 4. It was left out.',
    },
    {
      row: 4,
      kind: 'wrong-column-count',
      message: 'Row 4 has 5 columns but the header has 4. It was left out.',
    },
  ]);
  expect(preview.entries).toEqual([
    { row: 3, name: 'Ben', team: 'Club', category: 'Men', bib: null, licence: null, birthYear: null },
  ]);
  expect(JSON.stringify(preview)).not.toContain('ana@example.test');
  expect(JSON.stringify(preview)).not.toContain('cee@example.test');
});

test('a missing name or category stays on the preview with a row problem', () => {
  const preview = previewRegistrations(csv(['Name,Category,Bib', ',Women,4', 'No Cat, ,0']));

  expect(preview.entries).toEqual([
    { row: 2, name: '', team: null, category: 'Women', bib: 4, licence: null, birthYear: null },
    { row: 3, name: 'No Cat', team: null, category: '', bib: null, licence: null, birthYear: null },
  ]);
  expect(preview.problems).toEqual([
    { row: 2, kind: 'missing-name', message: 'Row 2 has no rider name.' },
    { row: 3, kind: 'missing-category', message: 'Row 3 has no category.' },
    { row: 3, kind: 'invalid-bib', message: 'Row 3 has bib "0"; use a whole number above 0.' },
  ]);
});

test('birth dates count only as real dates and a birth year column counts only as a year', () => {
  const dateValues = ['not a date', '01/02/90', 'wrong rider, see 1990', '1990-99-99', '2/30/1991', '1990', '1990-04-02', '4/2/1990'];
  const dates = previewRegistrations(csv([
    'Name,Category,Date of Birth',
    ...dateValues.map((value) => `Rider,W,"${value}"`),
  ]));

  expect(dates.problems.map(({ row, kind }) => [row, kind])).toEqual(
    [2, 3, 4, 5, 6, 7].map((row) => [row, 'invalid-birth-year']),
  );
  expect(dates.entries.map(({ birthYear }) => birthYear)).toEqual([null, null, null, null, null, null, 1990, 1990]);
  for (const problem of dates.problems) {
    expect(problem.message).toBe(`Row ${problem.row} has a birth year or date that can't be read.`);
  }
  const dateText = JSON.stringify(dates);
  for (const value of dateValues) {
    expect(dates.problems.some(({ message }) => message.includes(value)), value).toBe(false);
    if (value !== '1990') expect(dateText.includes(value), value).toBe(false);
  }

  const years = previewRegistrations(csv([
    'Name,Category,Birth Year',
    'Old,W,1899',
    'Edge,W,1900',
    `Now,W,${thisYear}`,
    `Next,W,${futureYear}`,
    'Dated,W,1990-04-02',
  ]));
  expect(years.entries.map(({ birthYear }) => birthYear)).toEqual([null, 1900, thisYear, null, null]);
  expect(years.problems).toEqual([2, 5, 6].map((row) => ({
    row,
    kind: 'invalid-birth-year',
    message: `Row ${row} has a birth year or date that can't be read.`,
  })));
  const yearText = JSON.stringify(years);
  for (const secret of ['1899', String(futureYear), '1990-04-02']) {
    expect(yearText.includes(secret), secret).toBe(false);
  }
});

test('an empty file or a header with no riders previews nothing', () => {
  expect(previewRegistrations('')).toEqual({ entries: [], problems: [] });
  expect(previewRegistrations('Name,Category')).toEqual({ entries: [], problems: [] });
  expect(previewRegistrations(csv(['Name,Category']))).toEqual({ entries: [], problems: [] });
});
