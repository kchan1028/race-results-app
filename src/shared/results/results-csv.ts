import { resultClock } from './clock';

export type ResultsCsvRow = {
  place: number | null;
  bib: number;
  name: string;
  team: string | null;
  category: string;
  laps: number | null;
  time: number | null;
  gap: number | null;
  status: string;
};

const headers = ['Place', 'Bib', 'Name', 'Team', 'Category', 'Laps', 'Time', 'Gap', 'Status', 'Points'];
// A leading + is included because a gap is written as +0:00:00.
const formulaStart = /^[=+\-@\t\r]/;

function cell(value: string) {
  const safe = formulaStart.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

function gapText(row: ResultsCsvRow) {
  if (row.gap === null || row.gap < 0 || row.place === 1) return '';
  return `+${resultClock(row.gap)}`;
}

/** Columns from the results list. Points stay empty until a series awards them. */
export function resultsCsv(rows: readonly ResultsCsvRow[]) {
  const lines = [headers.join(',')];
  for (const row of rows) {
    lines.push([
      cell(row.place === null ? '' : String(row.place)),
      cell(String(row.bib)),
      cell(row.name),
      cell(row.team ?? ''),
      cell(row.category),
      cell(row.laps === null ? '' : String(row.laps)),
      cell(row.time === null ? '' : resultClock(row.time)),
      cell(gapText(row)),
      cell(row.status),
      cell(''),
    ].join(','));
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

/** ASCII fallback stays results.csv. This name is only the UTF-8 filename. */
export function resultsFileName(waveName: string) {
  const cleaned = waveName.replace(/[\r\n"]/g, '').trim().slice(0, 80);
  return `${cleaned || 'results'}.csv`;
}

export function resultsContentDisposition(waveName: string) {
  const filename = encodeURIComponent(resultsFileName(waveName)).replaceAll("'", '%27');
  return `attachment; filename="results.csv"; filename*=UTF-8''${filename}`;
}
