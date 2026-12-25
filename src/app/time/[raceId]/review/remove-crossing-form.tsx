'use client';

import { useRef, useState, type FormEvent } from 'react';
import { browserSupabase } from '../../../../client/supabase';
import { signedOffCode, signedOffMessage } from '../../../../shared/results/signed-off';
import styles from './wave-review.module.css';

type Crossing = { crossing_id: string; version: number; bib: number | null; crossed_at_ms: number | null };

export function RemoveCrossingForm({ raceId, crossings, gunTimeMs, onChanged }: {
  raceId: string;
  crossings: Crossing[];
  gunTimeMs: number | null;
  onChanged: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState('');
  const retry = useRef<{ signature: string; id: string }>(undefined);
  const writing = useRef(false);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const client = browserSupabase();
    if (!client || writing.current) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const crossing = crossings.find((row) => row.crossing_id === fields.get('crossing'));
    const reason = String(fields.get('reason') ?? '').trim();
    if (!crossing || !reason) {
      setStatus('Choose the crossing and enter a reason.');
      return;
    }
    const input = { wave_id: raceId, target_crossing: crossing.crossing_id, expected_version: crossing.version, reason };
    const signature = JSON.stringify(input);
    const id = retry.current?.signature === signature ? retry.current.id : crypto.randomUUID();
    retry.current = { signature, id };
    writing.current = true;
    setSaving(true);
    setStatus('');
    try {
      const { error } = await client.rpc('remove_official_crossing', { ...input, write_id: id })
        .abortSignal(AbortSignal.timeout(15_000));
      if (!error) {
        setStatus('Crossing removed from scoring. Its original capture remains in the history.');
        retry.current = undefined;
        form.reset();
        onChanged();
      } else if (error.code === 'P0015') {
        setStatus('The crossing changed. Review the refreshed list before trying again.');
        form.reset();
        onChanged();
      } else if (error.code === signedOffCode) {
        setStatus(signedOffMessage);
      } else if (error.code === '22023' || error.code === '42501') {
        setStatus(error.message);
      } else {
        setStatus('Couldn’t confirm removal. Retry with the same details.');
      }
    } catch {
      setStatus('Couldn’t confirm removal. Retry with the same details.');
    } finally {
      writing.current = false;
      setSaving(false);
    }
  }

  return (
    <details>
      <summary className={styles.reviewSummary}>Remove a crossing</summary>
      {crossings.length > 0 && <form className={styles.placement} onSubmit={save} aria-label="Remove a crossing">
        <label htmlFor="remove-crossing">Crossing to remove</label>
        <select id="remove-crossing" name="crossing" required defaultValue="" disabled={saving}>
          <option value="" disabled>Select a crossing</option>
          {crossings.map(({ crossing_id, bib, crossed_at_ms }, index) => (
            <option key={crossing_id} value={crossing_id}>
              Crossing {index + 1} · {bib === null ? 'Unknown rider' : `Bib ${bib}`}
              {crossed_at_ms === null ? ' · Unmeasured'
                : gunTimeMs === null ? '' : ` · ${((crossed_at_ms - gunTimeMs) / 1000).toFixed(3)} s`}
            </option>
          ))}
        </select>
        <label htmlFor="removal-reason">Reason for removal</label>
        <input id="removal-reason" name="reason" required maxLength={240} disabled={saving} />
        <button type="submit" disabled={saving}>{saving ? 'Removing…' : 'Remove from scoring'}</button>
      </form>}
      <p role="status">{status}</p>
    </details>
  );
}
