'use client';

import { useEffect, useRef, useState } from 'react';
import { openTimingOutbox, type PendingTimingWrite } from '../../client/outbox';
import styles from './capture-form.module.css';

const keypadDigits = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];

type UnknownRows = Awaited<ReturnType<Awaited<ReturnType<typeof openTimingOutbox>>['ownUnknownCaptures']>>;

type CaptureContext = {
  raceId: string;
  deviceId: string;
  operatorId: string;
  activeFromMs: number;
  clockOffsetMs: number;
};

function pendingCrossings(writes: PendingTimingWrite[], context: CaptureContext) {
  return writes.filter(({ kind, raceId, payload }) =>
    kind === 'crossing' && raceId === context.raceId
      && payload.deviceId === context.deviceId && payload.operatorId === context.operatorId);
}

export function CaptureForm({ context, queueRevision, onRecorded }: {
  context: CaptureContext;
  queueRevision: number;
  onRecorded: () => void;
}) {
  const [bib, setBib] = useState('');
  const [crossings, setCrossings] = useState<PendingTimingWrite[]>();
  const [unknowns, setUnknowns] = useState<UnknownRows>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const saving = useRef(false);

  useEffect(() => {
    let cancelled = false;
    const captureContext = { ...context };

    async function load() {
      try {
        const outbox = await openTimingOutbox();
        try {
          const pending = pendingCrossings(await outbox.pending(), captureContext);
          const unknown = await outbox.ownUnknownCaptures(captureContext);
          if (!cancelled) {
            setCrossings(pending);
            setUnknowns(unknown);
          }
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

  async function capture(riderBib: number | null) {
    if (saving.current || !crossings) return;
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
        setCrossings(pendingCrossings(await outbox.pending(), context));
        setUnknowns(await outbox.ownUnknownCaptures(context));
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
        setUnknowns(await outbox.ownUnknownCaptures(context));
        setCrossings(pendingCrossings(await outbox.pending(), context));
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

  function editBib(update: (current: string) => string, fromPointer: boolean) {
    setBib(update);
    if (fromPointer) input.current?.focus();
  }

  const riderBib = Number(bib);
  const validBib = /^[0-9]+$/.test(bib) && riderBib >= 1 && riderBib <= 2147483647;

  return (
    <section className={styles.capture} aria-labelledby="capture-heading">
      <h2 id="capture-heading">Record a crossing</h2>
      <p>{crossings === undefined ? 'Opening timing queue…' : `${crossings.length} waiting to sync`}</p>
      <form onSubmit={(event) => {
        event.preventDefault();
        if (validBib) void capture(riderBib);
      }}>
        <label htmlFor="capture-bib">Bib number</label>
        <input id="capture-bib" ref={input} inputMode="none" value={bib}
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
          <button className="secondary" type="button" disabled={busy || !bib}
            onClick={(event) => editBib((current) => current.slice(0, -1), event.detail > 0)}>Backspace</button>
          <button className="secondary" type="button" disabled={busy}
            onClick={(event) => editBib((current) => current + '0', event.detail > 0)}>0</button>
          <button type="submit" disabled={busy || !crossings || !validBib}>Record bib</button>
        </div>
        <button type="button" aria-keyshortcuts="M" disabled={busy || !crossings}
          onClick={() => void capture(null)}>Unknown rider</button>
      </form>
      <p role="status">{message}</p>
      {unknowns.length > 0 && (
        <section aria-labelledby="unknown-crossings-heading">
          <h3 id="unknown-crossings-heading">Unknown crossings on this device</h3>
          <ol reversed>
            {[...unknowns].reverse().map(({ clientId, sequence, resolved, refused }) => (
              <li key={clientId} value={sequence}>
                {refused ? 'Sprint correction refused. Ask the official to review this crossing.'
                  : resolved ? 'Unresolved sprint'
                  : <div className={styles.actions}>
                    <button type="button" disabled={busy} onClick={() => void markSprint(clientId)}
                      aria-label={`Mark crossing ${sequence} as unresolved sprint`}>
                      Mark as unresolved sprint
                    </button>
                  </div>}
              </li>
            ))}
          </ol>
        </section>
      )}
      {crossings && crossings.length > 0 && (
        <>
          <h3 id="queued-crossings-heading">Recent queued crossings</h3>
          <ol reversed aria-labelledby="queued-crossings-heading">
            {crossings.slice(-8).reverse().map(({ clientId, payload }) => (
              <li key={clientId}>{typeof payload.bib === 'number' ? `Bib ${payload.bib}` : 'Unknown rider'}</li>
            ))}
          </ol>
        </>
      )}
    </section>
  );
}
