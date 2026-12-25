'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { browserSupabase } from '../../../../client/supabase';
import { describeChange, type ResultChange } from '../../../../shared/results/change-text';
import { resultClock } from '../../../../shared/results/clock';
import { ConfirmAction } from '../../../confirm-action';
import styles from './sign-off.module.css';

type SignOffState = {
  eventName: string;
  waveName: string;
  timezone: string;
  released: number | null;
  official: number | null;
  /** Rises with every sign-off and reopening. Requests name the version on screen. */
  version: number;
  /** False when timing, rulings or the start list changed after the released snapshot. */
  current: boolean;
  categories: { name: string; bibs: number[] }[];
  changeCount: number;
  changes: ResultChange[];
};
type Result = { bib: number; place: number | null; status: string; elapsedMs: number | null; groupElapsedMs?: number | null };
type Loaded = { wave: SignOffState; results: Result[] | null } | 'denied' | 'failed';

const requestTimeoutMs = 30_000;

export function SignOff({ raceId }: { raceId: string }) {
  const client = browserSupabase();
  const [account, setAccount] = useState<string | null>();

  useEffect(() => {
    const subscription = client?.auth.onAuthStateChange((_event, session) => setAccount(session?.user.id ?? null)).data.subscription;
    return () => subscription?.unsubscribe();
  }, [client]);

  return (
    <main>
      <h1>Results sign-off</h1>
      {!client ? <p>Sign-off isn’t set up on this installation.</p>
        : account === undefined ? <p role="status">Checking staff sign-in…</p>
        : !account ? <p><Link href="/sign-in">Sign in to sign off results</Link></p>
        : <WaveSignOff key={account} client={client} raceId={raceId} />}
    </main>
  );
}

function WaveSignOff({ client, raceId }: { client: SupabaseClient; raceId: string }) {
  const [loaded, setLoaded] = useState<Loaded>();
  const [message, setMessage] = useState('');
  const [pending, setPending] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const latest = useRef(0);

  const load = useCallback(async () => {
    const request = ++latest.current;
    let next: Loaded;
    try {
      next = await read(client, raceId);
    } catch {
      next = 'failed';
    }
    // An older reply can't replace a newer one.
    if (request === latest.current) setLoaded(next);
  }, [client, raceId]);

  useEffect(() => {
    void load();
    return () => { latest.current += 1; };
  }, [load]);

  async function change(name: 'sign_off_wave' | 'reopen_wave', args: Record<string, unknown>, done: string) {
    if (pending) return;
    setPending(true);
    setMessage('');
    let outcome: string;
    try {
      const { error } = await client.rpc(name, { target_wave: raceId, ...args }).abortSignal(AbortSignal.timeout(requestTimeoutMs));
      outcome = !error ? done
        : error.code === 'P0015' ? 'The results or the sign-off changed. Check what is shown now, then try again.'
        : ['55000', '22023', '42501'].includes(error.code) ? error.message
        : 'Couldn’t confirm the change. Check below whether it was saved before trying again.';
    } catch {
      outcome = 'Couldn’t confirm the change. Check below whether it was saved before trying again.';
    }
    await load();
    setMessage(outcome);
    setPending(false);
  }

  function reopen(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const reason = String(new FormData(event.currentTarget).get('reason') ?? '').trim();
    if (!reason) return setMessage('Enter a reason for reopening the results.');
    if (typeof loaded !== 'object') return;
    void change('reopen_wave', { expected_version: loaded.wave.version, reopen_reason: reason }, 'Results reopened. They stay public as provisional.');
  }

  if (loaded === undefined) return <p role="status">Loading the results…</p>;
  if (loaded === 'denied') return <p>Only an official assigned to this event can sign off its results.</p>;
  if (loaded === 'failed') return (
    <div className="stack">
      <p role="alert">Couldn’t load the results. Check your connection.</p>
      <p role="status">{message}</p>
      <button type="button" className="secondary" onClick={() => { setLoaded(undefined); void load(); }}>Try again</button>
    </div>
  );

  const { wave, results } = loaded;
  const when = new Intl.DateTimeFormat('en-US', { timeZone: wave.timezone, dateStyle: 'medium', timeStyle: 'short' });
  const clock = new Intl.DateTimeFormat('en-US', { timeZone: wave.timezone, hour: 'numeric', minute: '2-digit', second: '2-digit', fractionalSecondDigits: 3 });
  const who = (item: ResultChange) => item.mine ? 'You' : item.byAccount ? 'Another staff member' : 'A system update';
  const signature = wave.changes.find(({ action }) => action === 'signed_off');
  const byBib = new Map(results?.map((row) => [row.bib, row]));

  return <>
    <p>{wave.waveName} · {wave.eventName}</p>
    <section aria-label="Sign-off status">
      {wave.official !== null ? <>
        <p><strong>Signed off and locked.</strong>{signature && ` ${who(signature)} signed snapshot ${wave.official} on ${when.format(signature.atMs)}.`}</p>
        {!wave.current && <p>New timing arrived after sign-off. It isn’t in these results. Reopen them if it should count.</p>}
      </> : wave.released === null ? <p>These results haven’t been released. An organizer releases them under Event visibility.</p>
        : !wave.current ? <p>The wave changed after these results were released. Approve the latest results in <Link href={`/time/${raceId}/review`}>Wave review</Link>, then have an organizer release them.</p>
        : results?.length === 0 ? <p>This wave has no riders, so there is nothing to sign off.</p>
        : <p>Check the results and settle any protests. Signing off locks these results until an official reopens them.</p>}
    </section>
    {wave.released !== null && (results ? wave.categories.map((category) => {
      const rows = category.bibs.flatMap((bib) => byBib.get(bib) ?? [])
        .sort((a, b) => (a.place ?? Infinity) - (b.place ?? Infinity) || a.bib - b.bib);
      const finishers = rows.filter(({ status }) => status === 'OK').length;
      const others = [...new Set(rows.map(({ status }) => status))].filter((status) => status !== 'OK').sort()
        .map((status) => `${rows.filter((row) => row.status === status).length} ${status}`);
      return (
        <section key={category.name}>
          <h2>{category.name}</h2>
          <p>{[`${finishers} ${finishers === 1 ? 'finisher' : 'finishers'}`, ...others].join(' · ')}</p>
          <ul className={`ruled-rows ${styles.rows}`} role="list" aria-label={`Results for ${category.name}`}>
            {rows.map((row) => (
              <li key={row.bib}>
                {row.place === null ? row.status : `Place ${row.place}`} · <span className="visually-hidden">Bib </span><span className="bib">{row.bib}</span>
                {row.status === 'OK' && ` · ${row.elapsedMs === null ? 'No measured time' : resultClock(row.groupElapsedMs ?? row.elapsedMs)}`}
              </li>
            ))}
          </ul>
        </section>
      );
    }) : <p role="alert">Couldn’t load the full result list, so sign-off isn’t available. Reload the page to try again.</p>)}
    {wave.official === null && wave.released !== null && wave.current && results !== null && results.length > 0 && (
      <p><button type="button" disabled={pending} onClick={() => setConfirming(true)}>{pending ? 'Signing off…' : 'Sign off results'}</button></p>
    )}
    {wave.official !== null && (
      <section>
        <h2>Reopen these results</h2>
        <form className="stack" onSubmit={reopen}>
          <label htmlFor="reopen-reason">Reason</label>
          <textarea id="reopen-reason" name="reason" required maxLength={500} rows={3} disabled={pending} aria-describedby="reopen-hint" />
          <p id="reopen-hint" className="hint">The reason is kept in the change log. The results stay public as provisional.</p>
          <button className="secondary" disabled={pending}>{pending ? 'Reopening…' : 'Reopen results'}</button>
        </form>
      </section>
    )}
    <p role="status">{message}</p>
    <section>
      <h2>Changes since release</h2>
      {wave.changes.length === 0 ? <p>No changes yet. The log starts when the results are first released.</p> : <>
        {wave.changeCount > wave.changes.length && <p>Showing the newest {wave.changes.length} of {wave.changeCount}.</p>}
        <ol className={`ruled-rows ${styles.rows}`} role="list" aria-label="Changes since release">
          {wave.changes.map((item) => (
            <li key={item.id}>
              {describeChange(item, (ms) => clock.format(ms))}
              {item.reason && <> · Reason: {item.reason}</>}
              <p className="hint">{who(item)} · {when.format(item.atMs)}</p>
            </li>
          ))}
        </ol>
      </>}
    </section>
    {confirming && (
      <ConfirmAction
        title="Sign off these results?"
        body="Check that no protest is open. Signing off locks the placings, rulings and start list. Changing them later means reopening the results with a reason."
        confirmLabel="Sign off results"
        onConfirm={() => { setConfirming(false); void change('sign_off_wave', { release_snapshot: wave.released, expected_version: wave.version }, 'Results signed off.'); }}
        onDismiss={() => setConfirming(false)}
      />
    )}
  </>;
}

/** The sign-off state, and the exact results it covers. */
async function read(client: SupabaseClient, raceId: string): Promise<Loaded> {
  const signal = AbortSignal.timeout(requestTimeoutMs);
  const { data, error } = await client.rpc('load_wave_sign_off', { target_wave: raceId }).abortSignal(signal);
  if (error) return error.code === '42501' || error.code === '22P02' ? 'denied' : 'failed';
  const wave = data as SignOffState;
  if (wave.released === null) return { wave, results: null };
  const { data: { session } } = await client.auth.getSession();
  const response = await fetch(`/api/waves/${raceId}/freeze?snapshot=${wave.released}`, {
    headers: { Authorization: `Bearer ${session?.access_token ?? ''}` }, signal,
  });
  const replay = response.ok ? await response.json() : null;
  const complete = replay?.status === 'replayed' && replay.snapshotSeq === wave.released
    && coversEveryRider(wave.categories.flatMap(({ bibs }) => bibs), replay.results);
  return { wave, results: complete ? replay.results : null };
}

/** An official signs only what they can see, so a list with a missing or unexpected rider doesn't count. */
function coversEveryRider(bibs: number[], results: Result[]) {
  const shown = new Set(results.map(({ bib }) => bib));
  return results.length === bibs.length && bibs.every((bib) => shown.has(bib));
}
