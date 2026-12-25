import { useState, type FormEvent } from 'react';
import { browserSupabase } from '../../../../client/supabase';
import { signedOffCode, signedOffMessage } from '../../../../shared/results/signed-off';
import styles from './wave-review.module.css';

type MeasuredCrossing = { crossing_id: string; version: number; bib: number | null; crossed_at_ms: number | null };

export function BibCorrectionForm({ raceId, crossings, bibs, gunTimeMs, onChanged }: {
  raceId: string;
  crossings: MeasuredCrossing[];
  bibs: number[];
  gunTimeMs: number | null;
  onChanged: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState('');
  const [retry, setRetry] = useState<{ signature: string; id: string }>();

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const client = browserSupabase();
    if (!client || saving) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const crossing = crossings.find((row) => row.crossing_id === fields.get('crossing'));
    const bib = Number(fields.get('bib'));
    const evidence = fields.get('evidence');
    if (!crossing || !bibs.includes(bib) || crossing.bib === bib || (evidence !== 'video' && evidence !== 'judge')) {
      setStatus('Choose a measured crossing, a different bib entered in the wave, and an evidence source.');
      return;
    }
    const input = {
      wave_id: raceId, measured_crossing: crossing.crossing_id, expected_version: crossing.version,
      corrected_bib: bib, evidence,
    };
    const signature = JSON.stringify(input);
    const id = retry?.signature === signature ? retry.id : crypto.randomUUID();
    setRetry({ signature, id });
    setSaving(true);
    setStatus('');
    try {
      const { error } = await client.rpc('correct_measured_bib', { ...input, write_id: id });
      if (!error) {
        setStatus(`Measured crossing saved for bib ${bib}.`);
        setRetry(undefined);
        form.reset();
        onChanged();
      } else if (error.code === 'P0015') {
        setStatus('The crossing changed. Review the latest crossing list before trying again.');
        form.reset();
        onChanged();
      } else if (error.code === signedOffCode) {
        setStatus(signedOffMessage);
      } else if (error.code === '22023') {
        setStatus('Choose a manual crossing and a different bib entered in the wave.');
      } else {
        setStatus('Couldn’t confirm the correction. Retry with the same details.');
      }
    } catch {
      setStatus('Couldn’t confirm the correction. Retry with the same details.');
    } finally {
      setSaving(false);
    }
  }

  if (crossings.length === 0 || bibs.length === 0) return null;
  return (
    <details>
      <summary className={styles.reviewSummary}>Correct a measured bib</summary>
      <form className={styles.placement} onSubmit={save} aria-label="Correct a measured bib">
        <label htmlFor="correction-crossing">Measured crossing</label>
        <select id="correction-crossing" name="crossing" required defaultValue="" disabled={saving}>
          <option value="" disabled>Select a crossing</option>
          {crossings.map((row, index) => {
            const rider = row.bib === null ? 'Unknown rider' : `Bib ${row.bib}`;
            const elapsed = gunTimeMs === null || row.crossed_at_ms === null ? null : (row.crossed_at_ms - gunTimeMs) / 1000;
            return (
              <option key={row.crossing_id} value={row.crossing_id}>
                Crossing {index + 1} · {rider}{elapsed !== null && ` · ${elapsed.toFixed(3)} s`}
              </option>
            );
          })}
        </select>
        <label htmlFor="corrected-bib">Corrected bib</label>
        <input id="corrected-bib" name="bib" type="number" min="1" inputMode="numeric" required disabled={saving} />
        <label htmlFor="correction-evidence">Correction evidence</label>
        <select id="correction-evidence" name="evidence" required defaultValue="" disabled={saving}>
          <option value="" disabled>Select evidence</option>
          <option value="video">Video</option>
          <option value="judge">Judge’s ruling</option>
        </select>
        <button type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save corrected bib'}</button>
      </form>
      <p role="status">{status}</p>
    </details>
  );
}
