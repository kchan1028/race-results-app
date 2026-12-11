'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { browserSupabase } from '../../client/supabase';
import { glossary } from '../../content/help';
import { HelpTerm } from '../help/help-term';
import { HelpFrame } from '../help/page-help';
import styles from './start.module.css';

type StarterWave = { race_id: string; event_name: string; event_date: string; wave_name: string; started: boolean };
type StarterContext = { waves: StarterWave[]; offsetMs: number };

export default function StartPage() {
  const client = browserSupabase();
  const [operator, setOperator] = useState<string | null>();

  useEffect(() => {
    const subscription = client?.auth.onAuthStateChange((_event, session) => {
      setOperator(session?.user.id ?? null);
    }).data.subscription;
    return () => subscription?.unsubscribe();
  }, [client]);

  return (
    <HelpFrame page="startWave">
      <main>
        <h1>Start a <HelpTerm entry={glossary.wave}>wave</HelpTerm></h1>
        {!client ? <p>Wave starts aren’t set up on this installation.</p>
          : operator === undefined ? <p role="status">Checking staff sign-in…</p>
          : operator === null ? <p><Link href="/sign-in">Sign in to start a wave</Link></p>
          : <StarterControls key={operator} client={client} />}
      </main>
    </HelpFrame>
  );
}

function StarterControls({ client }: { client: NonNullable<ReturnType<typeof browserSupabase>> }) {
  const [loaded, setLoaded] = useState<StarterContext | null>();
  const [reload, setReload] = useState(0);
  const [selected, setSelected] = useState('');
  const [capture, setCapture] = useState<{ raceId: string; gunTimeMs: number }>();
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState('');

  useEffect(() => {
    let active = true;
    const before = Date.now();
    void Promise.all([
      client.rpc('list_my_starter_waves'),
      client.rpc('timing_server_epoch_ms').then((reply) => ({ ...reply, receivedAt: Date.now() })),
    ]).then(([wave, clock]) => {
      if (!active) return;
      if (wave.error || clock.error || !Array.isArray(wave.data) || typeof clock.data !== 'number') {
        setLoaded(null);
      } else {
        const offsetMs = Math.round((before + clock.receivedAt) / 2 - clock.data);
        setLoaded({ waves: wave.data as StarterWave[], offsetMs });
      }
    }, () => { if (active) setLoaded(null); });
    return () => { active = false; };
  }, [client, reload]);

  const wave = loaded?.waves.find((item) => item.race_id === selected);

  async function save() {
    if (!loaded || !wave || wave.started || saving) return;

    const pending = capture ?? { raceId: wave.race_id, gunTimeMs: Date.now() - loaded.offsetMs };
    setCapture(pending);
    setSaving(true);
    setStatus('');

    try {
      const { error } = await client.rpc('record_race_start', {
        wave_id: pending.raceId, expected_version: 0, gun_time_ms: pending.gunTimeMs, start_source: 'starter_phone',
      });
      if (error && error.code !== 'P0012' && error.code !== '55000') throw error;
      setLoaded((current) => current && ({
        ...current,
        waves: current.waves.map((item) => item.race_id === pending.raceId ? { ...item, started: true } : item),
      }));
      setCapture(undefined);
      setStatus(error ? 'This wave already has a saved start.' : 'Gun time saved.');
    } catch {
      setStatus('Couldn’t confirm the save. Retry to send the same time, or report it by radio.');
    } finally {
      setSaving(false);
    }
  }

  if (loaded === undefined) return <p role="status">Loading your assigned waves…</p>;
  if (!loaded) return (
    <div className="stack">
      <p role="status">Couldn’t load your waves and check the phone clock. Check your connection.</p>
      <button type="button" onClick={() => { setLoaded(undefined); setReload((value) => value + 1); }}>Try again</button>
    </div>
  );
  if (loaded.waves.length === 0) return <p>No waves are assigned to you as starter.</p>;

  return (
    <div className={`stack ${styles.controls}`}>
      <label htmlFor="starter-wave">Wave</label>
      <select id="starter-wave" value={selected} disabled={!!capture} aria-describedby={wave ? 'selected-wave' : undefined}
        onChange={(event) => { setSelected(event.target.value); setStatus(''); }}
      >
        <option value="" disabled>Select a wave</option>
        {loaded.waves.map((item) => (
          <option key={item.race_id} value={item.race_id}>
            {item.event_name} · {item.wave_name} · {item.event_date}
          </option>
        ))}
      </select>
      {wave && <p id="selected-wave" className="hint">{wave.event_name} · {wave.wave_name} · {wave.event_date}</p>}
      <button type="button" disabled={saving || !wave || wave.started} onClick={() => void save()}>
        {saving ? 'Saving…' : capture ? 'Retry saving gun time' : 'Record gun time'}
      </button>
      <p role="status">{status || (wave?.started ? 'Gun time already saved.' : '')}</p>
    </div>
  );
}
