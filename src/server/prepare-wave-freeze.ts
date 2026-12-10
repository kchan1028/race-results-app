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
  gunTime: { epochMs: number } | null;
  head: number;
  lapConfirmation: Parameters<typeof raceReadiness>[0]['lapConfirmation'];
  deviceEvidence: Parameters<typeof raceReadiness>[0]['deviceEvidence'];
};

const criteriumEngine = 'criterium-finish-v1';
const roadEngine = 'road-finish-v1';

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

    const revision = createHash('sha256').update(JSON.stringify([engineVersion, inputs])).digest('hex');
    if (reviewedInput !== undefined && reviewedInput !== revision) return { status: 'changed' } as const;

    const crossings = scoringCrossingsInDeviceWindows(raceId, inputs.crossings, inputs.devices);
    const waveBibs = new Set(inputs.scoringRoster.map(({ bib }) => bib));
    const readiness = raceReadiness({
      discipline: inputs.discipline,
      gunTimeMs: inputs.gunTime?.epochMs ?? null,
      crossingsToFix: selectCrossingsToFix(raceId, waveBibs, crossings).length,
      riderResultsReviewed: reviewedInput !== undefined,
      lapConfirmation: inputs.lapConfirmation,
      deviceEvidence: inputs.deviceEvidence,
      hasFrozenSnapshot: inputs.head > 0,
      officialResultsLoaded: false,
    });

    // Officials must review the calculated rows before submitting the exact input revision.
    let results = null;
    if (!readiness.freezeBlockers.includes('crossings') && inputs.gunTime) {
      try {
        results = scoreFrozenInputs(engineVersion, {
          roster: inputs.scoringRoster,
          crossings,
          rulings: inputs.rulings,
          lapCount: inputs.lapCount,
          gunTimeMs: inputs.gunTime.epochMs,
        });
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;
        return { status: 'invalid-results' } as const;
      }
    }
    const preview = { revision, readiness, results, snapshotSeq: inputs.head };
    if (reviewedInput === undefined) return { status: 'preview', ...preview } as const;
    if (!readiness.canFreeze || results === null) return { status: 'blocked', ...preview } as const;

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
