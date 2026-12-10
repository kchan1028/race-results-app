'use client';

import type { CSSProperties } from 'react';

import { useEffect, useRef, useState } from 'react';
import { openTimingOutbox, undoWindowMs, type PendingTimingWrite } from '../../client/outbox';
import styles from './capture-form.module.css';
import { formatWaveTime } from './wave-clock';

const keypadDigits = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];

type CaptureContext = {
  raceId: string;
  deviceId: string;
  operatorId: string;
  activeFromMs: number;
  clockOffsetMs: number;
  /** The wave's saved gun time, so each unknown crossing can show when it happened. */
  gunTimeMs?: number | null;
};

async function readCaptureQueue(outbox: Awaited<ReturnType<typeof openTimingOutbox>>, context: CaptureContext) {
  const [pending, details] = await Promise.all([outbox.pending(), outbox.captureDetails(context)]);
  const crossings = pending.filter(({ kind, raceId, payload }: PendingTimingWrite) =>
    kind === 'crossing' && raceId === context.raceId
      && payload.deviceId === context.deviceId && payload.operatorId === context.operatorId);
  return { ...details, crossings };
}

export function CaptureForm({ context, queueRevision, onRecorded, onQueueCount, allowRecord, panelLabel }: {
  context: CaptureContext;
  queueRevision: number;
  onRecorded: () => void;
  /** Reports how many crossings wait to sync (undefined while the queue opens), for the console's status strip. */
  onQueueCount: (count: number | undefined) => void;
  /** Checked at the moment of recording: false refuses the crossing (this phone is not the approved one). */
  allowRecord?: () => boolean;
  /** Printed on the race-number panel's band: the event and wave, as on a real race number. */
  panelLabel?: string;
}) {
  const [bib, setBib] = useState('');
  const [queue, setQueue] = useState<Awaited<ReturnType<typeof readCaptureQueue>>>();
  const [expiredUndo, setExpiredUndo] = useState<string>();
  const crossings = queue?.crossings;
  const unknowns = queue?.unknowns ?? [];
  const undo = queue?.undo;
  const canUndo = undo && expiredUndo !== undo.clientId && Date.now() < undo.capturedAtMs + undoWindowMs;
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const saving = useRef(false);

  const waiting = crossings?.length;
  useEffect(() => {
    onQueueCount(waiting);
  }, [waiting, onQueueCount]);
  useEffect(() => () => onQueueCount(undefined), [onQueueCount]);

  useEffect(() => {
    let cancelled = false;
    const captureContext = { ...context };

    async function load() {
      try {
        const outbox = await openTimingOutbox();
        try {
          const current = await readCaptureQueue(outbox, captureContext);
          if (!cancelled) setQueue(current);
        } finally {
          outbox.close();
        }
      } catch {
        if (!cancelled) setMessage('Couldn’t open the timing queue. Reload to try again.');
      }
    }

    void load();
    return () => { cancelled = true; };
  }, [context, queueRevision]);

  useEffect(() => {
    if (!undo) return;
    const timer = setTimeout(() => setExpiredUndo(undo.clientId), Math.max(0, undo.capturedAtMs + undoWindowMs - Date.now()));
    return () => clearTimeout(timer);
  }, [undo?.clientId, undo?.capturedAtMs]);

  async function capture(riderBib: number | null) {
    if (saving.current || !crossings || (allowRecord && !allowRecord())) return;
    const capturedAtMs = Date.now();
    if (capturedAtMs - context.clockOffsetMs < context.activeFromMs) {
      setMessage('This device window hasn’t started. Check the device clock and try again.');
      return;
    }

    saving.current = true;
    setBusy(true);
    const id = crypto.randomUUID();
    let saved = false;
    try {
      const outbox = await openTimingOutbox();
      try {
        await outbox.appendCapture({
          kind: 'crossing',
          raceId: context.raceId,
          clientId: id,
          payload: {
            crossingId: id,
            deviceId: context.deviceId,
            operatorId: context.operatorId,
            source: 'manual',
            version: 1,
            bib: riderBib,
            capturedAtMs,
            crossedAtMs: capturedAtMs,
            clockOffsetMs: context.clockOffsetMs,
            state: 'accepted',
            deleted: false,
          },
        }, { clientId: crypto.randomUUID(), enteredBy: context.operatorId, capturedAtMs });
        saved = true;
        onRecorded();
        setBib('');
        setQueue(await readCaptureQueue(outbox, context));
        setMessage(riderBib === null ? 'Unknown rider saved on this device.' : `Bib ${riderBib} saved on this device.`);
      } finally {
        outbox.close();
      }
    } catch {
      setMessage(saved
        ? 'Crossing saved on this device. Reload to refresh the queue.'
        : 'Crossing wasn’t saved. Try again.');
    } finally {
      saving.current = false;
      setBusy(false);
      input.current?.focus();
    }
  }

  async function markSprint(captureId: string) {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    try {
      const outbox = await openTimingOutbox();
      try {
        const saved = await outbox.markUnresolvedSprint(context, captureId, crypto.randomUUID(), Date.now());
        setMessage(saved ? 'Sprint correction saved on this device.' : 'This crossing is unavailable. Reload the timing console.');
        if (saved) onRecorded();
        setQueue(await readCaptureQueue(outbox, context));
      } finally {
        outbox.close();
      }
    } catch {
      setMessage('Couldn’t confirm the sprint correction. Try again.');
    } finally {
      saving.current = false;
      setBusy(false);
      input.current?.focus();
    }
  }

  async function undoLastCapture() {
    if (!undo || !canUndo || saving.current) return;
    const pressedAt = Date.now();
    saving.current = true;
    setBusy(true);
    try {
      const outbox = await openTimingOutbox();
      try {
        const saved = await outbox.undoCapture(context, undo.clientId, crypto.randomUUID(), pressedAt);
        setMessage(saved ? 'Undo saved on this device.' : 'This crossing is no longer available to undo.');
        if (saved) onRecorded();
        setQueue(await readCaptureQueue(outbox, context));
      } finally {
        outbox.close();
      }
    } catch {
      setMessage('Couldn’t confirm Undo. Check the timing queue and try again.');
    } finally {
      saving.current = false;
      setBusy(false);
      input.current?.focus();
    }
  }

  function editBib(update: (current: string) => string, fromPointer: boolean) {
    setBib(update);
    if (fromPointer) input.current?.focus();
  }

  const hiddenCaptures = new Set(crossings?.flatMap(({ payload }) => payload.deleted === true ? [payload.crossingId] : []));
  const recentCrossings = crossings?.filter(({ payload }) => payload.deleted !== true && !hiddenCaptures.has(payload.crossingId));
  const riderBib = Number(bib);
  const validBib = /^[0-9]+$/.test(bib) && riderBib >= 1 && riderBib <= 2147483647;

  return (
    <section className={styles.capture} aria-labelledby="capture-heading">
      <h2 id="capture-heading">Record a crossing</h2>
      {/* The entry is a race-number panel: the bib being typed is the number printed on it. */}
      <div className={styles.panel}>
      {panelLabel && <p className={styles.band} aria-hidden="true">{panelLabel}</p>}
      <form onSubmit={(event) => {
        event.preventDefault();
        if (validBib) void capture(riderBib);
      }} onKeyDown={(event) => {
        if (bib || !canUndo || event.repeat || event.shiftKey || event.altKey || event.nativeEvent.isComposing
          || (!event.ctrlKey && !event.metaKey) || event.key.toLowerCase() !== 'z') return;
        event.preventDefault();
        void undoLastCapture();
      }}>
        <label htmlFor="capture-bib">Bib number</label>
        <input id="capture-bib" ref={input} inputMode="none" value={bib}
          // The numerals shrink as digits are added, so the whole bib always shows before it is recorded.
          style={{ '--bib-digits': Math.max(bib.length, 3) } as CSSProperties}
          onChange={(event) => setBib(event.target.value)}
          onKeyDown={(event) => {
            if (event.key.toLowerCase() !== 'm' || event.ctrlKey || event.metaKey || event.altKey
              || event.nativeEvent.isComposing) return;
            event.preventDefault();
            if (!event.repeat) void capture(null);
          }}
          autoComplete="off" />
        <div className={styles.keypad} role="group" aria-label="Bib keypad">
          {keypadDigits.map((digit) => (
            <button key={digit} className="secondary" type="button" disabled={busy}
              onClick={(event) => editBib((current) => current + digit, event.detail > 0)}>{digit}</button>
          ))}
          <button className={`secondary ${styles.keyWord}`} type="button" disabled={busy || !bib}
            onClick={(event) => editBib((current) => current.slice(0, -1), event.detail > 0)}>
            {/* A drawn backspace key fits at any text size; the word stays as the button's name. */}
            <svg viewBox="0 0 28 20" width="28" height="20" aria-hidden="true" className={styles.keyIcon}>
              <path d="M9 2h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H9L2 10Z" />
              <path d="M13 7l6 6M19 7l-6 6" />
            </svg>
            <span className="visually-hidden">Backspace</span>
          </button>
          <button className="secondary" type="button" disabled={busy}
            onClick={(event) => editBib((current) => current + '0', event.detail > 0)}>0</button>
          <button type="submit" disabled={busy || !crossings || !validBib}>Record bib</button>
        </div>
        <button className={`secondary ${styles.unknown}`} type="button" aria-keyshortcuts="M" disabled={busy || !crossings}
          onClick={() => void capture(null)}>Unknown rider</button>
        <button className="secondary" type="button" aria-keyshortcuts="Control+Z Meta+Z"
          disabled={busy || !canUndo} onClick={() => void undoLastCapture()}>Undo last crossing</button>
      </form>
      <p role="status">{message}</p>
      {queue?.refusedUndo && <p role="alert">The server refused an Undo. Ask the official to review the crossing.</p>}
      </div>
      <div className={styles.lists}>
      {unknowns.length > 0 && (
        <section aria-labelledby="unknown-crossings-heading">
          <h3 id="unknown-crossings-heading">Unknown crossings on this device</h3>
          <ol reversed className={styles.unknowns}>
            {[...unknowns].reverse().map(({ clientId, sequence, crossedAtMs, clockOffsetMs, resolved, refused }) => {
              const elapsedMs = context.gunTimeMs == null ? undefined : crossedAtMs - clockOffsetMs - context.gunTimeMs;
              // A crossing before the gun keeps its sign, so it never reads as a finish at the gun, and
              // hundredths tell apart riders in a bunch sprint who cross within the same second.
              const waveTime = elapsedMs === undefined ? undefined
                : `${elapsedMs < 0 ? '-' : ''}${formatWaveTime(Math.abs(elapsedMs))}.${
                  String(Math.floor((Math.abs(elapsedMs) % 1000) / 10)).padStart(2, '0')}`;
              return (
                <li key={clientId} value={sequence}>
                  <p className={styles.crossingTime}>
                    {waveTime ? <>Wave time <strong>{waveTime}</strong></> : 'Before the gun time was saved'}
                  </p>
                  {refused ? <p>Sprint correction refused. Ask the official to review this crossing.</p>
                    : resolved ? <p>Unresolved sprint</p>
                    : <div className={styles.actions}>
                      <button type="button" className="secondary" disabled={busy} onClick={() => void markSprint(clientId)}
                        aria-label={`Mark crossing ${sequence}${waveTime ? ` at ${waveTime}` : ''} as unresolved sprint`}>
                        Mark as unresolved sprint
                      </button>
                    </div>}
                </li>
              );
            })}
          </ol>
        </section>
      )}
      {recentCrossings && recentCrossings.length > 0 && (
        <>
          <h3 id="queued-crossings-heading">Recent queued crossings</h3>
          <ol reversed aria-labelledby="queued-crossings-heading" className={styles.recent}>
            {recentCrossings.slice(-8).reverse().map(({ clientId, payload }) => (
              <li key={clientId}>{typeof payload.bib === 'number'
                ? <><span className="visually-hidden">Bib </span><span className="bib">{payload.bib}</span></>
                : 'Unknown rider'}</li>
            ))}
          </ol>
        </>
      )}
      </div>
    </section>
  );
}
