import { useState, type FormEvent } from 'react';
import { browserSupabase } from '../../../../client/supabase';
import type { EntryRuling } from './entry-rulings-panel';
import styles from './wave-review.module.css';

export function LapConfirmationForm({ raceId, entries, saving, onSaving, onReviewed }: {
  raceId: string;
  entries: EntryRuling[];
  saving: boolean;
  onSaving: (saving: boolean) => void;
  onReviewed: (message: string) => void;
}) {
  const [retry, setRetry] = useState<{ id: string; signature: string }>();
  const [status, setStatus] = useState('');
  const reviewed = Object.fromEntries(entries.filter((entry) => entry.version > 0)
    .map((entry) => [entry.entry_id, entry.version]));
  const exceptions = entries.filter((entry) =>
    entry.kind === 'laps_down' || entry.kind === 'pulled' || entry.kind === 'free_lap');

  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const client = browserSupabase();
    if (!client || saving) return;
    const observer = String(new FormData(event.currentTarget).get('observer') ?? '').trim();
    if (!observer) {
      setStatus('Enter the observer’s name.');
      return;
    }
    const signature = JSON.stringify([observer, reviewed]);
    const id = retry?.signature === signature ? retry.id : crypto.randomUUID();
    setRetry({ id, signature });
    onSaving(true);
    setStatus('');
    try {
      const { error } = await client.rpc('confirm_wave_lap_exceptions', {
        wave_id: raceId, write_id: id, observed_by: observer, reviewed_rulings: reviewed,
      });
      if (error?.code === 'P0014') {
        onReviewed('The rulings changed. Review the latest lap exceptions before confirming.');
      } else if (error) {
        setStatus('Couldn’t confirm the save. Retry with the same observer.');
      } else {
        onReviewed('Lap confirmation saved.');
      }
    } catch {
      setStatus('Couldn’t confirm the save. Retry with the same observer.');
    } finally {
      onSaving(false);
    }
  }

  return (
    <section aria-labelledby="confirm-laps-heading">
      <h3 id="confirm-laps-heading">Confirm lap exceptions</h3>
      {exceptions.length > 0 ? (
        <ul aria-label="Lap exceptions to confirm">
          {exceptions.map((entry) => (
            <li key={entry.entry_id}>
              Bib {entry.bib} · {entry.kind === 'laps_down' ? `${entry.laps_down} laps down`
                : entry.kind === 'pulled' ? `Pulled on lap ${entry.pull_lap} · order ${entry.pull_order}`
                : `Free lap · ${entry.free_lap_reason}`}
            </li>
          ))}
        </ul>
      ) : <p>No lap rulings entered.</p>}
      <form className={styles.placement} onSubmit={confirm}>
        <label htmlFor="lap-observer">Observer name</label>
        <input id="lap-observer" name="observer" required disabled={saving} />
        <button type="submit" disabled={saving}>Confirm lap exceptions</button>
      </form>
      <p role="status">{status}</p>
    </section>
  );
}
