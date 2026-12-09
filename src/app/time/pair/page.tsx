'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { claimPhoneDeviceId, isDeviceId, PhoneIdUnsupportedError, savedPhoneDeviceId } from '../../../client/phone-device';
import { browserSupabase } from '../../../client/supabase';
import styles from './pair.module.css';

export default function PairPage() {
  const client = browserSupabase();
  const [operator, setOperator] = useState<string | null>();
  // The id and message belong to the account whose claim produced them, so a
  // switch to another account never shows (or copies) the previous one's id.
  const [claim, setClaim] = useState<{ owner: string; deviceId: string; status: string }>();
  const deviceId = claim && claim.owner === operator ? claim.deviceId : '';
  const status = claim && claim.owner === operator ? claim.status : '';

  // The claim in progress, so the auth callback can cancel it at once rather than
  // waiting for React to run the effect cleanup.
  const activeClaim = useRef<{ owner: string; abort: AbortController }>(undefined);

  useEffect(() => {
    const subscription = client?.auth.onAuthStateChange((_event, session) => {
      const next = session?.user.id ?? null;
      if (activeClaim.current && activeClaim.current.owner !== next) activeClaim.current.abort.abort();
      setOperator(next);
    }).data.subscription;
    return () => subscription?.unsubscribe();
  }, [client]);

  useEffect(() => {
    if (!operator) return;
    const owner = operator;
    // A sign-out or account switch cancels a claim still waiting for the lock,
    // so it cannot save an id for an account that is no longer here.
    const pending = new AbortController();
    activeClaim.current = { owner, abort: pending };
    let claimed = false;
    void claimPhoneDeviceId(pending.signal).then(() => {
      if (pending.signal.aborted) return;
      claimed = true;
      // Show what this browser actually stored, read back after the claim.
      setClaim({ owner, deviceId: savedPhoneDeviceId() ?? '', status: '' });
    }).catch((error: unknown) => {
      if (pending.signal.aborted) return;
      setClaim({
        owner,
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
      setClaim((current) => ({ owner, deviceId: saved ?? '', status: saved && saved === current?.deviceId ? current.status : '' }));
    };
    window.addEventListener('storage', onStorage);
    return () => {
      pending.abort();
      if (activeClaim.current?.abort === pending) activeClaim.current = undefined;
      window.removeEventListener('storage', onStorage);
      // Sign-out or an account switch: the next claim starts from nothing, even for the same account.
      setClaim(undefined);
    };
  }, [operator]);

  async function copyId() {
    // Same-tab removal does not emit a storage event, so the text on screen can
    // still show an id this browser no longer has.
    if (!operator) return;
    const owner = operator;
    const saved = savedPhoneDeviceId();
    if (!saved) {
      setClaim({ owner, deviceId: '', status: '' });
      return;
    }
    setClaim({ owner, deviceId: saved, status: '' });
    // The id or the session can change while the clipboard write is pending.
    // Its result only updates the message, and only for the same account and id.
    const report = (status: string) => setClaim((current) => (
      current?.owner === owner && current.deviceId === saved ? { ...current, status } : current));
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
