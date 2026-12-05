import 'server-only';

import { compareFrozenResults } from '../shared/diff/criterium-comparison';
import { withFreezeTransaction } from './freeze-database';
import { readWaveFreeze } from './prepare-wave-freeze';

type Official = Parameters<typeof compareFrozenResults>[0]['official'][number];
type SavedOfficialRow = {
  bib: number;
  status: Official['status'];
  place: number | null;
  laps_down: number | null;
  elapsed_ms: number | null;
  group_elapsed_ms: number | null;
  finish: Official['finish'];
  place_changed_after_protest: boolean | null;
};

export function loadAndCompareOfficialWave(raceId: string, snapshotSeq: number, officialId: string, loadId: string, rows: unknown[]) {
  return withFreezeTransaction(async (tx) => {
    const replay = await readWaveFreeze(tx, raceId, snapshotSeq, officialId);
    if (replay.status !== 'replayed') return replay;

    const { snapshot, crossings, results } = replay;
    const discipline = snapshot.engineVersion === 'road-finish-v1' ? 'road' : 'criterium';
    if (!snapshot.preselected || snapshot.createdAfterOfficialLoad || (discipline === 'criterium' && !snapshot.confirmedLaps)) {
      return { status: 'ineligible' } as const;
    }

    const saved = await tx.query<{ batch: { seq: number; rows: SavedOfficialRow[] } }>(
      'select timing_private.record_official_results($1, $2, $3, $4, $5::jsonb) as batch',
      [raceId, snapshotSeq, officialId, loadId, JSON.stringify(rows)],
    );
    const batch = saved.rows[0].batch;

    const unresolvedSprintRows = crossings.filter((row) => row.unresolved_sprint).length;
    const finishers = results.filter((row) => row.status === 'OK');
    const report = compareFrozenResults({
      discipline,
      preselected: snapshot.preselected,
      snapshot: {
        snapshotSeq, createdAfterOfficialLoad: snapshot.createdAfterOfficialLoad,
        crossingsToFix: 0, lapConfirmation: snapshot.confirmedLaps ? 'current' : 'missing', deviceEvidence: snapshot.deviceEvidence,
        capturedFinishRows: finishers.length + unresolvedSprintRows,
        capturedFinisherBibs: finishers.map(({ bib }) => bib),
        unresolvedSprintRows, unmeasuredRows: finishers.filter((row) => row.elapsedMs === null).length,
        results: results.map((row) => ({
          ...row,
          status: row.status as Official['status'],
          // The scoring engine only returns a null finish time for an unmeasured placement.
          unmeasuredPlacement: row.status === 'OK' && row.elapsedMs === null,
        })),
      },
      official: batch.rows.map((row) => ({
        bib: row.bib, status: row.status, place: row.place, lapsDown: row.laps_down,
        elapsedMs: row.elapsed_ms, finish: row.finish, groupElapsedMs: row.group_elapsed_ms,
        placeChangedAfterProtest: row.place_changed_after_protest === true,
      })),
    });

    return { status: 'compared', snapshotSeq, officialLoad: batch.seq, report } as const;
  });
}
