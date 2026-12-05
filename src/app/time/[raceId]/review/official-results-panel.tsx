'use client';

import { useState, type FormEvent } from 'react';
import { browserSupabase } from '../../../../client/supabase';
import styles from './wave-review.module.css';

const statuses = new Set(['OK', 'PULLED', 'OTL', 'DNF', 'DNS', 'DQ']);
const columns = 'Bib, status, place, laps down, elapsed ms, finish, group elapsed ms, protest correction';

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

function parseRows(source: string) {
  const bibs = new Set<number>();
  return source.trimEnd().split(/\r?\n/).filter((line) => line.trim()).map((line, index) => {
    const cells = line.split('\t').map((cell) => cell.trim());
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
      throw new Error(`Row ${index + 1}. ${error instanceof Error ? error.message : 'Check the fields.'}`);
    }
  });
}

export function OfficialResultsPanel({ raceId, snapshotSeq }: { raceId: string; snapshotSeq: number }) {
  const [source, setSource] = useState('');
  const [reviewed, setReviewed] = useState<{ rows: ReturnType<typeof parseRows>; loadId: string }>();
  const [report, setReport] = useState<Report>();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  function preview(event: FormEvent) {
    event.preventDefault();
    setReport(undefined);
    try {
      const rows = parseRows(source);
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
        <label htmlFor="official-rows">Official results for snapshot {snapshotSeq}</label>
        <p id="official-rows-format">Paste one tab-separated row per rider, without a header. {columns}.
          Use OK, PULLED, OTL, DNF, DNS, or DQ for status. Leave unavailable fields blank.</p>
        <textarea id="official-rows" aria-describedby="official-rows-format" rows={5}
          value={source} disabled={busy} onChange={(event) => {
            setSource(event.target.value);
            setReviewed(undefined);
            setReport(undefined);
          }} />
        <button disabled={busy} type="submit">Preview official rows</button>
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
