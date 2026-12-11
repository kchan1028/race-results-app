'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { openTimingOutbox } from '../../client/outbox';
import { startSignedInTimingSync, type SignedInSyncStatus } from '../../client/outbox/signed-in';
import { createSupabaseTimingSender } from '../../client/outbox/supabase';
import { savedPhoneDeviceId } from '../../client/phone-device';
import { browserSupabase } from '../../client/supabase';
import { CaptureForm } from './capture-form';
import { EndWaveControl } from './end-wave-control';
import { WaveClock } from './wave-clock';
import styles from './timing-console.module.css';
import { StatusIcon } from '../status-icon';
import { HelpFrame } from '../help/page-help';
import { clearTimingContext, primeTimingShell, readTimingContext, writeTimingContext } from './timing-offline';

type TimingAssignment = {
  race_id: string;
  device_id: string;
  event_name: string;
  wave_name: string;
  active_from_ms: number;
  gun_time_ms?: number | null;
  role?: string;
};

type TimingContext = { waves: TimingAssignment[]; offsetMs: number };

// The original phone records for a primary assignment. After an official approves
// a replacement, only the browser holding that replacement's phone id records.
// A saved assignment without a role (cached before roles existed) records nothing
// until a fresh list confirms which phone it belongs to. The phone id is the
// browser's own stored value: a guard against an accidental second phone, not
// proof of the physical phone (SECURITY.md, product.md OD-11).
function canRecordAssignment(role: string | undefined, deviceId: string, phoneId: string | null) {
  if (role === 'primary') return true;
  return role === 'replacement' && phoneId === deviceId;
}

const assignmentRefreshMs = 5_000;
const assignmentRequestTimeoutMs = 8_000;

export function TimingConsole({ raceId }: { raceId?: string }) {
  const [operatorId, setOperatorId] = useState<string | null>();
  const [loaded, setLoaded] = useState<{
    owner: string;
    timing: TimingContext | null;
  }>();
  const [unconfigured, setUnconfigured] = useState(false);
  const [syncStatus, setSyncStatus] = useState<SignedInSyncStatus>();
  const [queueRevision, setQueueRevision] = useState(0);
  const [waiting, setWaiting] = useState<number>();
  const [phoneId, setPhoneId] = useState<string | null>();
  const sync = useRef<ReturnType<typeof startSignedInTimingSync> | undefined>(undefined);
  const pinStatus = usePinnedStatusPadding();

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
    let pendingRequest: AbortController | undefined;
    let knownTiming: TimingContext | undefined;

    function retainTiming() {
      const cached = readTimingContext<TimingContext>(owner) ?? null;
      setLoaded((current) => current?.owner === owner && current.timing
        ? current
        : { owner, timing: cached });
    }

    async function load(recalibrate: boolean) {
      pendingRequest?.abort();
      if (!navigator.onLine) {
        pendingRequest = undefined;
        retainTiming();
        return;
      }
      const request = new AbortController();
      pendingRequest = request;
      const timeout = window.setTimeout(() => request.abort(), assignmentRequestTimeoutMs);
      const calibratedOffset = recalibrate ? undefined : knownTiming?.offsetMs;
      const before = Date.now();
      try {
        const [waveReply, clockReply] = await Promise.all([
          signedInClient.rpc('list_my_timing_assignments').abortSignal(request.signal),
          calibratedOffset === undefined
            ? signedInClient.rpc('timing_server_epoch_ms').abortSignal(request.signal)
              .then((reply) => ({ ...reply, receivedAt: Date.now() }))
            : undefined,
        ]);
        if (cancelled || request !== pendingRequest) return;
        let offsetMs = calibratedOffset;
        if (clockReply && !clockReply.error && typeof clockReply.data === 'number') {
          offsetMs = Math.round((before + clockReply.receivedAt) / 2 - clockReply.data);
        }
        if (waveReply.error || !Array.isArray(waveReply.data) || offsetMs === undefined) {
          retainTiming();
          return;
        }
        const waves = waveReply.data as TimingAssignment[];
        if (!clockReply && JSON.stringify(waves) === JSON.stringify(knownTiming?.waves)) return;
        knownTiming = { waves, offsetMs };
        writeTimingContext(owner, knownTiming);
        setLoaded({ owner, timing: knownTiming });
      } catch {
        if (!cancelled && request === pendingRequest) retainTiming();
      } finally {
        window.clearTimeout(timeout);
        if (pendingRequest === request) pendingRequest = undefined;
      }
    }

    const refresh = () => { void load(true); };
    const refreshOpenWave = () => {
      if (pendingRequest === undefined && navigator.onLine && !document.hidden) void load(false);
    };
    refresh();
    window.addEventListener('online', refresh);
    const interval = raceId ? window.setInterval(refreshOpenWave, assignmentRefreshMs) : undefined;
    if (raceId) document.addEventListener('visibilitychange', refreshOpenWave);
    return () => {
      cancelled = true;
      pendingRequest?.abort();
      window.removeEventListener('online', refresh);
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', refreshOpenWave);
    };
  }, [operatorId, raceId]);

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

  useEffect(() => {
    const readPhone = () => setPhoneId(savedPhoneDeviceId());
    readPhone();
    // Storage events arrive from other tabs (and this tab's own writes), including a full site-data clear.
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === 'race-results-device-id') readPhone();
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const timing = loaded?.owner === operatorId ? loaded?.timing : undefined;
  const assignment = timing?.waves.find((wave) => wave.race_id === raceId);
  // Read the saved id again at the moment of recording: it can change before the screen does.
  function phoneMayRecord(role: string | undefined, deviceId: string) {
    const saved = savedPhoneDeviceId();
    setPhoneId((current) => current === saved ? current : saved);
    return canRecordAssignment(role, deviceId, saved);
  }
  const phoneReady = phoneId !== undefined;
  const roleKnown = assignment?.role === 'primary' || assignment?.role === 'replacement';
  const replacementElsewhere = phoneReady && assignment?.role === 'replacement' && phoneId !== assignment.device_id;
  // Only the capture form reads the queue, so the waiting count shows only alongside it.
  const showCapture = phoneReady && roleKnown && !replacementElsewhere;

  useEffect(() => {
    if (assignment && navigator.onLine) void primeTimingShell().catch(() => {});
  }, [assignment]);

  // The spec flags a device clock more than 200 ms away from the server's.
  const offsetDrift = timing ? Math.abs(timing.offsetMs) > 200 : false;
  // The console view puts the title in its pinned status bar; every other view titles the page here.
  const consoleOpen = !unconfigured && Boolean(operatorId) && Boolean(timing) && Boolean(assignment);

  return (
    <HelpFrame page="timing" stack>
    <main className={consoleOpen ? styles.console : undefined}>
      {!consoleOpen && <h1>{assignment?.wave_name ?? 'Timing console'}</h1>}
      {unconfigured ? <p>Timing isn’t set up for this installation.</p>
        : operatorId === null ? <p><Link href="/sign-in">Sign in to time a wave</Link></p>
        : timing === null ? <p>Couldn’t load timing assignments. Reconnect and reload.</p>
        : !timing ? <p role="status">Loading timing assignments…</p>
        : assignment && operatorId ? (
          <>
            {/* The wave's status stays pinned to the top while the timer scrolls the crossing list. */}
            <header className={styles.status} ref={pinStatus}>
              <h1>{assignment.wave_name}</h1>
              <div className={styles.facts}>
                <p className={styles.event}>{assignment.event_name}</p>
                <WaveClock
                  key={`${assignment.race_id}:${assignment.gun_time_ms}`}
                  gunTimeMs={assignment.gun_time_ms}
                  offsetMs={timing.offsetMs}
                />
                {showCapture && <p>{waiting === undefined ? 'Opening timing queue…' : `${waiting} waiting to sync`}</p>}
                <p data-tone={offsetDrift ? 'attention' : undefined}>
                  {offsetDrift && <StatusIcon done={false} className={styles.icon} />}
                  Clock offset {timing.offsetMs} ms{offsetDrift ? '. Check the device clock.' : ''}
                </p>
              </div>
              {syncStatus?.status === 'offline' && (
                <p className={styles.alert} role="status"><StatusIcon done={false} className={styles.icon} />Offline. Captures stay on this device.</p>
              )}
              {(syncStatus?.status === 'blocked' || syncStatus?.status === 'failed') && (
                <p className={styles.alert}>
                  <StatusIcon done={false} className={styles.icon} />Timing sync paused.{' '}
                  <button type="button" onClick={() => void sync.current?.flush()}>Retry sync</button>
                </p>
              )}
            </header>
            {replacementElsewhere ? (
              <p>This replacement is approved for a different phone. Crossings already queued here can still sync.</p>
            ) : showCapture ? (
              <>
                {assignment.role === 'replacement' && <p>This phone is the approved timer for this wave.</p>}
                <CaptureForm
                  panelLabel={`${assignment.event_name} · ${assignment.wave_name}`}
                  key={`${operatorId}:${assignment.race_id}:${assignment.device_id}`}
                  queueRevision={queueRevision}
                  onRecorded={() => { void sync.current?.flush(); }}
                  onQueueCount={setWaiting}
                  allowRecord={() => phoneMayRecord(assignment.role, assignment.device_id)}
                  context={{
                    raceId: assignment.race_id,
                    deviceId: assignment.device_id,
                    operatorId,
                    activeFromMs: assignment.active_from_ms,
                    clockOffsetMs: timing.offsetMs,
                    gunTimeMs: assignment.gun_time_ms,
                  }}
                />
                <EndWaveControl
                  key={`end:${operatorId}:${assignment.race_id}:${assignment.device_id}`}
                  scope={{ raceId: assignment.race_id, deviceId: assignment.device_id, operatorId }}
                  queueRevision={queueRevision}
                  onQueued={() => { void sync.current?.flush(); }}
                  allowRecord={() => phoneMayRecord(assignment.role, assignment.device_id)}
                />
              </>
            ) : phoneReady ? (
              <p role="status">Reconnect to confirm which phone may record.</p>
            ) : null}
          </>
        ) : timing.waves.length === 0 ? (
          <>
            <p>You have no open timing assignments.</p>
            <p><Link href="/time/pair">Show this phone’s id</Link> so an official can approve it as a replacement.</p>
          </>
        )
        : (
          <ul className="link-rows" role="list">
            {timing.waves.map((wave) => (
              <li key={wave.race_id}>
                {/* A full navigation starts the page within the offline worker’s scope. */}
                <a href={`/time/${wave.race_id}`}>{wave.event_name} · {wave.wave_name}{wave.role === 'replacement' && phoneId === wave.device_id ? ' · This phone' : ''}</a>
              </li>
            ))}
          </ul>
        )}
    </main>
    </HelpFrame>
  );
}

/**
 * The pinned status covers the top of the page, so the page's scroll padding matches its height.
 * Browsers then keep a focused or scrolled-to control below it instead of hidden underneath.
 */
function usePinnedStatusPadding() {
  const [header, setHeader] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!header) return;
    const root = document.documentElement;
    // Only a pinned strip covers content; when it scrolls with the page there is nothing to clear.
    const apply = () => {
      root.style.scrollPaddingTop = getComputedStyle(header).position === 'sticky' ? `${header.offsetHeight}px` : '';
    };
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(header);
    window.addEventListener('resize', apply);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', apply);
      root.style.scrollPaddingTop = '';
    };
  }, [header]);
  return setHeader;
}
