import { useState, type FormEvent } from 'react';
import { browserSupabase } from '../../../../client/supabase';
import { signedOffCode, signedOffMessage } from '../../../../shared/results/signed-off';
import styles from './wave-review.module.css';

const sourceLabels = { starter_phone: 'Starter’s phone', radio: 'Radio' };

export type GunTimeContext = {
  version: number;
  source: keyof typeof sourceLabels | null;
  timezone: string;
  event_date: string;
  locked: boolean;
};

function localDateTime(formatter: Intl.DateTimeFormat, time: number) {
  const parts = Object.fromEntries(formatter.formatToParts(time).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}.${parts.fractionalSecond}`;
}

function possibleGunTimes(formatter: Intl.DateTimeFormat, input: string) {
  const wallTime = Date.parse(`${input}Z`);
  if (!/^\d{4}-/.test(input) || !Number.isFinite(wallTime)) return [];
  const desired = new Date(wallTime).toISOString().slice(0, -1);
  const day = 86_400_000;
  // Compare both sides of a possible offset change, then keep only exact local-time matches.
  const candidates = [wallTime - day, wallTime + day].map((sample) =>
    wallTime - (Date.parse(`${localDateTime(formatter, sample)}Z`) - sample));
  return [...new Set(candidates)]
    .filter((time) => Number.isFinite(time) && localDateTime(formatter, time) === desired)
    .sort((a, b) => a - b);
}

export function GunTimeControl({ raceId, gunTimeMs, context, frozen, onChanged }: {
  raceId: string;
  gunTimeMs: number | null;
  context: GunTimeContext;
  frozen: boolean;
  onChanged: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const [refreshingVersion, setRefreshingVersion] = useState<number>();
  const [status, setStatus] = useState('');
  const [draft, setDraft] = useState<{ version: number; input: string }>();
  const pending = saving || refreshingVersion === context.version;
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat('en', {
      timeZone: context.timezone, year: 'numeric', month: '2-digit', day: '2-digit',
      hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit', fractionalSecondDigits: 3,
    });
  } catch {
    return <p>Gun time is unavailable because the event time zone could not be read.</p>;
  }
  const savedTime = gunTimeMs === null || !Number.isFinite(new Date(gunTimeMs).getTime())
    ? null : localDateTime(formatter, gunTimeMs);
  const input = draft?.version === context.version ? draft.input : (savedTime ?? '');
  const candidates = possibleGunTimes(formatter, input);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const client = browserSupabase();
    if (pending || !client) return;
    const fields = new FormData(event.currentTarget);
    const source = fields.get('start-source');
    const selected = candidates.length === 1 ? candidates[0] : Number(fields.get('time-occurrence'));
    if (!candidates.includes(selected) || selected < 0 || (source !== 'starter_phone' && source !== 'radio')) {
      setStatus('Enter a valid local time and select its source.');
      return;
    }

    setSaving(true);
    setStatus('');
    try {
      const { error } = await client.rpc('record_race_start', {
        wave_id: raceId, expected_version: context.version, gun_time_ms: selected, start_source: source,
      });
      if (error?.code === 'P0012') {
        setStatus('Another official changed the gun time. Review the latest saved time before trying again.');
        setRefreshingVersion(context.version);
        onChanged();
      } else if (error?.code === '55000') {
        setStatus('The wave is frozen. Gun time is locked.');
        setRefreshingVersion(context.version);
        onChanged();
      } else if (error?.code === signedOffCode) {
        setStatus(signedOffMessage);
      } else if (error) {
        setStatus('Couldn’t confirm the save. Retry with the same time and source.');
      } else {
        setStatus('Gun time saved.');
        setRefreshingVersion(context.version);
        onChanged();
      }
    } catch {
      setStatus('Couldn’t confirm the save. Retry with the same time and source.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section aria-labelledby="gun-time-heading">
      <h2 id="gun-time-heading">Gun time</h2>
      {savedTime && (
        // The saved start sets every wave time on this page, so its time of day reads as a large figure.
        <p className={styles.gunSaved}>Saved <time className="numeric" dateTime={new Date(gunTimeMs!).toISOString()}>
          {savedTime.slice(0, 10)} <strong>{savedTime.slice(11)}</strong>
        </time>
          {context.source && ` · ${sourceLabels[context.source]}`}
        </p>
      )}
      {context.locked || frozen ? <p>Gun time is locked after freeze.</p> : (
        <form key={context.version} onSubmit={save} className={styles.placement}>
          <label htmlFor="reported-gun-time">Actual start</label>
          <input id="reported-gun-time" type="datetime-local" step="0.001" required disabled={pending}
            aria-describedby="gun-time-zone" value={input}
            onChange={(event) => setDraft({ version: context.version, input: event.target.value })}
          />
          <small id="gun-time-zone">{context.event_date} · {context.timezone}</small>
          {candidates.length > 1 && (
            <>
              <label htmlFor="gun-time-occurrence">Clock change</label>
              <select key={input} id="gun-time-occurrence" name="time-occurrence" required defaultValue="" disabled={pending}>
                <option value="" disabled>Select which time occurred</option>
                <option value={candidates[0]}>First occurrence</option>
                <option value={candidates[1]}>Second occurrence</option>
              </select>
            </>
          )}
          <label htmlFor="gun-time-source">Start source</label>
          <select id="gun-time-source" name="start-source" required defaultValue={context.source ?? ''} disabled={pending}>
            <option value="" disabled>Select the source</option>
            <option value="starter_phone">{sourceLabels.starter_phone}</option>
            <option value="radio">{sourceLabels.radio}</option>
          </select>
          <button type="submit" disabled={pending}>{pending ? 'Saving…' : 'Save gun time'}</button>
        </form>
      )}
      <p role="status">{status}</p>
    </section>
  );
}
