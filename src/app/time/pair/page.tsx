'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { claimPhoneDeviceId, isDeviceId, PhoneIdUnsupportedError, savedPhoneDeviceId } from '../../../client/phone-device';
import { browserSupabase } from '../../../client/supabase';
import styles from './pair.module.css';

type Session = { owner: string | null; generation: number };

export default function PairPage() {
  const client = browserSupabase();
  // Every change of signed-in account, sign-out included, starts a new generation.
  // Signing out and back in as the same account is a new generation too, so
  // nothing from the earlier session (a claim, an id, a copy message) carries over.
  const [session, setSession] = useState<Session>();
  const operator = session?.owner;
  const [claim, setClaim] = useState<{ generation: number; deviceId: string; status: string }>();
  const current = claim && claim.generation === session?.generation ? claim : undefined;
  const deviceId = current?.deviceId ?? '';
  const status = current?.status ?? '';

  // The claim in progress, so the auth callback can cancel it at once rather than
  // waiting for React to run the effect cleanup.
  const activeClaim = useRef<{ owner: string; abort: AbortController }>(undefined);

  useEffect(() => {
    const subscription = client?.auth.onAuthStateChange((_event, authSession) => {
      const next = authSession?.user.id ?? null;
      if (activeClaim.current && activeClaim.current.owner !== next) activeClaim.current.abort.abort();
      setSession((previous) => previous?.owner === next ? previous
        : { owner: next, generation: (previous?.generation ?? 0) + 1 });
    }).data.subscription;
    return () => subscription?.unsubscribe();
  }, [client]);

  const generation = session?.generation;
  useEffect(() => {
    if (!operator || generation === undefined) return;
    const owner = operator;
    // A sign-out or account switch cancels a claim still waiting for the lock,
    // so it cannot save an id for a session that has ended.
    const pending = new AbortController();
    activeClaim.current = { owner, abort: pending };
    let claimed = false;
    void claimPhoneDeviceId(pending.signal).then(() => {
      if (pending.signal.aborted) return;
      claimed = true;
      // Show what this browser actually stored, read back after the claim.
      setClaim({ generation, deviceId: savedPhoneDeviceId() ?? '', status: '' });
    }).catch((error: unknown) => {
      if (pending.signal.aborted) return;
      setClaim({
        generation,
        deviceId: '',
        status: error instanceof PhoneIdUnsupportedError
          ? 'This browser can’t keep a phone id. Update it, or use another phone.'
          : 'This browser couldn’t save a phone id. Allow site data and reload.',
      });
    });
    const onStorage = (event: StorageEvent) => {
      // The claim's own write publishes a storage event before the claim finishes.
      if (!claimed) return;
      if (event.key !== null && event.key !== 'race-results-device-id') return;
      const saved = savedPhoneDeviceId();
      // A different id makes any earlier copy message wrong: the clipboard holds the old one.
      setClaim((previous) => ({
        generation,
        deviceId: saved ?? '',
        status: saved && previous?.generation === generation && saved === previous.deviceId ? previous.status : '',
      }));
    };
    window.addEventListener('storage', onStorage);
    return () => {
      pending.abort();
      if (activeClaim.current?.abort === pending) activeClaim.current = undefined;
      window.removeEventListener('storage', onStorage);
    };
  }, [operator, generation]);

  async function copyId() {
    if (!operator || generation === undefined) return;
    const started = generation;
    // Same-tab removal does not emit a storage event, so the text on screen can
    // still show an id this browser no longer has.
    const saved = savedPhoneDeviceId();
    setClaim({ generation: started, deviceId: saved ?? '', status: '' });
    if (!saved) return;
    // The id or the session can change while the clipboard write is pending.
    // Its result only updates the message, and only for the same session and id.
    const report = (message: string) => {
      // Storage may have changed before its event arrived: confirm only the id still saved.
      const still = savedPhoneDeviceId();
      setClaim((previous) => {
        if (previous?.generation !== started || previous.deviceId !== saved) return previous;
        return still === saved ? { ...previous, status: message } : { ...previous, deviceId: still ?? '', status: '' };
      });
    };
    try {
      await navigator.clipboard.writeText(saved);
      report('Phone id copied. Give it to the official.');
    } catch {
      report('Select the phone id and copy it for the official.');
    }
  }

  return (
    <main>
      <h1>This phone</h1>
      {!client ? <p>Phone pairing isn’t set up on this installation.</p>
        : operator === undefined ? <p role="status">Checking staff sign-in…</p>
        : operator === null ? <p><Link href="/sign-in">Sign in to show this phone’s id</Link></p>
        : (
          <div className="stack">
            <p id="phone-id-label">Show this id to the official who approves the replacement phone.</p>
            <p id="phone-id" className={styles.deviceId} aria-labelledby="phone-id-label">{deviceId}</p>
            <div className={styles.actions}>
              <button type="button" disabled={!isDeviceId(deviceId)} onClick={() => void copyId()}>Copy phone id</button>
            </div>
            <p role="status">{status}</p>
            <p><Link href="/time">Time a wave</Link></p>
          </div>
        )}
    </main>
  );
}
