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

const blockerText: Record<string, string> = {
  gun_time: 'Record the actual gun time.',
  crossings: 'Fix the flagged crossings.',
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
  const [busy, setBusy] = useState(false);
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
  // A reload that arrives during a request runs after it, unless that request approved the wave.
  const inFlight = useRef(false);
  const queuedNotice = useRef<string>(undefined);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    setMessage(notice);
    if (inFlight.current) queuedNotice.current = notice;
    else void request(undefined, undefined, true);
  }, [reviewVersion]); // eslint-disable-line react-hooks/exhaustive-deps

  // Without a session or an assignment, private results must leave the screen with the rest of the review.
  function clearResults() {
    setPreview(undefined);
    setSnapshot(undefined);
    onDenied();
  }

  async function request(reviewedInput?: string, snapshotSeq?: number, keepMessage = false) {
    setBusy(true);
    // New results may replace the ones the dialog asked about, so it closes.
    setConfirming(false);
    inFlight.current = true;
    let approved = false;
    // An approval stays unconfirmed until the server gives a reply that settles it.
    let unconfirmed = !!reviewedInput;
    if (!keepMessage) setMessage('');
    try {
      const client = browserSupabase();
      const { data } = (await client?.auth.getSession()) ?? {};
      if (!mounted.current) return;
      if (!data?.session) {
        clearResults();
        return;
      }

      const url = `/api/waves/${raceId}/freeze`;
      const headers = {
        Authorization: `Bearer ${data.session.access_token}`,
        'Content-Type': 'application/json',
      };
      const response = await fetch(snapshotSeq ? `${url}?snapshot=${snapshotSeq}` : url, {
        headers,
        method: reviewedInput ? 'POST' : 'GET',
        body: reviewedInput ? JSON.stringify({ reviewedInput }) : undefined,
      });
      if (!mounted.current) return;
      if (response.status === 401 || response.status === 403) {
        clearResults();
        return;
      }
      const result = await response.json();
      if (result.status === 'changed') {
        // Approve stays unavailable until the reloaded review brings fresh results.
        setPreview(undefined);
        onReload('The wave changed. Check the updated results, then approve.');
      } else if (result.status === 'preview') {
        setSnapshot(undefined);
        setPreview(result);
      } else if (result.status === 'replayed') {
        onFrozen();
        setSnapshot(result);
        setPreview(undefined);
      } else if (result.status === 'frozen') {
        approved = true;
        onFrozen();
        setPreview(undefined);
        setSnapshot(result);
        setMessage(result.deviceEvidenceComplete
          ? `Approved. Snapshot ${result.snapshotSeq} saved.`
          : `Approved. Snapshot ${result.snapshotSeq} saved. Device reports are incomplete.`);
      } else if (result.status === 'blocked') {
        // The refusal carries the current results and blockers; show those, not the older preview.
        setSnapshot(undefined);
        unconfirmed = false;
        setPreview(result.readiness ? result : undefined);
        setMessage('The wave isn’t ready to approve. Finish any steps listed above, then reload the results.');
      } else {
        if (!reviewedInput && !snapshotSeq) setPreview(undefined);
        setMessage('Couldn’t load the results. Check the wave, then reload the results.');
      }
    } catch {
      // A failed load must not leave older results ready to approve.
      if (!reviewedInput && !snapshotSeq) setPreview(undefined);
      setMessage('Couldn’t confirm the request. Check the current results before trying again.');
    } finally {
      setBusy(false);
      inFlight.current = false;
      const queued = queuedNotice.current;
      queuedNotice.current = undefined;
      if (queued !== undefined && mounted.current) {
        // A correction saved during the approval may have missed the snapshot, so say so.
        if (approved) setMessage((current) => `${current} The wave changed while you approved it. Reload the results to check.`);
        else {
          // The reload replaces a failed load’s error or a refusal. An unconfirmed approval keeps its warning.
          if (!unconfirmed) setMessage(queued);
          void request(undefined, undefined, true);
        }
      }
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
        <p>Device reports are incomplete. This doesn’t block approval.</p>
      )}
      {canFreeze && (
        <div className={styles.placement}>
          <button type="button" disabled={busy} onClick={() => setConfirming(true)}>
            Approve results
          </button>
        </div>
      )}
      <div className={styles.placement}>
        <button type="button" className="secondary" disabled={busy} onClick={() => onReload()}>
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
      <p aria-live="polite">{message}</p>
      {snapshot && <OfficialResultsPanel key={snapshot.snapshotSeq} raceId={raceId} snapshotSeq={snapshot.snapshotSeq} />}
    </section>
  );
}
