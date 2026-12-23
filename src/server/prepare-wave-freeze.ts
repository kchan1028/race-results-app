import 'server-only';

import { createHash } from 'node:crypto';
import { computeCriteriumResults, scoringCrossingsInDeviceWindows } from '../shared/engine/criterium-results';
import { selectCrossingsToFix } from '../shared/engine/result-inputs';
import { raceReadiness } from '../shared/engine/race-readiness';
import { computeRoadResults } from '../shared/engine/road-results';
import { withFreezeTransaction } from './freeze-database';

type Inputs = Omit<Parameters<typeof computeCriteriumResults>[0], 'gunTimeMs' | 'roster' | 'lapCount'> & {
  raceId: string;
  discipline: 'road' | 'criterium';
  lapCount: number | null;
  scoringRoster: Parameters<typeof computeCriteriumResults>[0]['roster'];
  devices: Parameters<typeof scoringCrossingsInDeviceWindows>[2];
  gunTime: { version: number; epochMs: number } | null;
  head: number;
  lapConfirmation: Parameters<typeof raceReadiness>[0]['lapConfirmation'];
  deviceEvidence: Parameters<typeof raceReadiness>[0]['deviceEvidence'];
};

const criteriumEngine = 'criterium-finish-v1';
const roadEngine = 'road-finish-v1';
const approvalVersion = 'approval-defaults-v1';

function scoreFrozenInputs(
  engineVersion: string,
  inputs: { roster: Inputs['scoringRoster']; crossings: Inputs['crossings']; rulings: Inputs['rulings']; gunTimeMs: number; lapCount: number | null },
) {
  if (engineVersion === roadEngine) {
    return computeRoadResults(inputs).map((row) => ({ ...row, lapsDown: null }));
  }
  if (inputs.lapCount === null) throw new RangeError('A criterium needs a lap count');
  return computeCriteriumResults({ ...inputs, lapCount: inputs.lapCount });
}

type Ruling = Inputs['rulings'][number] & { version?: number; source?: string };

// A DNF that an earlier approval recorded, which each approval re-checks.
function isApprovalDnf(ruling: Ruling | undefined) {
  return ruling?.kind === 'dnf' && ruling.source === 'approval';
}

// The rulings to score with when finding who has a result: approval DNFs count as no ruling.
function rulingsWithoutApprovalDnfs(inputs: Inputs) {
  return (inputs.rulings as Ruling[]).filter((ruling) => !isApprovalDnf(ruling));
}

// Approving records DNF for each rider the results engine leaves without a result and with no ruling,
// clears an earlier approval DNF once the rider has a result, and for a criterium confirms the laps as
// shown. The preview shows results with these changes applied, so the official reviews them.
// `placed` is the bibs scored without approval DNFs, or null when the wave can't be scored yet.
function approvalDefaults(inputs: Inputs, placed: ReadonlySet<number> | null) {
  const latest = new Map((inputs.rulings as Ruling[]).map((ruling) => [ruling.entry_id, ruling]));
  type Change = { entry_id: string; version: number; kind: 'dnf' | 'clear' };
  const changes: Change[] = placed === null ? [] : inputs.scoringRoster.flatMap(({ entry_id, bib }): Change[] => {
    const ruling = latest.get(entry_id);
    const open = (ruling?.kind ?? 'clear') === 'clear' || isApprovalDnf(ruling);
    if (!open) return [];
    const version = (ruling?.version ?? 0) + 1;
    if (!placed.has(bib)) return isApprovalDnf(ruling) ? [] : [{ entry_id, version, kind: 'dnf' }];
    return isApprovalDnf(ruling) ? [{ entry_id, version, kind: 'clear' }] : [];
  });
  const changed = new Set(changes.map(({ entry_id }) => entry_id));
  const rulings = [
    ...inputs.rulings.filter(({ entry_id }) => !changed.has(entry_id)),
    ...changes.map(({ entry_id, kind }) => ({ entry_id, kind, laps_down: null, pull_lap: null, pull_order: null })),
  ];
  // Every criterium approval records its own lap confirmation, so the snapshot names who approved what was shown.
  const confirmLaps = inputs.discipline === 'criterium';
  return { changes, rulings, confirmLaps };
}

// Score once with the recorded rulings to find who has no result, then with the approval defaults
// applied. Returns null when the rulings can't be scored (an official must fix them).
function scoreWithDefaults(inputs: Inputs, engineVersion: string, crossings: Inputs['crossings'], gunTimeMs: number) {
  const score = (rulings: Inputs['rulings']) => scoreFrozenInputs(engineVersion, {
    roster: inputs.scoringRoster, crossings, rulings, lapCount: inputs.lapCount, gunTimeMs,
  });
  try {
    const defaults = approvalDefaults(inputs, new Set(score(rulingsWithoutApprovalDnfs(inputs)).map(({ bib }) => bib)));
    return { defaults, results: score(defaults.rulings) };
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return null;
  }
}

// Approves a wave automatically when its timers end it: only a clean wave (gun time recorded, every
// phone's finish report matched, no crossings to fix) that was never approved. While the only thing
// missing is another phone's report, the caller asks again. Any other problem marks the wave for an
// official, so no later request can approve it halfway through their corrections.
export async function approveWaveAutomatically(raceId: string, actorId: string) {
  return withFreezeTransaction(async (tx) => {
    const read = await tx.query<{ inputs: Inputs & { needsOfficial: boolean } | null }>(
      'select timing_private.automatic_freeze_view($1, $2) as inputs', [raceId, actorId],
    );
    const inputs = read.rows[0].inputs;
    if (!inputs) return { status: 'forbidden' } as const;
    if (inputs.head > 0) return { status: 'already-approved', snapshotSeq: inputs.head } as const;
    if (inputs.discipline !== 'road' && (inputs.discipline !== 'criterium' || inputs.lapCount === null)) {
      return { status: 'unsupported' } as const;
    }
    const engineVersion = inputs.discipline === 'road' ? roadEngine : criteriumEngine;
    const crossings = scoringCrossingsInDeviceWindows(raceId, inputs.crossings, inputs.devices);
    const waveBibs = new Set(inputs.scoringRoster.map(({ bib }) => bib));
    const readiness = raceReadiness({
      discipline: inputs.discipline,
      gunTimeMs: inputs.gunTime?.epochMs ?? null,
      crossingsToFix: selectCrossingsToFix(raceId, waveBibs, crossings).length,
      riderResultsReviewed: true,
      lapConfirmation: 'current',
      deviceEvidence: inputs.deviceEvidence,
      hasFrozenSnapshot: false,
      officialResultsLoaded: false,
    });
    const reasons: string[] = [...readiness.freezeBlockers];
    const scored = reasons.length === 0 && inputs.gunTime
      ? scoreWithDefaults(inputs, engineVersion, crossings, inputs.gunTime.epochMs) : null;
    if (reasons.length === 0 && !scored) reasons.push('invalid_results');

    // Look for every other problem before waiting, so an official's fix can't hide one that was there.
    const unmatched = inputs.deviceEvidence.filter(({ status }) => status !== 'matched');
    const stillTiming = unmatched.length > 0 && unmatched.every(({ status }) => status === 'missing' || status === 'resumed');
    if (!inputs.needsOfficial && reasons.length === 0 && stillTiming) return { status: 'waiting-for-reports' } as const;
    if (!readiness.liveDeviceEvidenceComplete) reasons.push('device_reports');
    if (inputs.needsOfficial || reasons.length > 0 || !scored) {
      await tx.query('select timing_private.hold_for_official($1, $2)', [raceId, actorId]);
      return { status: 'needs-attention', reasons } as const;
    }

    const saved = await tx.query<{ seq: number }>(
      'select timing_private.append_automatic_freeze($1, $2, $3, $4::jsonb, $5) as seq',
      [raceId, actorId, engineVersion, JSON.stringify(scored.defaults.changes), scored.defaults.confirmLaps],
    );
    return { status: 'approved', snapshotSeq: saved.rows[0].seq } as const;
  });
}

export async function prepareWaveFreeze(raceId: string, officialId: string, reviewedInput?: string) {
  return withFreezeTransaction(async (tx) => {
    const read = await tx.query<{ inputs: Inputs | null }>(
      'select timing_private.freeze_view($1, $2) as inputs', [raceId, officialId],
    );
    const inputs = read.rows[0].inputs;
    if (!inputs) return { status: 'forbidden' } as const;
    if (inputs.discipline !== 'road' && (inputs.discipline !== 'criterium' || inputs.lapCount === null)) {
      return { status: 'unsupported' } as const;
    }
    const engineVersion = inputs.discipline === 'road' ? roadEngine : criteriumEngine;

    // The approval version changes the hash, so a preview made before approval defaults existed must be refreshed.
    const revision = createHash('sha256').update(JSON.stringify([engineVersion, approvalVersion, inputs])).digest('hex');
    if (reviewedInput !== undefined && reviewedInput !== revision) return { status: 'changed' } as const;

    const crossings = scoringCrossingsInDeviceWindows(raceId, inputs.crossings, inputs.devices);
    const waveBibs = new Set(inputs.scoringRoster.map(({ bib }) => bib));
    const crossingsToFix = selectCrossingsToFix(raceId, waveBibs, crossings).length;

    // Officials must review the calculated rows before submitting the exact input revision.
    let defaults = approvalDefaults(inputs, null);
    let results = null;
    if (crossingsToFix === 0 && inputs.gunTime) {
      const scored = scoreWithDefaults(inputs, engineVersion, crossings, inputs.gunTime.epochMs);
      if (!scored) return { status: 'invalid-results' } as const;
      ({ defaults, results } = scored);
    }
    const readiness = raceReadiness({
      discipline: inputs.discipline,
      gunTimeMs: inputs.gunTime?.epochMs ?? null,
      crossingsToFix,
      riderResultsReviewed: reviewedInput !== undefined,
      lapConfirmation: defaults.confirmLaps ? 'current' : inputs.lapConfirmation,
      deviceEvidence: inputs.deviceEvidence,
      hasFrozenSnapshot: inputs.head > 0,
      officialResultsLoaded: false,
    });

    // A criterium approval confirms its lap rulings, so the preview carries the exact ones it reviews.
    const bibByEntry = new Map(inputs.scoringRoster.map(({ entry_id, bib }) => [entry_id, bib]));
    const lapRulings = inputs.discipline !== 'criterium' ? [] : (inputs.rulings as (Ruling & { free_lap_reason?: string | null })[])
      .filter(({ kind }) => kind === 'laps_down' || kind === 'pulled' || kind === 'free_lap')
      .map(({ entry_id, kind, laps_down, pull_lap, pull_order, free_lap_reason }) => ({
        bib: bibByEntry.get(entry_id) ?? null, kind, laps_down, pull_lap, pull_order, free_lap_reason: free_lap_reason ?? null,
      }))
      .sort((a, b) => (a.bib ?? 0) - (b.bib ?? 0));
    // Both histories only grow, so equal numbers mean the review screen loaded this same gun time and crossings.
    const reviewState = {
      gunTimeVersion: inputs.gunTime?.version ?? 0,
      crossingVersions: (inputs.crossings as readonly (Inputs['crossings'][number] & { version: number })[]).reduce((total, { version }) => total + version, 0),
    };
    const preview = { revision, reviewState, readiness, results, lapRulings, snapshotSeq: inputs.head };
    if (reviewedInput === undefined) return { status: 'preview', ...preview } as const;
    if (!readiness.canFreeze || results === null) return { status: 'blocked', ...preview } as const;

    await tx.query('select timing_private.apply_approval_defaults($1, $2, $3::jsonb, $4)', [
      raceId, officialId, JSON.stringify(defaults.changes), defaults.confirmLaps,
    ]);
    const saved = await tx.query<{ seq: number }>(
      'select timing_private.append_freeze($1, $2, $3) as seq', [raceId, officialId, engineVersion],
    );
    return {
      status: 'frozen', snapshotSeq: saved.rows[0].seq,
      results, deviceEvidenceComplete: readiness.liveDeviceEvidenceComplete,
      ...(engineVersion === roadEngine && { discipline: 'road' as const }),
    } as const;
  });
}

type Replay = Pick<Inputs, 'raceId' | 'lapCount' | 'scoringRoster' | 'devices' | 'crossings' | 'rulings' | 'deviceEvidence'> & {
  gunTimeMs: number;
  engineVersion: string;
  snapshotSeq: number;
  preselected: boolean;
  createdAfterOfficialLoad: boolean;
  confirmedLaps: boolean;
};

type FreezeDatabase = Parameters<Parameters<typeof withFreezeTransaction>[0]>[0];

export async function readWaveFreeze(tx: FreezeDatabase, raceId: string, seq: number, officialId: string) {
  const read = await tx.query<{ snapshot: Replay | null }>(
    'select timing_private.replay_frozen_wave($1, $2, $3) as snapshot', [raceId, seq, officialId],
  );
  const snapshot = read.rows[0].snapshot;
  if (!snapshot) return { status: 'missing-snapshot' } as const;
  return scoreWaveSnapshot(snapshot);
}

export function scoreWaveSnapshot(snapshot: Replay) {
  const validEngine = snapshot.engineVersion === roadEngine
    || (snapshot.engineVersion === criteriumEngine && !!snapshot.lapCount);
  if (!validEngine || !Array.isArray(snapshot.devices)) {
    return { status: 'unsupported' } as const;
  }
  const crossings = scoringCrossingsInDeviceWindows(snapshot.raceId, snapshot.crossings, snapshot.devices);
  const results = scoreFrozenInputs(snapshot.engineVersion, {
    roster: snapshot.scoringRoster, crossings, rulings: snapshot.rulings,
    lapCount: snapshot.lapCount, gunTimeMs: snapshot.gunTimeMs,
  });
  return { status: 'replayed', snapshot, results, crossings } as const;
}

export async function replayWaveFreeze(raceId: string, seq: number, officialId: string) {
  return withFreezeTransaction(async (tx) => {
    const result = await readWaveFreeze(tx, raceId, seq, officialId);
    if (result.status !== 'replayed') return result;
    return {
      status: result.status, results: result.results, snapshotSeq: result.snapshot.snapshotSeq,
      deviceEvidence: result.snapshot.deviceEvidence,
      ...(result.snapshot.engineVersion === roadEngine && { discipline: 'road' as const }),
    } as const;
  });
}
