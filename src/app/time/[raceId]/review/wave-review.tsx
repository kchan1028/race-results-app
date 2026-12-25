'use client';

import Link from 'next/link';
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { browserSupabase } from '../../../../client/supabase';
import { signedOffCode, signedOffMessage } from '../../../../shared/results/signed-off';
import { orderCrossings } from '../../../../shared/engine/crossing-order';
import { selectCrossingsToFix, selectScoringCrossings } from '../../../../shared/engine/result-inputs';
import styles from './wave-review.module.css';
import { StatusIcon } from '../../../status-icon';
import { PaperCountForm } from './paper-count-form';
import { FreezePanel } from './freeze-panel';
import { RemoveCrossingForm } from './remove-crossing-form';
import { BibCorrectionForm } from './bib-correction-form';
import { EntryRulingsPanel } from './entry-rulings-panel';
import { glossary } from '../../../../content/help';
import { HelpTerm } from '../../../help/help-term';
import { HelpFrame } from '../../../help/page-help';
import { GunTimeControl, type GunTimeContext } from './gun-time-control';

type ReviewInput = {
  discipline: 'road' | 'criterium';
  gun_time_ms: number | null;
  gun_time_context?: GunTimeContext;
  device_evidence: { device_id: string; status: string }[];
  wave_bibs: number[];
  crossings: (Parameters<typeof selectCrossingsToFix>[2][number] & {
    captured_at_ms: number;
    insert_before_crossing_id: string | null;
  })[];
};

const evidenceLabel: Record<string, string> = {
  matched: 'Matched',
  missing: 'No finish report',
  resumed: 'Device resumed',
  count_mismatch: 'Count differs',
  report_conflict: 'Reports disagree',
};

/**
 * One wrap-up check: the status is a word and an icon, with colour only supporting them.
 * An advisory check does not block freezing, so when it is not met it says "Check", not "To do".
 */
function WrapUpCheck({ done, advisory = false, children }: { done: boolean; advisory?: boolean; children: ReactNode }) {
  const state = done ? 'done' : advisory ? 'check' : 'todo';
  return (
    <li className={styles.check} data-state={state}>
      <StatusIcon done={done} className={styles.checkIcon} />
      <span>{children}</span>{' '}
      <span className={styles.checkState}>{{ done: 'Done', check: 'Check', todo: 'To do' }[state]}</span>
    </li>
  );
}

export function WaveReview({ raceId }: { raceId: string }) {
  const [operator, setOperator] = useState<string | null>();
  const [loaded, setLoaded] = useState<{ account: string; race: string; wave: ReviewInput | null; version: number; stale?: boolean }>();
  const [refresh, setRefresh] = useState(0);
  const [notice, setNotice] = useState('');
  // Bumped when access is denied, so a load already in flight can’t bring the review back.
  const loadGeneration = useRef(0);
  const [unconfigured, setUnconfigured] = useState(false);
  const [frozenWave, setFrozenWave] = useState<string>();

  useEffect(() => {
    const client = browserSupabase();
    if (!client) {
      setUnconfigured(true);
      return;
    }
    const { data: { subscription } } = client.auth.onAuthStateChange((_event, session) => {
      setOperator(session?.user.id ?? null);
      if (!session) setLoaded(undefined);
    });
    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    const client = browserSupabase();
    if (!client || !operator) return;
    let cancelled = false;
    const generation = ++loadGeneration.current;
    const current = () => !cancelled && generation === loadGeneration.current;
    // A failed reload keeps the last good review, marked stale, so an approval in flight keeps its reply.
    const failed = () => setLoaded((previous) =>
      previous?.account === operator && previous.race === raceId && previous.wave
        ? { ...previous, stale: true }
        : { account: operator, race: raceId, wave: null, version: refresh });

    void client.rpc('load_official_wave_review', { wave_id: raceId }).then(({ data, error, status }) => {
      if (!current()) return;
      const denied = status === 401 || status === 403 || error?.code === '42501';
      if (error && !denied) failed();
      else setLoaded({ account: operator, race: raceId, version: refresh, wave: error ? null : (data?.[0] ?? null) as ReviewInput | null });
    }, () => { if (current()) failed(); });
    return () => { cancelled = true; };
  }, [operator, raceId, refresh]);

  const wave = operator && loaded?.account === operator && loaded.race === raceId ? loaded.wave : undefined;
  // The review lists every crossing version, so its length matches the server’s count.
  const reviewState = wave && loaded?.version === refresh
    ? { gunTimeVersion: wave.gun_time_context?.version ?? 0, crossingVersions: wave.crossings.length }
    : undefined;
  const reviewKey = `${operator}:${raceId}`;
  const reloadReview = (reason = '') => {
    setNotice(reason);
    setRefresh((value) => value + 1);
  };
  const refreshReview = () => reloadReview();
  // Private crossings and results must not stay on screen once access is withdrawn.
  const clearReview = () => {
    loadGeneration.current += 1;
    setLoaded((previous) => previous && { ...previous, wave: null, stale: false });
  };

  return (
    <HelpFrame page="waveReview">
    <main>
      <h1><HelpTerm entry={glossary.wave} /> review</h1>
      {unconfigured ? <p>Timing isn’t set up for this installation.</p>
        : operator === null ? <p><Link href="/sign-in">Sign in to review a wave</Link></p>
        : wave === undefined ? <p role="status">Loading wave review…</p>
        : wave === null ? (
          <div className={styles.placement}>
            <p>Couldn’t open this wave for review. Check your event assignment and connection.</p>
            <button type="button" onClick={refreshReview}>Try again</button>
          </div>
        )
        : <>
            <p><Link href={`/official/${raceId}/signoff`}>Sign off released results</Link></p>
            {loaded?.stale && (
              <p role="status">Couldn’t refresh this wave. What you see may be out of date. Reload the results to try again.</p>
            )}
            {wave.gun_time_context && (
              <GunTimeControl key={`gun-time:${reviewKey}`} raceId={raceId} gunTimeMs={wave.gun_time_ms}
                context={wave.gun_time_context} frozen={frozenWave === reviewKey} onChanged={refreshReview}
              />
            )}
            <ReviewDetails key={reviewKey} raceId={raceId} wave={wave} onPlaced={refreshReview}
              results={(
                <FreezePanel raceId={raceId} criterium={wave.discipline === 'criterium'}
                  reviewVersion={refresh} reviewState={reviewState} notice={notice} onReload={reloadReview} onDenied={clearReview}
                  onFrozen={() => setFrozenWave(reviewKey)} />
              )}
              rulings={(
                <EntryRulingsPanel raceId={raceId} reviewVersion={refresh}
                  criterium={wave.discipline === 'criterium'} onChanged={refreshReview} />
              )} />
          </>}
    </main>
    </HelpFrame>
  );
}

function counted(count: number, singular: string) {
  return `${count} ${count === 1 ? singular : `${singular}s`}`;
}

function joinedAnd(items: string[]) {
  if (items.length <= 1) return items[0] ?? '';
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(', ')}, and ${items.at(-1)}`;
}

/** Plain sentences from the wave already loaded. Counts come from that payload, not a second request. */
function plainWaveSummary(wave: ReviewInput, view: {
  toFix: number;
  finishCount: number;
  unknownCount: number;
  missingAnchor: boolean;
}) {
  const discipline = wave.discipline === 'criterium' ? 'criterium' : 'road race';
  const riders = wave.wave_bibs.length === 0
    ? `This ${discipline} has no riders on the start list yet.`
    : `This ${discipline} has ${counted(wave.wave_bibs.length, 'rider')}.`;
  const finish = view.missingAnchor
    ? 'The finish order is hidden. A placement points at a crossing with no measured time.'
    : view.finishCount === 0
      ? 'No rider is in the finish order yet.'
      : view.unknownCount === 0
        ? `The finish order shows ${counted(view.finishCount, 'rider')}.`
        : `The finish order shows ${counted(view.finishCount, 'rider')}, including ${counted(view.unknownCount, 'unknown rider')}.`;
  const fixes = view.toFix === 0
    ? 'No crossings need a fix.'
    : `${counted(view.toFix, 'crossing')} still ${view.toFix === 1 ? 'needs' : 'need'} a fix.`;
  const gun = wave.gun_time_ms === null ? 'The gun time is still missing.' : 'The gun time is recorded.';
  const laps = wave.discipline === 'criterium' ? 'Approving confirms the laps and lap rulings shown with the results.' : '';
  const waiting = [
    wave.gun_time_ms === null ? 'the gun time is recorded' : '',
    view.toFix > 0 ? 'the flagged crossings are fixed' : '',
  ].filter(Boolean);
  const ready = waiting.length === 0;
  const freeze = ready
    ? 'When the results look right, approve them.'
    : `You can’t approve the results until ${joinedAnd(waiting)}.`;
  return { text: [riders, finish, fixes, gun, laps, freeze].filter(Boolean).join(' '), ready };
}

/**
 * The results sit under the summary. Corrections fold under Fix something and device checks under
 * More checks: a clean wave needs neither, so both start closed unless a crossing needs fixing.
 */
function ReviewDetails({ raceId, wave, onPlaced, results, rulings }: {
  raceId: string; wave: ReviewInput; onPlaced: () => void; results: ReactNode; rulings: ReactNode;
}) {
  const summaryId = useId();
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState('');
  const [retry, setRetry] = useState<{ id: string; input: string }>();
  const toFix = selectCrossingsToFix(raceId, new Set(wave.wave_bibs), wave.crossings);
  // Opens when a crossing needs fixing, unless the official closed it. Finishing the last fix leaves it
  // open, so the confirmation stays on screen.
  const needsFix = toFix.length > 0;
  const [fixOpen, setFixOpen] = useState(needsFix);
  const closedByOfficial = useRef(false);
  useEffect(() => {
    if (needsFix && !closedByOfficial.current) setFixOpen(true);
  }, [needsFix]);
  const matchedDevices = wave.device_evidence.filter((item) => item.status === 'matched').length;
  const scoring = selectScoringCrossings(raceId, wave.crossings);
  const anchors = orderCrossings(scoring.filter((row) => row.crossed_at_ms !== null));
  const anchorIds = new Set(anchors.map((row) => row.crossing_id));
  const missingAnchor = scoring.some((row) =>
    row.crossed_at_ms === null && !anchorIds.has(row.insert_before_crossing_id ?? ''));
  const ordered = missingAnchor ? [] : orderCrossings(scoring);
  const lastByBib = new Map(ordered.map((row) => [row.bib, row.crossing_id]));
  const finish = ordered.filter((row) => row.bib === null || lastByBib.get(row.bib) === row.crossing_id);
  const anchorCounts = new Map<number | null, number>();
  for (const row of anchors) anchorCounts.set(row.bib, (anchorCounts.get(row.bib) ?? 0) + 1);

  async function place(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const bib = Number(fields.get('bib'));
    const anchor = anchors.find((row) => row.crossing_id === fields.get('anchor'));
    const evidence = fields.get('evidence');
    const client = browserSupabase();
    if (!client || !anchor || (evidence !== 'video' && evidence !== 'judge') || !wave.wave_bibs.includes(bib)) {
      setStatus('Select a rider, a measured crossing and an evidence source.');
      return;
    }
    const input = JSON.stringify([bib, anchor.crossing_id, anchor.version, evidence]);
    const id = retry?.input === input ? retry.id : crypto.randomUUID();
    setRetry({ id, input });
    setPending(true);
    try {
      const { error } = await client.rpc('record_unmeasured_place', {
        wave_id: raceId,
        write_id: id,
        rider_bib: bib,
        anchor_id: anchor.crossing_id,
        anchor_version: anchor.version,
        evidence,
      });
      if (error) {
        setStatus(error.code === signedOffCode ? signedOffMessage
          : 'Couldn’t confirm the placement. Reload if the crossing list has changed.');
      } else {
        setRetry(undefined);
        setStatus(`Bib ${bib} placed without a measured time.`);
        form.reset();
        onPlaced();
      }
    } catch {
      setStatus('Couldn’t confirm the placement. Retry with the same details.');
    } finally {
      setPending(false);
    }
  }

  const unknownCount = finish.filter((row) => row.bib === null).length;
  const summary = plainWaveSummary(wave, {
    toFix: toFix.length,
    finishCount: finish.length,
    unknownCount,
    missingAnchor,
  });

  return (
    <>
      <section className={styles.plainSummary} aria-labelledby={summaryId}>
        <h2 id={summaryId}>This wave</h2>
        <p>
          {summary.text}
          {summary.ready && <> A rider with no finish and no ruling is saved as <HelpTerm entry={glossary.dnf} />.</>}
        </p>
      </section>
      {results}
      <details className={styles.fold} open={fixOpen} onToggle={(event) => {
        const { open } = event.currentTarget;
        if (open === fixOpen) return;
        if (!open) closedByOfficial.current = true;
        setFixOpen(open);
      }}>
        <summary className={styles.reviewSummary}><h2 className={styles.foldHeading}>Fix something</h2></summary>
        <h3>Finish order</h3>
        {missingAnchor ? <p>A placement refers to a crossing that no longer has a measured time.</p>
          : finish.length === 0 ? <p>No accepted crossings yet.</p>
          : (
            <ol aria-label="Finish order" className="ruled-rows" role="list">
              {finish.map((row) => (
                <li key={row.crossing_id}>
                  {row.bib === null ? 'Unknown rider'
                    : <><span className="visually-hidden">Bib </span><span className="bib">{row.bib}</span></>}
                  {row.crossed_at_ms === null && ' · No measured time'}
                </li>
              ))}
            </ol>
          )}
        <BibCorrectionForm raceId={raceId} crossings={anchors} bibs={wave.wave_bibs}
          gunTimeMs={wave.gun_time_ms} onChanged={onPlaced} />
        {(scoring.length > 0 || wave.crossings.some((row) => row.deleted)) && (
          <RemoveCrossingForm raceId={raceId} crossings={[...anchors, ...scoring.filter((row) => row.crossed_at_ms === null)]}
            gunTimeMs={wave.gun_time_ms} onChanged={onPlaced} />
        )}
        <h3>Place an unmeasured finish</h3>
        {anchors.length === 0 ? <p>Record a measured crossing before placing a rider.</p> : (
          <form onSubmit={place} className={styles.placement}>
            <label htmlFor="placement-bib">Rider bib</label>
            <input id="placement-bib" name="bib" inputMode="numeric" required />
            <label htmlFor="placement-anchor">Place before</label>
            <select id="placement-anchor" name="anchor" required defaultValue="">
              <option value="" disabled>Select a measured crossing</option>
              {anchors.map((row, index) => {
                const rider = row.bib === null ? 'Unknown rider' : `Bib ${row.bib}`;
                const elapsed = wave.gun_time_ms === null ? null : row.crossed_at_ms! - wave.gun_time_ms;
                const repeated = (anchorCounts.get(row.bib) ?? 0) > 1;
                const label = repeated ? `${rider} · Crossing ${index + 1}` : rider;
                return (
                  <option key={row.crossing_id} value={row.crossing_id}>
                    {label}{repeated && elapsed !== null ? ` · ${(elapsed / 1_000).toFixed(3)} s` : ''}
                  </option>
                );
              })}
            </select>
            <label htmlFor="placement-evidence">Evidence</label>
            <select id="placement-evidence" name="evidence" required defaultValue="">
              <option value="" disabled>Select evidence</option>
              <option value="video">Video</option>
              <option value="judge">Judge’s ruling</option>
            </select>
            <button type="submit" disabled={pending}>{pending ? 'Saving…' : 'Save placement'}</button>
          </form>
        )}
        <p role="status">{status}</p>
        {rulings}
      </details>
      <details className={styles.fold}>
        <summary className={styles.reviewSummary}><h2 className={styles.foldHeading}>More checks</h2></summary>
        <h3 id="wrap-up-heading">Wrap-up checks</h3>
        <ul className={styles.checks} role="list" aria-labelledby="wrap-up-heading">
          <WrapUpCheck done={wave.gun_time_ms !== null}>
            Gun time: {wave.gun_time_ms === null ? 'Missing' : 'Recorded'}
          </WrapUpCheck>
          <WrapUpCheck done={toFix.length === 0}>
            {toFix.length} {toFix.length === 1 ? 'crossing' : 'crossings'} to fix
          </WrapUpCheck>
          <WrapUpCheck advisory done={matchedDevices > 0 && matchedDevices === wave.device_evidence.length}>
            {matchedDevices} of {wave.device_evidence.length} device reports matched
          </WrapUpCheck>
        </ul>
        <ul aria-label="Finish evidence by device" className="ruled-rows" role="list">
          {wave.device_evidence.map(({ device_id, status: evidence }) => (
            <li key={device_id}>{device_id.slice(0, 8)} · {evidenceLabel[evidence] ?? 'Unknown status'}</li>
          ))}
        </ul>
        {wave.device_evidence.length > 0 && <PaperCountForm raceId={raceId} devices={wave.device_evidence} onSaved={onPlaced} />}
      </details>
    </>
  );
}
