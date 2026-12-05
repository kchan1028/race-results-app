'use client';

import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { previewRegistrations, type ImportedEntry, type ImportProblem } from '../../../shared/import/registrations';

type Preview = { fileName: string; entries: ImportedEntry[]; problems: ImportProblem[] };

export function ImportPreview() {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Reads can finish out of order; only the latest selection may update the screen.
  const selection = useRef(0);
  // The chooser stays disabled until the page's script is running, so no early choice is lost.
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);

  async function onFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    // Clear the input so choosing the same file again (after fixing it) still triggers a read.
    event.currentTarget.value = '';
    const current = ++selection.current;
    setPreview(null);
    setError(null);
    if (!file) return;
    try {
      const text = await file.text();
      if (current !== selection.current) return;
      setPreview({ fileName: file.name, ...previewRegistrations(text) });
    } catch (problem) {
      if (current !== selection.current) return;
      // Malformed or ambiguous files: the message says which row or column to check.
      setError(problem instanceof Error ? problem.message : 'This file couldn’t be read as a CSV.');
    }
  }

  const problemRows = new Set(preview?.problems.map(({ row }) => row));

  return (
    <div className="stack wide">
      <label htmlFor="registrations">Registration CSV</label>
      <input id="registrations" type="file" accept=".csv,text/csv" disabled={!ready} onChange={(event) => void onFile(event)} />

      {error && <p className="error" role="alert"><strong>Error:</strong> {error}</p>}

      {preview && (
        <section className="stack wide" aria-labelledby="preview-heading">
          <h2 id="preview-heading">{preview.fileName}</h2>
          <p className="status" role="status">
            {preview.entries.length} {preview.entries.length === 1 ? 'rider' : 'riders'} ·{' '}
            {preview.problems.length === 0
              ? 'no problems found'
              : `${preview.problems.length} ${preview.problems.length === 1 ? 'problem' : 'problems'} to fix`}
          </p>

          {preview.problems.length > 0 && (
            <ul className="problems">
              {preview.problems.map((problem) => (
                <li key={`${problem.row}-${problem.kind}`}>{problem.message}</li>
              ))}
            </ul>
          )}

          <div className="table-scroll" tabIndex={0} role="region" aria-label="Start list preview (scrolls sideways on small screens)">
            <table>
              <caption className="hint">Rows match the spreadsheet; row 1 is the header.</caption>
              <thead>
                <tr>
                  <th scope="col">Row</th>
                  <th scope="col">Bib</th>
                  <th scope="col">Name</th>
                  <th scope="col">Team</th>
                  <th scope="col">Category</th>
                  <th scope="col">Licence</th>
                  <th scope="col">Birth year</th>
                  <th scope="col">Check</th>
                </tr>
              </thead>
              <tbody>
                {preview.entries.map((entry) => {
                  const flagged = problemRows.has(entry.row);
                  return (
                    <tr key={entry.row} className={flagged ? 'flagged' : undefined}>
                      <td className="numeric-cell">{entry.row}</td>
                      <td className="numeric-cell">{entry.bib ?? '—'}</td>
                      <td>{entry.name || '—'}</td>
                      <td>{entry.team ?? '—'}</td>
                      <td>{entry.category || '—'}</td>
                      <td>{entry.licence ?? '—'}</td>
                      <td className="numeric-cell">{entry.birthYear ?? '—'}</td>
                      <td>{flagged ? 'Fix' : 'OK'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
