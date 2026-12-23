'use client';

import { useEffect, useRef, useState } from 'react';
import { aborted } from '../../client/aborted';
import { openTimingOutbox } from '../../client/outbox';
import { browserSupabase } from '../../client/supabase';
import styles from './end-wave-control.module.css';

type Scope = { raceId: string; deviceId: string; operatorId: string };
type Finish = Awaited<ReturnType<Awaited<ReturnType<typeof openTimingOutbox>>['deviceFinish']>>;

const reasonText: Record<string, string> = {
  gun_time: 'no gun time is recorded',
  crossings: 'some crossings need fixing',
  device_reports: 'a phone’s end report is missing or doesn’t match its crossings',
  invalid_results: 'the crossings, gun time or rider rulings can’t be scored as recorded',
};

// Asks the server to approve the wave now that this phone's end report has synced. A clean wave is
// approved automatically; otherwise the reply says what an official needs to check on Wave review.
// done: the wave is approved or is an official's to approve, so there is nothing to check again.
// The server remembers a wave that needed an official, so no phone can approve it later.
async function finalizeWave(
  raceId: string,
  signal: AbortSignal,
  stillEnded: () => Promise<boolean>,
): Promise<{ text: string; done: boolean }> {
  try {
    const { data } = (await Promise.race([browserSupabase()?.auth.getSession(), aborted(signal)])) ?? {};
    if (!data?.session) return { text: '', done: false };
    if (!(await Promise.race([stillEnded(), aborted(signal)]))) return { text: '', done: true };
    const response = await fetch(`/api/waves/${raceId}/finalize`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${data.session.access_token}` },
      signal,
    });
    const result = await response.json();
    if (result.status === 'approved') return { text: 'Results approved automatically.', done: true };
    if (result.status === 'already-approved') return { text: 'This wave is already approved. If you changed anything since, an official needs to approve it again.', done: true };
    if (result.status === 'forbidden') return { text: '', done: true };
    // A wave this server can't score on its own (for example a criterium with no lap count).
    if (result.status === 'unsupported') return { text: 'An official needs to approve this wave on Wave review.', done: true };
    if (result.status === 'waiting-for-reports') {
      return { text: 'Waiting for the other phones to end this wave and sync.', done: false };
    }
    if (result.status === 'needs-attention' && Array.isArray(result.reasons)) {
      const reasons = result.reasons.map((reason: string) => reasonText[reason] ?? reason).join('; ');
      return { text: `An official needs to approve this wave on Wave review${reasons && `: ${reasons}`}.`, done: true };
    }
  } catch {
    // Fall through and check again later: an official can still approve the wave meanwhile.
  }
  return { text: 'Couldn’t check the results yet. Trying again; an official can also approve them on Wave review.', done: false };
}

// This phone's saved end report, if the wave is still ended, and whether it is waiting to sync.
// A report the caller already knows is returned at once: it has synced, so nothing else is read.
async function readFinish(raceId: string, deviceId: string, syncedId?: string) {
  const outbox = await openTimingOutbox();
  try {
    const finish = await outbox.deviceFinish(raceId, deviceId);
    if (!finish || finish.clientId === syncedId) return { finish, pending: false };
    const pending = (await outbox.pending()).some(({ clientId }) => clientId === finish.clientId);
    return { finish, pending };
  } finally {
    outbox.close();
  }
}

const recheckMs = 15_000;

export function EndWaveControl({ scope, queueRevision, onQueued, allowRecord }: {
  scope: Scope;
  queueRevision: number;
  onQueued: () => void;
  /** Checked when the timer ends or reopens the wave: false refuses the report. */
  allowRecord?: () => boolean;
}) {
  const { raceId, deviceId, operatorId } = scope;
  const [finish, setFinish] = useState<Finish>();
  const [reportPending, setReportPending] = useState(false);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [holding, setHolding] = useState(false);
  const [error, setError] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const writing = useRef(false);
  // The last answer, shown only while the end report it was about is still the current one.
  const [approval, setApproval] = useState<{ reportId: string; text: string }>();

  // Once this phone's end report has synced, ask the server to approve the wave. While another phone
  // still has to report, or after a failed request, check again every 15 s and when the
  // phone reconnects or comes back into focus.
  const finishId = finish?.clientId;
  useEffect(() => {
    // Reopening the wave stops the check at once, before the reopen is saved.
    if (!finishId || reportPending || busy) return;
    let stopped = false;
    let done = false;
    let running = false;
    let next: ReturnType<typeof setTimeout> | undefined;
    let request: AbortController | undefined;
    // Another tab on this phone may have reopened the wave, even while offline. This is the last read
    // before the request. A reopen after it is the same as reopening an approved wave: timing goes on,
    // the approval keeps the results it was made with, and an official approves again.
    const stillEnded = async () => {
      const saved = await readFinish(raceId, deviceId, finishId);
      if (saved.finish?.clientId === finishId) return true;
      if (!stopped) {
        setFinish(saved.finish);
        setReportPending(saved.pending);
      }
      return false;
    };
    const check = async () => {
      if (stopped || done || running) return;
      running = true;
      clearTimeout(next);
      const current = new AbortController();
      request = current;
      // A stalled session check or request must not stop the later checks.
      const timeout = setTimeout(() => current.abort(), 10_000);
      const outcome = await finalizeWave(raceId, current.signal, stillEnded);
      clearTimeout(timeout);
      running = false;
      if (stopped) return;
      done = outcome.done;
      setApproval({ reportId: finishId, text: outcome.text });
      if (!done) next = setTimeout(() => void check(), recheckMs);
    };
    const again = () => void check();
    void check();
    window.addEventListener('online', again);
    window.addEventListener('focus', again);
    return () => {
      stopped = true;
      request?.abort();
      clearTimeout(next);
      window.removeEventListener('online', again);
      window.removeEventListener('focus', again);
    };
  }, [finishId, reportPending, busy, raceId, deviceId]);

  useEffect(() => {
    let cancelled = false;
    async function refresh() {
      try {
        const saved = await readFinish(raceId, deviceId);
        if (!cancelled && !writing.current) {
          setFinish(saved.finish);
          setReportPending(saved.pending);
          setReady(true);
        }
      } catch {
        if (!cancelled) setError('Couldn’t read the device finish. Reload to try again.');
      }
    }

    void refresh();
    const onFocus = () => { void refresh(); };
    window.addEventListener('focus', onFocus);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', onFocus);
    };
  }, [deviceId, queueRevision, raceId]);

  useEffect(() => () => clearTimeout(timer.current), []);

  async function record(kind: 'end' | 'resume') {
    // The saved phone id can disappear in this tab before the screen updates.
    if (writing.current || !ready || (allowRecord && !allowRecord())) return;
    writing.current = true;
    setBusy(true);
    setError('');
    const report = {
      clientId: crypto.randomUUID(), raceId, deviceId,
      capturedAtMs: Date.now(), enteredBy: operatorId,
    };
    try {
      const outbox = await openTimingOutbox();
      try {
        if (kind === 'end') await outbox.appendDeviceFinishReport(report);
        else await outbox.appendDeviceResume(report);
        setFinish(await outbox.deviceFinish(raceId, deviceId));
        setReportPending(kind === 'end');
      } finally {
        outbox.close();
      }
      onQueued();
    } catch {
      setError('Couldn’t confirm the device report. Check the queue before trying again.');
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  function beginHold() {
    if (timer.current !== undefined || writing.current) return;
    setHolding(true);
    timer.current = setTimeout(() => {
      timer.current = undefined;
      setHolding(false);
      void record('end');
    }, 1_000);
  }

  function cancelHold() {
    clearTimeout(timer.current);
    timer.current = undefined;
    setHolding(false);
  }

  return (
    <div className={styles.controls}>
      {finish ? (
        <>
          <p role="status">
            Wave ended. Recorded {finish.crossingCount} {finish.crossingCount === 1 ? 'crossing' : 'crossings'}.
            {finish.undoneCount !== undefined &&
              <> {finish.crossingCount - finish.undoneCount} kept on this phone, {finish.undoneCount} undone.</>}
          </p>
          <p>{reportPending ? 'Device report waiting to sync.' : 'Device report synced.'}</p>
          <p role="status">{approval?.reportId === finish.clientId && approval.text}</p>
          <button type="button" disabled={busy} onClick={() => void record('resume')}>Reopen wave</button>
        </>
      ) : (
        <button
          type="button"
          className={styles.end}
          data-holding={holding}
          disabled={!ready || busy}
          aria-label="Hold to end wave"
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            beginHold();
          }}
          onPointerUp={cancelHold}
          onPointerCancel={cancelHold}
          onBlur={cancelHold}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              beginHold();
            }
          }}
          onKeyUp={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              cancelHold();
            }
          }}
          onClick={(event) => {
            if (event.detail === 0) void record('end');
          }}
        >
          {holding ? 'Keep holding…' : 'Hold to end wave'}
        </button>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
