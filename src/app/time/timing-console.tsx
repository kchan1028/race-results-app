'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { openTimingOutbox } from '../../client/outbox';
import { startSignedInTimingSync, type SignedInSyncStatus } from '../../client/outbox/signed-in';
import { createSupabaseTimingSender } from '../../client/outbox/supabase';
import { browserSupabase } from '../../client/supabase';
import { CaptureForm } from './capture-form';
import { EndWaveControl } from './end-wave-control';
import { WaveClock } from './wave-clock';
import { clearTimingContext, primeTimingShell, readTimingContext, writeTimingContext } from './timing-offline';

type TimingAssignment = {
  race_id: string;
  device_id: string;
  event_name: string;
  wave_name: string;
  active_from_ms: number;
  gun_time_ms?: number | null;
};

type TimingContext = { waves: TimingAssignment[]; offsetMs: number };

export function TimingConsole({ raceId }: { raceId?: string }) {
  const [operatorId, setOperatorId] = useState<string | null>();
  const [loaded, setLoaded] = useState<{
    owner: string;
    timing: TimingContext | null;
  }>();
  const [unconfigured, setUnconfigured] = useState(false);
  const [syncStatus, setSyncStatus] = useState<SignedInSyncStatus>();
  const [queueRevision, setQueueRevision] = useState(0);
  const sync = useRef<ReturnType<typeof startSignedInTimingSync> | undefined>(undefined);

  useEffect(() => {
    const client = browserSupabase();
    if (!client) {
      setUnconfigured(true);
      return;
    }
    const { data: { subscription } } = client.auth.onAuthStateChange((event, session) => {
      setOperatorId(session?.user.id ?? null);
      if (!session) {
        setLoaded(undefined);
        if (event === 'SIGNED_OUT') clearTimingContext();
      }
    });
    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    const client = browserSupabase();
    if (!client || !operatorId) return;
    let cancelled = false;
    const owner = operatorId;
    const signedInClient = client;
    let latestRequest = 0;

    function retainTiming() {
      const cached = readTimingContext<TimingContext>(owner) ?? null;
      setLoaded((current) => current?.owner === owner && current.timing
        ? current
        : { owner, timing: cached });
    }

    async function load() {
      const request = ++latestRequest;
      if (!navigator.onLine) {
        retainTiming();
        return;
      }
      const before = Date.now();
      try {
        const [waveReply, clockReply] = await Promise.all([
          signedInClient.rpc('list_my_timing_assignments'),
          signedInClient.rpc('timing_server_epoch_ms').then((reply) => ({ ...reply, receivedAt: Date.now() })),
        ]);
        if (cancelled || request !== latestRequest) return;
        if (waveReply.error || clockReply.error || typeof clockReply.data !== 'number') {
          retainTiming();
          return;
        }
        const timing: TimingContext = {
          waves: waveReply.data as TimingAssignment[],
          offsetMs: Math.round((before + clockReply.receivedAt) / 2 - clockReply.data),
        };
        writeTimingContext(owner, timing);
        setLoaded({ owner, timing });
      } catch {
        if (!cancelled && request === latestRequest) retainTiming();
      }
    }

    const refresh = () => { void load(); };
    refresh();
    window.addEventListener('online', refresh);
    return () => {
      cancelled = true;
      window.removeEventListener('online', refresh);
    };
  }, [operatorId]);

  useEffect(() => {
    const client = browserSupabase();
    if (!client || !operatorId || !raceId) return;
    let cancelled = false;
    let close: (() => void) | undefined;
    const signedInClient = client;

    async function start() {
      try {
        const outbox = await openTimingOutbox();
        if (cancelled) {
          outbox.close();
          return;
        }
        close = () => outbox.close();
        const send = createSupabaseTimingSender(signedInClient);
        sync.current = startSignedInTimingSync({
          auth: signedInClient.auth,
          outbox,
          async send(write) {
            try {
              await send(write);
            } catch (error) {
              const code = (error as { code?: string } | null)?.code;
              const declined = (write.payload.unresolvedSprint === true && code === 'P0010')
                || (write.kind === 'crossing' && write.payload.deleted === true && code === 'P0011');
              if (!declined) throw error;
              await outbox.recordRefusedCorrection(write);
            }
          },
          onStatus(status) {
            setSyncStatus(status);
            setQueueRevision((current) => current + 1);
          },
        });
      } catch (error) {
        if (!cancelled) setSyncStatus({ status: 'failed', error });
      }
    }

    void start();
    return () => {
      cancelled = true;
      sync.current?.stop();
      sync.current = undefined;
      close?.();
    };
  }, [operatorId, raceId]);

  const timing = loaded?.owner === operatorId ? loaded?.timing : undefined;
  const assignment = timing?.waves.find((wave) => wave.race_id === raceId);

  useEffect(() => {
    if (assignment && navigator.onLine) void primeTimingShell().catch(() => {});
  }, [assignment]);

  return (
    <main>
      <h1>{assignment?.wave_name ?? 'Timing console'}</h1>
      {unconfigured ? <p>Timing isn’t set up for this installation.</p>
        : operatorId === null ? <p><Link href="/sign-in">Sign in to time a wave</Link></p>
        : timing === null ? <p>Couldn’t load timing assignments. Reconnect and reload.</p>
        : !timing ? <p role="status">Loading timing assignments…</p>
        : assignment && operatorId ? (
          <>
            <p>{assignment.event_name}</p>
            <WaveClock
              key={`${assignment.race_id}:${assignment.gun_time_ms}`}
              gunTimeMs={assignment.gun_time_ms}
              offsetMs={timing.offsetMs}
            />
            <p>Clock offset {timing.offsetMs} ms{Math.abs(timing.offsetMs) > 200 ? '. Check the device clock.' : ''}</p>
            {syncStatus?.status === 'offline' && <p role="status">Offline. Captures stay on this device.</p>}
            {(syncStatus?.status === 'blocked' || syncStatus?.status === 'failed') && (
              <p>Timing sync paused. <button type="button" onClick={() => void sync.current?.flush()}>Retry sync</button></p>
            )}
            <EndWaveControl
              key={`end:${operatorId}:${assignment.race_id}:${assignment.device_id}`}
              scope={{ raceId: assignment.race_id, deviceId: assignment.device_id, operatorId }}
              queueRevision={queueRevision}
              onQueued={() => { void sync.current?.flush(); }}
            />
            <CaptureForm
              key={`${operatorId}:${assignment.race_id}:${assignment.device_id}`}
              queueRevision={queueRevision}
              onRecorded={() => { void sync.current?.flush(); }}
              context={{
                raceId: assignment.race_id,
                deviceId: assignment.device_id,
                operatorId,
                activeFromMs: assignment.active_from_ms,
                clockOffsetMs: timing.offsetMs,
              }}
            />
          </>
        ) : timing.waves.length === 0 ? <p>You have no open timing assignments.</p>
        : (
          <ul>
            {timing.waves.map((wave) => (
              <li key={wave.race_id}>
                <Link href={`/time/${wave.race_id}`}>{wave.event_name} · {wave.wave_name}</Link>
              </li>
            ))}
          </ul>
        )}
    </main>
  );
}
