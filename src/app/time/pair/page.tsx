'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { claimPhoneDeviceId, isDeviceId, PhoneIdUnsupportedError, savedPhoneDeviceId } from '../../../client/phone-device';
import { browserSupabase } from '../../../client/supabase';
import styles from './pair.module.css';

export default function PairPage() {
  const client = browserSupabase();
  const [operator, setOperator] = useState<string | null>();
  const [deviceId, setDeviceId] = useState('');
  const [status, setStatus] = useState('');

  useEffect(() => {
    const subscription = client?.auth.onAuthStateChange((_event, session) => {
      setOperator(session?.user.id ?? null);
    }).data.subscription;
    return () => subscription?.unsubscribe();
  }, [client]);

  useEffect(() => {
    // A different account, or a sign-out, starts over: the screen never shows an
    // id from before this account's claim finished.
    setDeviceId('');
    setStatus('');
    if (!operator) return;
    let active = true;
    let claimed = false;
    void claimPhoneDeviceId().then(() => {
      if (!active) return;
      claimed = true;
      // Show what this browser actually stored, read back after the claim.
      setDeviceId(savedPhoneDeviceId() ?? '');
    }).catch((error: unknown) => {
      if (!active) return;
      setStatus(error instanceof PhoneIdUnsupportedError
        ? 'This browser can’t keep a phone id. Update it, or use another phone.'
        : 'This browser couldn’t save a phone id. Allow site data and reload.');
    });
    const onStorage = (event: StorageEvent) => {
      // The claim's own write publishes a storage event before the tabs agree.
      if (!claimed) return;
      if (event.key !== null && event.key !== 'race-results-device-id') return;
      const saved = savedPhoneDeviceId();
      setDeviceId(saved ?? '');
      if (!saved) setStatus('');
    };
    window.addEventListener('storage', onStorage);
    return () => {
      active = false;
      window.removeEventListener('storage', onStorage);
    };
  }, [operator]);

  async function copyId() {
    // Same-tab removal does not emit a storage event, so the text on screen can
    // still show an id this browser no longer has.
    const saved = savedPhoneDeviceId();
    if (saved !== deviceId) setDeviceId(saved ?? '');
    if (!saved) {
      setStatus('');
      return;
    }
    try {
      await navigator.clipboard.writeText(saved);
      setStatus('Phone id copied. Give it to the official.');
    } catch {
      setStatus('Select the phone id and copy it for the official.');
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
