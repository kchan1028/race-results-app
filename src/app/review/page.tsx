'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { browserSupabase } from '../../client/supabase';
import styles from './review-waves.module.css';

type ReviewWave = { race_id: string; event_name: string; event_date: string; wave_name: string };

export default function ReviewIndex() {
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
      <h1>Review a wave</h1>
      {!client ? <p>Wave review isn’t set up on this installation.</p>
        : operator === undefined ? <p role="status">Checking staff sign-in…</p>
        : operator === null ? <p><Link href="/sign-in">Sign in to review a wave</Link></p>
        : (
          <>
            <p><Link href="/review/handoff">Approve a replacement phone</Link></p>
            <ReviewWaveList key={operator} client={client} />
          </>
        )}
    </main>
  );
}

function ReviewWaveList({ client }: { client: NonNullable<ReturnType<typeof browserSupabase>> }) {
  const [waves, setWaves] = useState<ReviewWave[] | null>();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    void client.rpc('list_my_review_waves').then(({ data, error }) => {
      if (active) setWaves(!error && Array.isArray(data) ? data as ReviewWave[] : null);
    }, () => { if (active) setWaves(null); });
    return () => { active = false; };
  }, [attempt, client]);

  if (waves === undefined) return <p role="status">Loading your assigned waves…</p>;
  if (waves === null) return (
    <p>Couldn’t load your review waves. <button type="button" onClick={() => {
      setWaves(undefined);
      setAttempt((value) => value + 1);
    }}>Try again</button></p>
  );
  if (waves.length === 0) return <p>No waves are assigned to you as an official.</p>;

  return (
    <ul aria-label="Waves to review" className={styles.waves}>
      {waves.map((wave) => (
        <li key={wave.race_id}>
          <Link href={`/time/${wave.race_id}/review`}>
            <strong>{wave.wave_name}</strong>
            <span>{wave.event_name} · {wave.event_date}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
