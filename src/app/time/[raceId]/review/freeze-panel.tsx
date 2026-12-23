'use client';

import { useEffect, useRef, useState } from 'react';
import { browserSupabase } from '../../../../client/supabase';
import type { computeCriteriumResults } from '../../../../shared/engine/criterium-results';
import { ConfirmAction } from '../../../confirm-action';
import styles from './wave-review.module.css';
import { OfficialResultsPanel } from './official-results-panel';

type Result = Pick<ReturnType<typeof computeCriteriumResults>[number], 'bib' | 'place' | 'status' | 'elapsedMs'> & {
  groupElapsedMs?: number | null;
  uncertainGroupTime?: boolean;
};
/** How much gun time and crossing history a load saw. Neither history ever shrinks. */
type ReviewState = { gunTimeVersion: number; crossingVersions: number };
type Preview = {
  /** A refused approval shows the results it carried, but only a fresh preview can be approved. */
  status: 'preview' | 'blocked';
  results: Result[] | null;
  revision: string;
  reviewState?: ReviewState;
  readiness: { freezeBlockers: string[]; liveDeviceEvidenceComplete?: boolean };
  lapRulings?: LapRuling[];
  snapshotSeq: number;
};
type LapRuling = {
  bib: number | null;
  kind: 'laps_down' | 'pulled' | 'free_lap';
  laps_down: number | null;
  pull_lap: number | null;
  pull_order: number | null;
  free_lap_reason: string | null;
};
type Snapshot = { results: Result[]; snapshotSeq: number };

const requestTimeoutMs = 30_000;

const blockerText: Record<string, string> = {
  gun_time: 'Record the actual gun time.',
  crossings: 'Fix the flagged crossings under Fix something.',
};

// Approving a criterium confirms its lap rulings. They come with the preview, so the list is exactly
// what the official submits.
function LapRulings({ rulings }: { rulings: LapRuling[] }) {
  if (rulings.length === 0) return <p>No lap rulings. Approving confirms the laps as shown.</p>;
  return (
    <>
      <h3>Lap rulings you’re confirming</h3>
      <ul aria-label="Lap rulings to confirm">
        {rulings.map((ruling) => (
          <li key={ruling.bib}>
            Bib {ruling.bib} · {ruling.kind === 'laps_down' ? `${ruling.laps_down} ${ruling.laps_down === 1 ? 'lap' : 'laps'} down`
              : ruling.kind === 'pulled' ? `Pulled on lap ${ruling.pull_lap} · order ${ruling.pull_order}`
              : `Free lap · ${ruling.free_lap_reason}`}
          </li>
        ))}
      </ul>
    </>
  );
}

// Reading the session can stall on a token refresh and can’t be cancelled, so the deadline races it.
function aborted(signal: AbortSignal) {
  return new Promise<never>((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
}

export function FreezePanel({ raceId, criterium, reviewVersion, reviewState, notice, onReload, onDenied, onFrozen }: {
  raceId: string;
  criterium: boolean;
  /** Changes whenever the review reloads, so the results load again with it. */
  reviewVersion: number;
  /** What the gun time and corrections on screen were loaded from, or undefined while they are out of date. */
  reviewState?: ReviewState;
  notice: string;
  onReload: (notice?: string) => void;
  onDenied: () => void;
  onFrozen: () => void;
}) {
  const [preview, setPreview] = useState<Preview>();
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [message, setMessage] = useState('');
  // Kept apart from load errors: the approval may have been saved, so later messages must not hide it.
  // Holds the newest snapshot before that approval; only a later one shows what became of it.
  const [unconfirmedAfter, setUnconfirmedAfter] = useState<number>();
  const [pending, setPending] = useState<'load' | 'approval'>();
  const busy = pending !== undefined;
  const [confirming, setConfirming] = useState(false);
  const blockers = preview?.readiness.freezeBlockers.filter((item) => item !== 'rider_results') ?? [];
  // Approving a criterium confirms its lap rulings, so it needs them on screen first.
  // The gun time and corrections must match the results, since approving locks the gun time.
  const matchesReview = !!reviewState && !!preview?.reviewState
    && reviewState.gunTimeVersion === preview.reviewState.gunTimeVersion
    && reviewState.crossingVersions === preview.reviewState.crossingVersions;
  const canFreeze = matchesReview && preview?.status === 'preview' && !!preview.results && blockers.length === 0 && (!criterium || !!preview.lapRulings);
  const rows = snapshot?.results ?? preview?.results;

  // This panel stays mounted while the review reloads, so an approval in flight keeps its reply.
  // A newer load replaces an older one. A reload that arrives during an approval runs after it.
  const latest = useRef<AbortController>(undefined);
  const approving = useRef(false);
  const queuedNotice = useRef<string>(undefined);
  // Stays set until the asked-for results arrive or fail, so a correction meanwhile restarts that load.
  const reloadAsked = useRef(false);
  useEffect(() => () => { latest.current = undefined; }, []);
  useEffect(() => {
    setMessage(notice);
    if (approving.current) queuedNotice.current = notice;
    // An open snapshot may hold official results being entered. It closes only when the official asks
    // for a reload and the new results arrive.
    else if (snapshot && !reloadAsked.current) setMessage('The wave changed after this snapshot opened. Reload the results to see the current ones.');
    else void request(undefined, undefined, true);
  }, [reviewVersion]); // eslint-disable-line react-hooks/exhaustive-deps

  // Without a session or an assignment, private results must leave the screen with the rest of the review.
  function clearResults() {
    setPreview(undefined);
    setSnapshot(undefined);
    onDenied();
  }

  async function request(reviewedInput?: string, snapshotSeq?: number, keepMessage = false) {
    latest.current?.abort();
    const controller = new AbortController();
    latest.current = controller;
    const replaced = () => latest.current !== controller;
    // A stalled request must not keep Approve and Reload unavailable.
    const timer = setTimeout(() => controller.abort(), requestTimeoutMs);
    approving.current = !!reviewedInput;
    setPending(reviewedInput ? 'approval' : 'load');
    // New results may replace the ones the dialog asked about, so it closes.
    setConfirming(false);
    let approved = false;
    let sent = false;
    if (!keepMessage) setMessage('');
    try {
      const client = browserSupabase();
      const { data } = (await Promise.race([client?.auth.getSession(), aborted(controller.signal)])) ?? {};
      if (replaced()) return;
      if (!data?.session) {
        clearResults();
        return;
      }

      const url = `/api/waves/${raceId}/freeze`;
      const headers = {
        Authorization: `Bearer ${data.session.access_token}`,
        'Content-Type': 'application/json',
      };
      sent = true;
      const response = await fetch(snapshotSeq ? `${url}?snapshot=${snapshotSeq}` : url, {
        headers,
        method: reviewedInput ? 'POST' : 'GET',
        body: reviewedInput ? JSON.stringify({ reviewedInput }) : undefined,
        signal: controller.signal,
      });
      if (replaced()) return;
      if (response.status === 401 || response.status === 403) {
        clearResults();
        return;
      }
      const result = await response.json();
      if (replaced()) return;
      if (result.status === 'changed') {
        // Approve stays unavailable until the reloaded review brings fresh results.
        setPreview(undefined);
        onReload('The wave changed. Check the updated results, then approve.');
      } else if (result.status === 'preview') {
        setSnapshot(undefined);
        setPreview(result);
      } else if (result.status === 'replayed') {
        // An opened snapshot may be automatic, which leaves the gun time open; the review knows if it is locked.
        setUnconfirmedAfter((after) => after !== undefined && result.snapshotSeq > after ? undefined : after);
        setSnapshot(result);
        setPreview(undefined);
      } else if (result.status === 'frozen') {
        approved = true;
        setUnconfirmedAfter(undefined);
        onFrozen();
        setPreview(undefined);
        setSnapshot(result);
        setMessage(result.deviceEvidenceComplete
          ? `Approved. Snapshot ${result.snapshotSeq} saved.`
          : `Approved. Snapshot ${result.snapshotSeq} saved. Device reports are incomplete.`);
      } else if (result.status === 'blocked') {
        // The refusal carries the current results and blockers; show those, not the older preview.
        setSnapshot(undefined);
        setPreview(result.readiness ? result : undefined);
        setMessage('The wave isn’t ready to approve. Finish any steps listed above, then reload the results.');
      } else if (reviewedInput && response.status >= 500) {
        setUnconfirmedAfter(preview?.snapshotSeq ?? 0);
      } else {
        loadFailed();
      }
    } catch {
      if (replaced()) return;
      if (sent && reviewedInput) setUnconfirmedAfter(preview?.snapshotSeq ?? 0);
      else if (reviewedInput) setMessage('Couldn’t send the approval. Reload the results, then try again.');
      else loadFailed();
    } finally {
      clearTimeout(timer);
      if (!replaced()) {
        approving.current = false;
        reloadAsked.current = false;
        setPending(undefined);
        const queued = queuedNotice.current;
        queuedNotice.current = undefined;
        if (queued !== undefined) {
          // A correction saved during the approval may have missed the snapshot, so say so.
          if (approved) setMessage((current) => `${current} The wave changed while you approved it. Reload the results to check.`);
          else {
            setMessage(queued);
            void request(undefined, undefined, true);
          }
        }
      }
    }

    function loadFailed() {
      // A failed load must not leave older results ready to approve.
      if (!reviewedInput && !snapshotSeq) setPreview(undefined);
      setMessage('Couldn’t load the results. Check the wave, then reload the results.');
    }
  }

  return (
    <section aria-labelledby="freeze-heading">
      <h2 id="freeze-heading">Results</h2>
      {!rows && busy && <p>Loading results…</p>}
      {blockers.length > 0 && (
        <ul aria-label="Freeze blockers">
          {blockers.map((item) => <li key={item}>{blockerText[item] ?? item}</li>)}
        </ul>
      )}
      {rows && (
        <>
          <h3>{snapshot ? `Snapshot ${snapshot.snapshotSeq}` : 'Results to approve'}</h3>
          <ul aria-label={snapshot ? 'Approved results' : 'Results to approve'}>
            {rows.map(({ bib, place, status, elapsedMs, groupElapsedMs, uncertainGroupTime }) => (
              <li key={bib}>
                {place === null ? status : `Place ${place}`} · Bib {bib}
                {elapsedMs !== null && ` · ${((groupElapsedMs ?? elapsedMs) / 1000).toFixed(3)} s`}
                {groupElapsedMs != null && uncertainGroupTime && ' · Group time needs review'}
                {elapsedMs === null && status === 'OK' && ' · No measured time'}
              </li>
            ))}
          </ul>
        </>
      )}
      {criterium && preview?.results && (preview.lapRulings
        ? <LapRulings rulings={preview.lapRulings} />
        : <p>Couldn’t load the lap rulings. Reload the results before approving.</p>)}
      {!busy && reviewState && preview?.results && !matchesReview && (
        <p>The wave changed while it loaded. Reload the results before approving.</p>
      )}
      {canFreeze && preview?.readiness.liveDeviceEvidenceComplete === false && (
        <p>Device reports are incomplete. This doesn’t block approval; see More checks.</p>
      )}
      {canFreeze && (
        <div className={styles.placement}>
          <button type="button" disabled={busy} onClick={() => setConfirming(true)}>
            Approve results
          </button>
        </div>
      )}
      <div className={styles.placement}>
        <button type="button" className="secondary" disabled={pending === 'approval'} onClick={() => {
          reloadAsked.current = true;
          onReload();
        }}>
          Reload results
        </button>
        {!!preview?.snapshotSeq && (
          <button type="button" className="secondary" disabled={busy} onClick={() => void request(undefined, preview.snapshotSeq)}>
            Open snapshot {preview.snapshotSeq}
          </button>
        )}
      </div>
      {confirming && canFreeze && preview && (
        <ConfirmAction
          title="Approve these results?"
          body="Riders with no finish and no ruling are saved as DNF. A ruling you already chose stays as it is. Approving locks the gun time. To change a DNF later, set a ruling or record the finish, then approve again."
          confirmLabel="Approve results"
          onConfirm={() => {
            setConfirming(false);
            void request(preview.revision);
          }}
          onDismiss={() => setConfirming(false)}
        />
      )}
      <div aria-live="polite">
        {unconfirmedAfter !== undefined && <p>Couldn’t confirm the approval. It may have been saved. Reload the results and check for a new snapshot before trying again.</p>}
        <p>{message}</p>
      </div>
      {snapshot && <OfficialResultsPanel key={snapshot.snapshotSeq} raceId={raceId} snapshotSeq={snapshot.snapshotSeq} />}
    </section>
  );
}
