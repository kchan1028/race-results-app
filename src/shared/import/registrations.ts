// Turns a registration CSV (BikeReg export first) into a start-list preview. Only the allowlisted
// fields below leave this module; email, phone, address and every other column are dropped
// before anything can be stored (club MVP design D8).

export type ImportField = 'name' | 'firstName' | 'lastName' | 'team' | 'category' | 'bib' | 'licence' | 'birthYear' | 'birthDate';

export type ColumnMapping = Partial<Record<ImportField, number>>;

export type ImportedEntry = {
  row: number;
  name: string;
  team: string | null;
  category: string;
  bib: number | null;
  licence: string | null;
  birthYear: number | null;
};

export type ImportProblem = {
  row: number;
  kind: 'missing-name' | 'missing-category' | 'invalid-bib' | 'duplicate-bib' | 'duplicate-licence' | 'invalid-birth-year';
  message: string;
};

// Header names matched case-insensitively. Proposed: confirm against a real BikeReg export.
const aliases: Record<ImportField, string[]> = {
  name: ['name', 'rider name', 'full name'],
  firstName: ['first name', 'first'],
  lastName: ['last name', 'last'],
  team: ['team', 'team name', 'club', 'team/club'],
  category: ['category', 'category entered', 'race', 'race category'],
  bib: ['bib', 'bib number', 'number', 'race number'],
  licence: ['license', 'license number', 'license #', 'usac license', 'licence', 'licence number'],
  birthYear: ['birth year', 'year of birth'],
  birthDate: ['birth date', 'date of birth', 'dob', 'birthdate'],
};

// RFC 4180 CSV: quoted fields, doubled quotes, commas and line breaks inside quotes, CRLF or LF.
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const input = text.startsWith('﻿') ? text.slice(1) : text;
  for (let index = 0; index < input.length; index += 1) {
    const char = input[index];
    if (quoted) {
      if (char === '"' && input[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
    } else if (char === '"' && field === '') {
      quoted = true;
    } else if (char === ',') {
      row.push(field);
      field = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && input[index + 1] === '\n') index += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += char;
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((cells) => cells.some((cell) => cell.trim() !== ''));
}

// Maps known headers to fields. A promoter's manual choices replace the automatic ones.
export function mapColumns(headers: readonly string[], manual: ColumnMapping = {}): ColumnMapping {
  const mapping: ColumnMapping = {};
  const normalised = headers.map((header) => header.trim().toLowerCase());
  for (const field of Object.keys(aliases) as ImportField[]) {
    const index = normalised.findIndex((header) => aliases[field].includes(header));
    if (index !== -1) mapping[field] = index;
  }
  return { ...mapping, ...manual };
}

function cell(cells: readonly string[], index: number | undefined): string {
  return index === undefined ? '' : (cells[index] ?? '').trim();
}

export function buildImportPreview(rows: readonly (readonly string[])[], mapping: ColumnMapping): {
  entries: ImportedEntry[];
  problems: ImportProblem[];
} {
  const entries: ImportedEntry[] = [];
  const problems: ImportProblem[] = [];
  const bibRows = new Map<number, number>();
  const licenceRows = new Map<string, number>();

  rows.forEach((cells, index) => {
    const row = index + 2; // Spreadsheet row number: the header is row 1.
    const name = cell(cells, mapping.name)
      || [cell(cells, mapping.firstName), cell(cells, mapping.lastName)].filter(Boolean).join(' ');
    const category = cell(cells, mapping.category);
    const bibText = cell(cells, mapping.bib);
    const licence = cell(cells, mapping.licence) || null;
    const yearText = cell(cells, mapping.birthYear) || cell(cells, mapping.birthDate).match(/\b(19|20)\d{2}\b/)?.[0] || '';

    if (!name) problems.push({ row, kind: 'missing-name', message: `Row ${row} has no rider name.` });
    if (!category) problems.push({ row, kind: 'missing-category', message: `Row ${row} has no category.` });

    let bib: number | null = null;
    if (bibText) {
      bib = /^\d+$/.test(bibText) ? Number(bibText) : NaN;
      if (!Number.isSafeInteger(bib) || bib < 1) {
        problems.push({ row, kind: 'invalid-bib', message: `Row ${row} has bib "${bibText}"; use a whole number above 0.` });
        bib = null;
      } else if (bibRows.has(bib)) {
        problems.push({ row, kind: 'duplicate-bib', message: `Row ${row} repeats bib ${bib} from row ${bibRows.get(bib)}.` });
      } else {
        bibRows.set(bib, row);
      }
    }

    // A blank licence is allowed (day licences) and never counts as a duplicate.
    if (licence) {
      const key = licence.toLowerCase();
      if (licenceRows.has(key)) {
        problems.push({ row, kind: 'duplicate-licence', message: `Row ${row} repeats licence ${licence} from row ${licenceRows.get(key)}.` });
      } else {
        licenceRows.set(key, row);
      }
    }

    let birthYear: number | null = null;
    if (yearText) {
      birthYear = Number(yearText);
      if (!/^\d{4}$/.test(yearText) || birthYear < 1900 || birthYear > new Date().getUTCFullYear()) {
        problems.push({ row, kind: 'invalid-birth-year', message: `Row ${row} has birth year "${yearText}".` });
        birthYear = null;
      }
    }

    entries.push({ row, name, team: cell(cells, mapping.team) || null, category, bib, licence, birthYear });
  });

  return { entries, problems };
}
