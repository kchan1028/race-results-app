// One CSV record with its spreadsheet row number (row 1 is the header). Blank rows are skipped
// but still counted, so problems point at the row a promoter sees.
export type CsvRecord = { row: number; cells: string[] };

// RFC 4180 CSV: quoted fields, doubled quotes, commas and line breaks inside quotes, CRLF or LF.
export function parseCsv(text: string): CsvRecord[] {
  const records: CsvRecord[] = [];
  let row: string[] = [];
  let quoteStartRow = 0;
  let field = '';
  let quoted = false;
  let closedQuote = false;
  const input = text.startsWith('﻿') ? text.slice(1) : text;
  for (let index = 0; index < input.length; index += 1) {
    const char = input[index];
    if (quoted) {
      if (char === '"' && input[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
        closedQuote = true;
      } else {
        field += char;
      }
    } else if (closedQuote && char !== ',' && char !== '\n' && char !== '\r') {
      // Text after a closing quote ("Ana"Rider) means the file is malformed; don't guess.
      throw new SyntaxError(`Row ${records.length + 1} has text after a closing quote. Check the file and export it again.`);
    } else if (char === '"' && field === '') {
      quoted = true;
      quoteStartRow = records.length + 1;
    } else if (char === '"') {
      throw new SyntaxError(`Row ${records.length + 1} has a quote inside an unquoted field. Check the file and export it again.`);
    } else if (char === ',') {
      row.push(field);
      field = '';
      closedQuote = false;
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && input[index + 1] === '\n') index += 1;
      row.push(field);
      records.push({ row: records.length + 1, cells: row });
      row = [];
      field = '';
      closedQuote = false;
    } else {
      field += char;
    }
  }
  if (quoted) {
    // Otherwise every later rider would vanish into one field without a warning.
    throw new SyntaxError(`Row ${quoteStartRow} opens a quoted field that never closes. Check the file and export it again.`);
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    records.push({ row: records.length + 1, cells: row });
  }
  return records.filter(({ cells }) => cells.some((cell) => cell.trim() !== ''));
}
