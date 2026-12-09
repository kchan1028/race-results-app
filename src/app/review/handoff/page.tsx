'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { isDeviceId } from '../../../client/phone-device';
import { browserSupabase } from '../../../client/supabase';
import styles from './handoff.module.css';

type OpenHandoff = {
  race_id: string;
  event_name: string;
  event_date: string;
  wave_name: string;
  device_id: string;
};

type PendingApproval = { raceId: string; expected: string; replacement: string };

const approvalRequestTimeoutMs = 8_000;

function approvalFailure(code: string | undefined): string {
  if (code === '42501') return 'You aren’t assigned to approve a phone for this wave.';
  if (code === '22023') return 'Enter the id from the replacement phone, not the phone that is timing now.';
  if (code === '23505') return 'That phone is already registered for this wave.';
  if (code === '55000') return 'This wave can’t switch phones. It may be frozen, or the current phone changed. The wave list is reloading.';
  if (code !== undefined) return 'The approval was refused. Check the wave and the phone id, then try again.';
  return 'Couldn’t confirm the approval. Retry to send the same phones.';
}

export default function HandoffPage() {
  const client = browserSupabase();
  const [operator, setOperator] = useState<string | null>();

  useEffect(() => {
    const subscription = client?.auth.onAuthStateChange((_event, session) => {
      setOperator(session?.user.id ?? null);
    }).data.subscription;
    return () => subscription?.unsubscribe();
  }, [client]);

  return (
    <main>
      <h1>Approve a replacement phone</h1>
      {!client ? <p>Phone approval isn’t set up on this installation.</p>
        : operator === undefined ? <p role="status">Checking staff sign-in…</p>
        : operator === null ? <p><Link href="/sign-in">Sign in to approve a replacement phone</Link></p>
        : <HandoffForm key={operator} client={client} />}
    </main>
  );
}

function HandoffForm({ client }: { client: NonNullable<ReturnType<typeof browserSupabase>> }) {
  const [waves, setWaves] = useState<OpenHandoff[] | null>();
  const [attempt, setAttempt] = useState(0);
  const [selected, setSelected] = useState('');
  const [replacementId, setReplacementId] = useState('');
  const [pending, setPending] = useState<PendingApproval>();
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState('');
  const [listNote, setListNote] = useState('');
  // After an approval the listed current phone is out of date until the list
  // reloads; approving again before then would name the wrong current phone.
  const [listCurrent, setListCurrent] = useState(false);

  useEffect(() => {
    let active = true;
    const list = new AbortController();
    const timeout = window.setTimeout(() => list.abort(), approvalRequestTimeoutMs);
    function keepCurrentList() {
      if (!active) return;
      setWaves((current) => current === undefined ? null : current);
      setListNote('Couldn’t refresh the wave list.');
    }
    void client.rpc('list_my_open_device_handoffs').abortSignal(list.signal).then(({ data, error }) => {
      if (!active) return;
      window.clearTimeout(timeout);
      if (!error && Array.isArray(data)) {
        const listed = data as OpenHandoff[];
        setWaves(listed);
        // A wave that froze or closed since the last list is no longer selectable.
        setSelected((current) => listed.some((item) => item.race_id === current) ? current : '');
        setListNote('');
        setListCurrent(true);
        return;
      }
      keepCurrentList();
    }, () => {
      window.clearTimeout(timeout);
      keepCurrentList();
    });
    return () => {
      active = false;
      window.clearTimeout(timeout);
      list.abort();
    };
  }, [attempt, client]);

  const wave = waves?.find((item) => item.race_id === selected);

  // An id typed for one wave and its active phone must never be approved against
  // another, so a change of either (the official picks another wave, or a refresh
  // finds another official already switched the phone) clears it.
  const activePhone = wave?.device_id;
  useEffect(() => { setReplacementId(''); }, [selected, activePhone]);

  async function approve() {
    if (!wave || saving) return;
    const replacement = replacementId.trim();
    if (!pending && !isDeviceId(replacement)) {
      setStatus('Enter the id shown on the replacement phone.');
      return;
    }
    const request = pending ?? { raceId: wave.race_id, expected: wave.device_id, replacement };
    setPending(request);
    setSaving(true);
    setStatus('');
    const approval = new AbortController();
    const timeout = window.setTimeout(() => approval.abort(), approvalRequestTimeoutMs);
    try {
      const { error, status: httpStatus } = await client.rpc('approve_timing_device_handoff', {
        wave_id: request.raceId,
        expected_device_id: request.expected,
        replacement_device_id: request.replacement,
      }).abortSignal(approval.signal);
      if (error) {
        // A 4xx is the server's definite answer, so the form unlocks. No answer (status 0)
        // or a 5xx leaves the outcome unknown: keep the same phones for Retry.
        if (httpStatus >= 400 && httpStatus < 500) {
          setPending(undefined);
          setStatus(approvalFailure(error.code ?? ''));
          // An earlier attempt with no answer may have gone through, or the phone may
          // have changed: reload the list before showing a current phone or approving again.
          setListCurrent(false);
          setAttempt((value) => value + 1);
          return;
        }
        throw error;
      }
      setPending(undefined);
      setReplacementId('');
      setStatus('Replacement phone approved. The timer can open Time a wave on that phone.');
      setListCurrent(false);
      setAttempt((value) => value + 1);
    } catch {
      setStatus(approvalFailure(undefined));
    } finally {
      window.clearTimeout(timeout);
      setSaving(false);
    }
  }

  if (waves === undefined) return <p role="status">Loading waves you can switch…</p>;
  if (waves === null) return (
    <div className="stack">
      {status && <p role="status">{status}</p>}
      <p role="status">Couldn’t load waves. Check your connection.</p>
      <button type="button" onClick={() => { setWaves(undefined); setAttempt((value) => value + 1); }}>Try again</button>
    </div>
  );
  if (waves.length === 0) return (
    <div className="stack">
      {status && <p role="status">{status}</p>}
      <p>No open waves need a replacement phone.</p>
    </div>
  );

  return (
    <div className={`stack ${styles.controls}`}>
      <label htmlFor="handoff-wave">Wave</label>
      <select id="handoff-wave" value={selected} disabled={!!pending}
        aria-describedby={wave && listCurrent && !pending ? 'current-phone' : undefined}
        onChange={(event) => { setSelected(event.target.value); setStatus(''); }}
      >
        <option value="" disabled>Select a wave</option>
        {waves.map((item) => (
          <option key={item.race_id} value={item.race_id}>
            {item.event_name} · {item.wave_name} · {item.event_date}
          </option>
        ))}
      </select>
      {/* After an approval, or while one has no answer, the listed phone may no longer be current. */}
      {wave && listCurrent && !pending && (
        <p id="current-phone" className="hint">
          Current phone {wave.device_id}. The old phone can still sync crossings it already queued.
        </p>
      )}
      <label htmlFor="replacement-phone">Replacement phone id</label>
      <input id="replacement-phone" value={pending?.replacement ?? replacementId} disabled={!!pending}
        autoComplete="off" spellCheck={false} inputMode="text"
        aria-describedby="replacement-hint"
        onChange={(event) => { setReplacementId(event.target.value); setStatus(''); }}
      />
      <p id="replacement-hint" className="hint">Paste the id from This phone on the replacement.</p>
      <button type="button" disabled={saving || !wave || (!pending && !listCurrent)} onClick={() => void approve()}>
        {saving ? 'Approving…' : pending ? 'Retry approval' : 'Approve replacement'}
      </button>
      {pending && !saving && (
        // A retry that keeps failing should not trap the official: reload the list to see
        // which phone is active now, then approve again from there.
        <button type="button" className="secondary" onClick={() => {
          setPending(undefined);
          setStatus('');
          setListCurrent(false);
          setAttempt((value) => value + 1);
        }}>Check the wave list</button>
      )}
      <p role="status">{[status, listNote].filter(Boolean).join(' ')}</p>
      {!listCurrent && listNote && (
        <button type="button" className="secondary" onClick={() => { setListNote(''); setAttempt((value) => value + 1); }}>Refresh waves</button>
      )}
    </div>
  );
}
