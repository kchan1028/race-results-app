'use client';

import { useEffect, useRef, useState } from 'react';
import { openTimingOutbox } from '../../client/outbox';
import styles from './end-wave-control.module.css';

type Scope = { raceId: string; deviceId: string; operatorId: string };
type Finish = Awaited<ReturnType<Awaited<ReturnType<typeof openTimingOutbox>>['deviceFinish']>>;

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

  useEffect(() => {
    let cancelled = false;
    async function refresh() {
      try {
        const outbox = await openTimingOutbox();
        try {
          const saved = await outbox.deviceFinish(raceId, deviceId);
          const pending = saved && (await outbox.pending()).some(({ clientId }) => clientId === saved.clientId);
          if (!cancelled && !writing.current) {
            setFinish(saved);
            setReportPending(!!pending);
            setReady(true);
          }
        } finally {
          outbox.close();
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
