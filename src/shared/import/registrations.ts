import { parseCsv, type CsvRecord } from './csv';

// Turns a registration CSV (BikeReg export first) into a start-list preview. Only the allowlisted
// fields below leave this module; email, phone, address and every other column are dropped
// before anything can be stored (club MVP design D8).

type ImportField = 'name' | 'firstName' | 'lastName' | 'team' | 'category' | 'bib' | 'licence' | 'birthYear' | 'birthDate';

type ColumnMapping = Partial<Record<ImportField, number>>;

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
  kind: 'wrong-column-count' | 'missing-name' | 'missing-category' | 'invalid-bib' | 'duplicate-bib' | 'duplicate-licence' | 'invalid-birth-year';
  message: string;
};

// Header names matched case-insensitively, most explicit first. Proposed: confirm against a real
// BikeReg export.
const aliases: Record<ImportField, string[]> = {
  name: ['name', 'rider name', 'full name'],
  firstName: ['first name', 'first'],
  lastName: ['last name', 'last'],
  team: ['team', 'team name', 'club', 'team/club'],
  category: ['race category', 'category entered', 'category', 'race'],
  bib: ['bib', 'bib number', 'race number', 'number'],
  licence: ['license', 'license number', 'license #', 'usac license', 'licence', 'licence number'],
  birthYear: ['birth year', 'year of birth'],
  birthDate: ['birth date', 'date of birth', 'dob', 'birthdate'],
};

function normalise(header: string): string {
  return header.trim().toLowerCase();
}

// Maps known headers to fields. Only headers on a field's approved list can feed it, so a contact
// column can never reach a kept field. Manual mapping for unknown headers is Planned with the
// import screen.
function mapColumns(headers: readonly string[]): ColumnMapping {
  const mapping: ColumnMapping = {};
  const normalised = headers.map(normalise);
  for (const field of Object.keys(aliases) as ImportField[]) {
    // The most explicit matching header wins ("Bib" over "Number"); two identical headers are
    // ambiguous and stop the import.
    for (const alias of aliases[field]) {
      const matches = normalised.flatMap((header, index) => (header === alias ? [index] : []));
      if (matches.length > 1) throw new RangeError(`The file has more than one "${headers[matches[0]]}" column.`);
      if (matches.length === 1) {
        mapping[field] = matches[0];
        break;
      }
    }
  }
  return mapping;
}

// The year from a birth date in YYYY-MM-DD or M/D/YYYY form, only if the date exists.
function birthDateYear(text: string): string {
  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const us = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  const [year, month, day] = iso ? [iso[1], iso[2], iso[3]] : us ? [us[3], us[1], us[2]] : [];
  if (!year) return '';
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  return date.getUTCMonth() === Number(month) - 1 && date.getUTCDate() === Number(day) ? year : '';
}

function cell(cells: readonly string[], index: number | undefined): string {
  return index === undefined ? '' : (cells[index] ?? '').trim();
}

function buildImportPreview(headers: readonly string[], records: readonly CsvRecord[], mapping: ColumnMapping): {
  entries: ImportedEntry[];
  problems: ImportProblem[];
} {
  const entries: ImportedEntry[] = [];
  const problems: ImportProblem[] = [];
  const bibRows = new Map<number, number>();
  const licenceRows = new Map<string, number>();

  for (const { row, cells } of records) {
    // A row with missing or extra delimiters would shift values into the wrong fields.
    if (cells.length !== headers.length) {
      problems.push({ row, kind: 'wrong-column-count', message: `Row ${row} has ${cells.length} columns but the header has ${headers.length}. It was left out.` });
      continue;
    }
    const name = cell(cells, mapping.name)
      || [cell(cells, mapping.firstName), cell(cells, mapping.lastName)].filter(Boolean).join(' ');
    const category = cell(cells, mapping.category);
    const bibText = cell(cells, mapping.bib);
    const licence = cell(cells, mapping.licence) || null;
    const birthDate = cell(cells, mapping.birthDate);
    // A birth year column is checked as a year; a birth date column only as a full date.
    const yearColumn = cell(cells, mapping.birthYear);
    const yearText = yearColumn || (birthDate ? birthDateYear(birthDate) || 'unreadable' : '');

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
        // Don't repeat the value: a full birth date must not leave this module.
        problems.push({ row, kind: 'invalid-birth-year', message: `Row ${row} has a birth year or date that can't be read.` });
        birthYear = null;
      }
    }

    entries.push({ row, name, team: cell(cells, mapping.team) || null, category, bib, licence, birthYear });
  }

  return { entries, problems };
}

// The only way in: raw cells, contact columns and full birth dates stay inside this module.
// Throws a SyntaxError for malformed CSV and a RangeError for ambiguous headers.
export function previewRegistrations(text: string): { entries: ImportedEntry[]; problems: ImportProblem[] } {
  const [header, ...records] = parseCsv(text);
  if (!header) return { entries: [], problems: [] };
  return buildImportPreview(header.cells, records, mapColumns(header.cells));
}
