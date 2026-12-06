'use client';

import { useRef, useState, type FormEvent } from 'react';
import { browserSupabase } from '../../../../client/supabase';
import { parseCsv } from '../../../../shared/import/csv';
import styles from './wave-review.module.css';

const statuses = new Set(['OK', 'PULLED', 'OTL', 'DNF', 'DNS', 'DQ']);
const columns = ['Bib', 'Status', 'Place', 'Laps down', 'Elapsed ms', 'Finish', 'Group elapsed ms', 'Protest correction'];
type Csv = { headers: string[]; records: ReturnType<typeof parseCsv>; mapping: string[] };

type Report = {
  verdict: 'PASS' | 'FAIL' | 'REFUSED' | 'UNVERIFIED' | 'INCONCLUSIVE';
  reason?: string;
  counts?: { capturedFinishers: number; officialFinishers: number; uncertainRows: number };
  differences?: { bib: number; field: string; shadow: string | number | null; official: string | number | null }[];
  explained?: { bib: number; field: string; reason: string }[];
};

const reasons: Record<string, string> = {
  'device-evidence': 'Finish reports are missing or disagree.',
  'finish-coverage': 'The wave did not meet the finish coverage or uncertainty threshold.',
  'comparison-times': 'Some finish times could not be compared.',
  'wave-not-ready': 'The wave does not have an eligible frozen result.',
  'invalid-result-rows': 'The result rows could not be matched.',
};

const explanations: Record<string, string> = {
  'uncertain-group': 'Group time needs review after an unmeasured placement.',
  'close-group-gap': 'The measured gap is close to the group cutoff.',
};

function wholeNumber(cell: string, minimum: number) {
  if (cell === '') return null;
  const value = Number(cell);
  if (!/^\d+$/.test(cell) || !Number.isSafeInteger(value) || value < minimum) {
    throw new Error('Enter whole numbers in the numeric columns.');
  }
  return value;
}

function parseRows(records: ReturnType<typeof parseCsv>) {
  const bibs = new Set<number>();
  return records.map(({ row, cells: input }) => {
    const cells = input.map((cell) => cell.trim());
    const [bib = '', status = '', place = '', laps = '', elapsed = '', finish = '', group = '', protest = ''] = cells;
    try {
      const number = wholeNumber(bib, 1);
      if (number === null || bibs.has(number)) throw new Error('Enter a unique bib.');
      if (cells.length > 8 || !statuses.has(status)) throw new Error('Check the columns and status.');
      if (finish && finish !== 'solo' && finish !== 'bunch') throw new Error('Enter solo or bunch for finish.');
      if (protest && protest !== 'yes') throw new Error('Enter yes for an official protest correction.');
      bibs.add(number);
      return {
        bib: number, status, place: wholeNumber(place, 1), laps_down: wholeNumber(laps, 0),
        elapsed_ms: wholeNumber(elapsed, 0), finish: finish || null,
        group_elapsed_ms: wholeNumber(group, 0), place_changed_after_protest: protest === 'yes',
      };
    } catch (error) {
      throw new Error(`Row ${row}. ${error instanceof Error ? error.message : 'Check the fields.'}`);
    }
  });
}

export function OfficialResultsPanel({ raceId, snapshotSeq }: { raceId: string; snapshotSeq: number }) {
  const [source, setSource] = useState('');
  const [csv, setCsv] = useState<Csv>();
  const [reading, setReading] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const [reviewed, setReviewed] = useState<{ rows: ReturnType<typeof parseRows>; loadId: string }>();
  const [report, setReport] = useState<Report>();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  function resetPreview() {
    setReviewed(undefined);
    setReport(undefined);
    setMessage('');
  }

  async function chooseCsv(file: File) {
    resetPreview();
    setCsv(undefined);
    setReading(true);
    try {
      const [header, ...records] = parseCsv(await file.text());
      if (!header || !records.length) throw new Error('Choose a CSV with a header and at least one result row.');
      const headers = header.cells.map((cell) => cell.trim());
      const mapping = columns.map((column) => {
        const matches = headers.flatMap((name, index) => name.toLowerCase() === column.toLowerCase() ? [index] : []);
        return matches.length === 1 ? String(matches[0]) : '';
      });
      setCsv({ headers, records, mapping });
    } catch (error) {
      if (fileInput.current) fileInput.current.value = '';
      setMessage(error instanceof Error ? error.message : 'Couldn’t read the CSV.');
    } finally {
      setReading(false);
    }
  }

  function csvRecords({ headers, records, mapping }: Csv) {
    if (!mapping[0] || !mapping[1]) throw new Error('Choose columns for bib and status.');
    const selected = mapping.filter(Boolean);
    if (new Set(selected).size !== selected.length) throw new Error('Use each CSV column for only one field.');
    return records.map(({ row, cells }) => {
      if (cells.length !== headers.length) throw new Error(`Row ${row}. Check the number of CSV fields.`);
      return { row, cells: mapping.map((index) => index === '' ? '' : cells[Number(index)]) };
    });
  }

  function preview(event: FormEvent) {
    event.preventDefault();
    if (reading || busy) return;
    setReport(undefined);
    try {
      const records = csv ? csvRecords(csv) : source.trimEnd().split(/\r?\n/)
        .map((line, index) => ({ row: index + 1, cells: line.split('\t') }))
        .filter(({ cells }) => cells.some((cell) => cell.trim()));
      const rows = parseRows(records);
      if (!rows.length) throw new Error('Enter at least one official row.');
      setReviewed((current) => current ?? { rows, loadId: crypto.randomUUID() });
      setMessage('');
    } catch (error) {
      setReviewed(undefined);
      setMessage(error instanceof Error ? error.message : 'Check the official rows.');
    }
  }

  async function load() {
    if (!reviewed || busy) return;
    setBusy(true);
    setMessage('');
    try {
      const { data } = (await browserSupabase()?.auth.getSession()) ?? {};
      if (!data?.session) {
        setMessage('Sign in to compare official results.');
        return;
      }
      const response = await fetch(`/api/waves/${raceId}/official-results`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${data.session.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ snapshotSeq, ...reviewed }),
      });
      const result = await response.json();
      if (result.status === 'compared') {
        setReport(result.report);
        setReviewed(undefined);
      } else {
        setMessage('Couldn’t compare these rows. Check the selected snapshot and the official results.');
      }
    } catch {
      setMessage('Couldn’t confirm the comparison. Retry with the same reviewed rows.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="official-comparison-heading">
      <h3 id="official-comparison-heading">Compare official results</h3>
      <form className={styles.placement} onSubmit={preview}>
        <label htmlFor="official-csv">Official results CSV</label>
        <input ref={fileInput} id="official-csv" type="file" accept=".csv,text/csv" disabled={busy || reading}
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void chooseCsv(file);
            else {
              setCsv(undefined);
              resetPreview();
            }
          }} />
        {reading && <p role="status">Reading CSV…</p>}
        {csv ? (
          <>
            <p>Match the CSV columns to results for snapshot {snapshotSeq}. Bib and status are required.</p>
            {columns.map((column, index) => (
              <div key={column} className={styles.placement}>
                <label htmlFor={`official-column-${index}`}>{column}</label>
                <select id={`official-column-${index}`} value={csv.mapping[index]} disabled={busy} onChange={(event) => {
                  const mapping = [...csv.mapping];
                  mapping[index] = event.target.value;
                  setCsv({ ...csv, mapping });
                  resetPreview();
                }}>
                  <option value="">{index < 2 ? 'Choose a column' : 'Skip this field'}</option>
                  {csv.headers.map((header, position) => (
                    <option key={position} value={position}>{header || 'No header'} (column {position + 1})</option>
                  ))}
                </select>
              </div>
            ))}
            <button disabled={busy} type="button" onClick={() => {
              if (fileInput.current) fileInput.current.value = '';
              setCsv(undefined);
              resetPreview();
              fileInput.current?.focus();
            }}>Remove CSV</button>
          </>
        ) : (
          <>
            <label htmlFor="official-rows">Official results for snapshot {snapshotSeq}</label>
            <p id="official-rows-format">Or paste one tab-separated row per rider, without a header. {columns.join(', ')}.</p>
            <textarea id="official-rows" aria-describedby="official-rows-format official-status-format" rows={5}
              value={source} disabled={busy || reading} onChange={(event) => {
                setSource(event.target.value);
                resetPreview();
              }} />
          </>
        )}
        <p id="official-status-format">Use OK, PULLED, OTL, DNF, DNS, or DQ for status. Leave unavailable fields blank.</p>
        <button disabled={busy || reading} type="submit">Preview official rows</button>
      </form>
      {reviewed && (
        <div className={styles.placement}>
          <ul aria-label="Official rows to compare">
            {reviewed.rows.map((row) => (
              <li key={row.bib}>
                Bib {row.bib} · {row.status}
                {row.place !== null && ` · Place ${row.place}`}
                {row.laps_down !== null && ` · Laps down ${row.laps_down}`}
                {row.elapsed_ms !== null && ` · Elapsed ${row.elapsed_ms} ms`}
                {row.finish && ` · ${row.finish === 'solo' ? 'Solo finish' : 'Bunch finish'}`}
                {row.group_elapsed_ms !== null && ` · Group elapsed ${row.group_elapsed_ms} ms`}
                {row.place_changed_after_protest && ' · Place corrected after protest'}
              </li>
            ))}
          </ul>
          <button disabled={busy} type="button" onClick={() => void load()}>
            {busy ? 'Comparing…' : 'Load and compare'}
          </button>
        </div>
      )}
      <p aria-live="polite">{message}</p>
      {report && (
        <div aria-live="polite">
          <h4>Verdict {report.verdict}</h4>
          {report.reason && <p>{reasons[report.reason] ?? report.reason}</p>}
          {report.counts && <p>{report.counts.capturedFinishers} of {report.counts.officialFinishers} official finishers captured</p>}
          {!!report.differences?.length && (
            <ul aria-label="Differences">
              {report.differences.map(({ bib, field, shadow, official }) => (
                <li key={`${bib}:${field}`}>Bib {bib} · {field} · Frozen {shadow ?? '–'} · Official {official ?? '–'}</li>
              ))}
            </ul>
          )}
          {!!report.explained?.length && (
            <ul aria-label="Explained differences">
              {report.explained.map(({ bib, field, reason }) => <li key={`${bib}:${field}`}>Bib {bib} · {explanations[reason] ?? reason}</li>)}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
