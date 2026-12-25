import { useEffect, useState, type FormEvent } from 'react';
import { browserSupabase } from '../../../../client/supabase';
import { signedOffCode, signedOffMessage } from '../../../../shared/results/signed-off';
import styles from './wave-review.module.css';

const rulingLabels = {
  laps_down: 'Laps down', pulled: 'Pulled', dns: 'Did not start', dnf: 'Did not finish',
  dq: 'Disqualified', otl: 'Outside time limit', free_lap: 'Free lap', clear: 'Clear ruling',
};
const sourceLabels = { timer: 'Timer', video: 'Video', judge: 'Judge' };
type Kind = keyof typeof rulingLabels;
type EntryRuling = {
  entry_id: string;
  bib: number;
  version: number;
  kind: Kind | null;
  source: keyof typeof sourceLabels | null;
  laps_down: number | null;
  pull_lap: number | null;
  pull_order: number | null;
  free_lap_reason: string | null;
};

// reviewVersion changes whenever the review reloads, so an open editor never keeps an old ruling version.
export function EntryRulingsPanel({ raceId, criterium, reviewVersion, onChanged }: {
  raceId: string;
  criterium: boolean;
  reviewVersion: number;
  onChanged: () => void;
}) {
  const [opened, setOpened] = useState(false);
  return (
    <details onToggle={(event) => { if (event.currentTarget.open) setOpened(true); }}>
      <summary className={styles.reviewSummary}>Rider rulings</summary>
      {opened && <EntryRulings raceId={raceId} criterium={criterium} reviewVersion={reviewVersion} onChanged={onChanged} />}
    </details>
  );
}

function EntryRulings({ raceId, criterium, reviewVersion, onChanged }: {
  raceId: string;
  criterium: boolean;
  reviewVersion: number;
  onChanged: () => void;
}) {
  const [entries, setEntries] = useState<EntryRuling[] | null>();
  const [refresh, setRefresh] = useState(0);
  const [entryId, setEntryId] = useState('');
  const [status, setStatus] = useState('');
  const [saving, setSaving] = useState(false);
  const entry = entries?.find((item) => item.entry_id === entryId);

  useEffect(() => {
    let active = true;
    const client = browserSupabase();
    void client?.rpc('list_wave_entry_rulings', { wave_id: raceId }).then(({ data, error }) => {
      if (active) setEntries(error || !Array.isArray(data) ? null : data as EntryRuling[]);
    }, () => { if (active) setEntries(null); });
    return () => { active = false; };
  }, [raceId, refresh, reviewVersion]);

  function reload() {
    setEntries(undefined);
    setRefresh((value) => value + 1);
  }

  return (
    <>
      {entries === undefined ? <p role="status">Loading wave entries…</p>
        : entries === null ? <p>Couldn’t load rulings. <button type="button" onClick={reload}>Try again</button></p>
        : entries.length === 0 ? <p>No riders are entered in this wave.</p>
        : (
          <>
            <div className={styles.placement}>
              <label htmlFor="ruling-rider">Rider bib for ruling</label>
              <select id="ruling-rider" value={entryId} disabled={saving} onChange={(event) => {
                setEntryId(event.target.value);
                setStatus('');
              }}>
                <option value="" disabled>Select a bib</option>
                {entries.map((item) => (
                  <option key={item.entry_id} value={item.entry_id}>
                    {item.bib}{item.kind && item.kind !== 'clear' ? ` · ${rulingLabels[item.kind]}` : ''}
                  </option>
                ))}
              </select>
            </div>
            {entry && <RulingForm key={`${entry.entry_id}:${entry.version}`} raceId={raceId}
              entry={entry} criterium={criterium} saving={saving} onSaving={setSaving}
              onResult={(message, reloadEntries, changed) => {
                setStatus(message);
                if (reloadEntries) reload();
                if (changed) onChanged();
              }}
            />}
          </>
        )}
      <p role="status">{status}</p>
    </>
  );
}

function RulingForm({ raceId, entry, criterium, saving, onSaving, onResult }: {
  raceId: string;
  entry: EntryRuling;
  criterium: boolean;
  saving: boolean;
  onSaving: (saving: boolean) => void;
  onResult: (message: string, reload: boolean, changed: boolean) => void;
}) {
  const [kind, setKind] = useState<Kind | ''>(entry.kind === 'clear' ? '' : (entry.kind ?? ''));
  const [retry, setRetry] = useState<{ signature: string; id: string }>();
  const kinds = (Object.keys(rulingLabels) as Kind[]).filter((option) =>
    (criterium || (option !== 'laps_down' && option !== 'free_lap')) &&
    (option !== 'clear' || (entry.version > 0 && entry.kind !== 'clear')));

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const client = browserSupabase();
    if (!client || saving || !kind) return;
    const fields = new FormData(event.currentTarget);
    const input = {
      wave_id: raceId, target_entry_id: entry.entry_id, expected_version: entry.version,
      ruling_kind: kind, ruling_source: fields.get('source'),
      laps_down_count: kind === 'laps_down' ? Number(fields.get('laps')) : null,
      pulled_on_lap: kind === 'pulled' ? Number(fields.get('pull-lap')) : null,
      pulled_in_order: kind === 'pulled' ? Number(fields.get('pull-order')) : null,
      free_lap_note: kind === 'free_lap' ? String(fields.get('reason')).trim() : null,
    };
    if (kind === 'free_lap' && !input.free_lap_note) {
      onResult('Enter the reason for the free lap.', false, false);
      return;
    }
    const signature = JSON.stringify(input);
    const id = retry?.signature === signature ? retry.id : crypto.randomUUID();
    setRetry({ signature, id });
    onSaving(true);
    onResult('', false, false);
    try {
      const { error } = await client.rpc('record_entry_ruling', { ...input, write_id: id });
      if (!error) onResult(`Ruling saved for bib ${entry.bib}.`, true, true);
      else if (error.code === 'P0013') onResult('The ruling changed. Review the latest ruling and try again.', true, true);
      else if (error.code === signedOffCode) onResult(signedOffMessage, false, false);
      else if (error.code === '22023' || error.code === '23514') onResult('Check that the ruling and lap values fit this wave.', false, false);
      else onResult('Couldn’t confirm the save. Try again with the same details.', false, false);
    } catch {
      onResult('Couldn’t confirm the save. Try again with the same details.', false, false);
    } finally {
      onSaving(false);
    }
  }

  return (
    <form className={styles.placement} onSubmit={save} aria-label={`Ruling for bib ${entry.bib}`}>
      <label htmlFor="ruling-kind">Ruling</label>
      <select id="ruling-kind" value={kind} onChange={(event) => setKind(event.target.value as Kind)} required disabled={saving}>
        <option value="" disabled>Select a ruling</option>
        {kinds.map((option) => <option key={option} value={option}>{rulingLabels[option]}</option>)}
      </select>
      {kind === 'laps_down' && (
        <>
          <label htmlFor="ruling-laps">Laps down</label>
          <input id="ruling-laps" name="laps" type="number" min="1" required disabled={saving} defaultValue={entry.laps_down ?? ''} />
        </>
      )}
      {kind === 'pulled' && (
        <>
          <label htmlFor="ruling-pull-lap">Pull lap</label>
          <input id="ruling-pull-lap" name="pull-lap" type="number" min="0" required disabled={saving} defaultValue={entry.pull_lap ?? ''} />
          <label htmlFor="ruling-pull-order">Pull order</label>
          <input id="ruling-pull-order" name="pull-order" type="number" min="1" required disabled={saving} defaultValue={entry.pull_order ?? ''} />
        </>
      )}
      {kind === 'free_lap' && (
        <>
          <label htmlFor="ruling-reason">Free lap reason</label>
          <textarea id="ruling-reason" name="reason" required disabled={saving} defaultValue={entry.free_lap_reason ?? ''} />
        </>
      )}
      <label htmlFor="ruling-source">Ruling source</label>
      <select id="ruling-source" name="source" defaultValue={entry.source ?? ''} required disabled={saving}>
        <option value="" disabled>Select the source</option>
        {Object.entries(sourceLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
      <button type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save ruling'}</button>
    </form>
  );
}
