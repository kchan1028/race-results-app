'use client';

import { useState } from 'react';
import { browserSupabase } from '../../../../client/supabase';
import type { computeCriteriumResults } from '../../../../shared/engine/criterium-results';
import { ConfirmAction } from '../../../confirm-action';
import styles from './wave-review.module.css';
import { OfficialResultsPanel } from './official-results-panel';

type Result = Pick<ReturnType<typeof computeCriteriumResults>[number], 'bib' | 'place' | 'status' | 'elapsedMs'> & {
  groupElapsedMs?: number | null;
  uncertainGroupTime?: boolean;
};
type Preview = {
  status: 'preview';
  results: Result[] | null;
  revision: string;
  readiness: { freezeBlockers: string[] };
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

// Freezing a criterium confirms its lap rulings. They come with the preview, so the list is exactly
// what the official submits.
function LapRulings({ rulings }: { rulings: LapRuling[] }) {
  if (rulings.length === 0) return <p>No lap rulings. Freezing confirms the laps as shown.</p>;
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

export function FreezePanel({ raceId, criterium, onFrozen }: { raceId: string; criterium: boolean; onFrozen: () => void }) {
  const [preview, setPreview] = useState<Preview>();
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const blockers = preview?.readiness.freezeBlockers.filter((item) => item !== 'rider_results') ?? [];
  // A criterium freeze confirms its lap rulings, so it needs them on screen first.
  const canFreeze = !!preview?.results && blockers.length === 0 && (!criterium || !!preview.lapRulings);
  const rows = snapshot?.results ?? preview?.results;

  async function request(reviewedInput?: string, snapshotSeq?: number) {
    setBusy(true);
    setMessage('');
    try {
      const client = browserSupabase();
      const { data } = (await client?.auth.getSession()) ?? {};
      if (!data?.session) {
        setMessage('Sign in to review or freeze a wave.');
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
      const result = await response.json();
      if (result.status === 'changed') {
        setPreview(undefined);
        setMessage('The wave changed. Review the current results before freezing.');
      } else if (result.status === 'preview') {
        setSnapshot(undefined);
        setPreview(result);
      } else if (result.status === 'replayed') {
        onFrozen();
        setSnapshot(result);
        setPreview(undefined);
      } else if (result.status === 'frozen') {
        onFrozen();
        setPreview(undefined);
        setSnapshot(result);
        setMessage(result.deviceEvidenceComplete
          ? `Snapshot ${result.snapshotSeq} saved.`
          : `Snapshot ${result.snapshotSeq} saved. Device evidence is incomplete.`);
      } else if (result.status === 'blocked') {
        setMessage('Complete the wrap-up checks before freezing.');
      } else {
        setMessage('Couldn’t load the freeze results. Check the wave and try again.');
      }
    } catch {
      setMessage('Couldn’t confirm the request. Review the current results before trying again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="freeze-heading">
      <h2 id="freeze-heading">Freeze results</h2>
      <div className={styles.placement}>
        <button type="button" disabled={busy} onClick={() => void request()}>
          {busy ? 'Working…' : 'Review results'}
        </button>
        {!!preview?.snapshotSeq && (
          <button type="button" disabled={busy} onClick={() => void request(undefined, preview.snapshotSeq)}>
            Open snapshot {preview.snapshotSeq}
          </button>
        )}
      </div>
      {blockers.length > 0 && (
        <ul aria-label="Freeze blockers">
          {blockers.map((item) => <li key={item}>{blockerText[item] ?? item}</li>)}
        </ul>
      )}
      {rows && (
        <>
          <h3>{snapshot ? `Snapshot ${snapshot.snapshotSeq}` : 'Results to review'}</h3>
          <ul aria-label={snapshot ? 'Frozen results' : 'Results to review'}>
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
        : <p>Couldn’t load the lap rulings. Reload this page before freezing.</p>)}
      {canFreeze && (
        <div className={styles.placement}>
          <button type="button" disabled={busy} onClick={() => setConfirming(true)}>
            Confirm reviewed results and freeze
          </button>
        </div>
      )}
      {confirming && canFreeze && preview && (
        <ConfirmAction
          title="Freeze this wave?"
          body="Riders with no finish and no ruling are saved as DNF. A ruling you already chose stays as it is. To change a DNF, set a ruling or record the finish, then freeze again."
          confirmLabel="Freeze this wave"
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
