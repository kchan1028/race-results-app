type Status = 'OK' | 'PULLED' | 'OTL' | 'DNF' | 'DNS' | 'DQ';

type Result = {
  bib: number;
  status: Status;
  place: number | null;
  lapsDown: number | null;
  elapsedMs: number | null;
  groupElapsedMs?: number | null;
  unmeasuredPlacement?: boolean;
  nearGroupBoundary?: boolean;
  uncertainGroupTime?: boolean;
};

type OfficialResult = Result & {
  finish: 'solo' | 'bunch' | null;
  placeChangedAfterProtest?: boolean;
};

type FrozenCriterium = {
  snapshotSeq: number;
  createdAfterOfficialLoad: boolean;
  lapConfirmation: 'current' | 'missing' | 'stale';
  crossingsToFix: number;
  deviceEvidence: readonly { status: string }[];
  capturedFinishRows: number;
  capturedFinisherBibs: readonly number[];
  unresolvedSprintRows: number;
  unmeasuredRows: number;
  results: readonly Result[];
};

type Field = 'status' | 'place' | 'lapsDown' | 'elapsedMs' | 'groupElapsedMs' | 'officialResult';
type Difference = {
  bib: number;
  field: Field;
  shadow: string | number | null;
  official: string | number | null;
};
type Explanation = {
  bib: number;
  field: 'place' | 'elapsedMs' | 'groupElapsedMs';
  reason: 'bunch-sprint' | 'protest' | 'unmeasured' | 'close-group-gap' | 'uncertain-group';
};

export function compareFrozenResults({
  discipline = 'criterium', preselected, snapshot, official,
}: {
  discipline?: 'road' | 'criterium';
  preselected: boolean;
  snapshot: FrozenCriterium | null;
  official: readonly OfficialResult[];
}) {
  if (!preselected || !snapshot || snapshot.createdAfterOfficialLoad
    || (discipline === 'criterium' && snapshot.lapConfirmation !== 'current') || snapshot.crossingsToFix !== 0) {
    return { verdict: 'REFUSED', reason: 'wave-not-ready' } as const;
  }
  const shadowByBib = new Map(snapshot.results.map((row) => [row.bib, row]));
  const officialByBib = new Map(official.map((row) => [row.bib, row]));
  if (shadowByBib.size !== snapshot.results.length || officialByBib.size !== official.length || official.length === 0) {
    return { verdict: 'REFUSED', reason: 'invalid-result-rows' } as const;
  }
  if (!snapshot.deviceEvidence.length || snapshot.deviceEvidence.some(({ status }) => status !== 'matched')) {
    return { verdict: 'UNVERIFIED', reason: 'device-evidence' } as const;
  }

  const officialFinishers = official.filter(({ status }) => status === 'OK');
  const capturedBibs = new Set(snapshot.capturedFinisherBibs);
  const capturedFinishers = officialFinishers.filter(({ bib }) => capturedBibs.has(bib)).length;
  const scoredPlacements = snapshot.results.filter(({ status, elapsedMs, unmeasuredPlacement }) =>
    status === 'OK' && elapsedMs === null && unmeasuredPlacement).length;
  const uncertainRows = snapshot.unresolvedSprintRows + Math.max(snapshot.unmeasuredRows, scoredPlacements);
  const counts = {
    officialFinishers: officialFinishers.length,
    capturedFinishers,
    capturedFinishRows: snapshot.capturedFinishRows,
    uncertainRows,
  };
  if (!counts.officialFinishers || !counts.capturedFinishRows
    || 10 * capturedFinishers < 9 * counts.officialFinishers
    || 10 * uncertainRows >= counts.capturedFinishRows) {
    return { verdict: 'INCONCLUSIVE', reason: 'finish-coverage', counts } as const;
  }

  const differences: Difference[] = [];
  const explained: Explanation[] = [];
  const missingBibs: number[] = [];
  const lapsNotComparable: number[] = [];
  const timesNotComparable: number[] = [];

  for (const reference of [...official].sort((left, right) => left.bib - right.bib)) {
    const { bib } = reference;
    const shadow = shadowByBib.get(bib);
    if (!shadow) {
      missingBibs.push(bib);
      if (reference.status !== 'OK') {
        differences.push({ bib, field: 'status', shadow: null, official: reference.status });
      }
      continue;
    }

    if (shadow.status !== reference.status) {
      differences.push({ bib, field: 'status', shadow: shadow.status, official: reference.status });
      continue;
    }

    if (discipline === 'criterium'
      && ((shadow.lapsDown ?? 0) > 0 || (reference.lapsDown ?? 0) > 0 || reference.status === 'PULLED')) {
      if (reference.lapsDown === null) {
        lapsNotComparable.push(bib);
      } else if (shadow.lapsDown !== reference.lapsDown) {
        differences.push({ bib, field: 'lapsDown', shadow: shadow.lapsDown, official: reference.lapsDown });
      }
    }

    if (shadow.place !== reference.place) {
      if (reference.placeChangedAfterProtest) {
        explained.push({ bib, field: 'place', reason: 'protest' });
      } else if (reference.finish === 'bunch') {
        explained.push({ bib, field: 'place', reason: 'bunch-sprint' });
      } else {
        differences.push({ bib, field: 'place', shadow: shadow.place, official: reference.place });
      }
    }
    if (reference.status !== 'OK') continue;
    if (shadow.elapsedMs === null && shadow.unmeasuredPlacement) {
      explained.push({ bib, field: 'elapsedMs', reason: 'unmeasured' });
    } else if (discipline === 'road' && shadow.uncertainGroupTime) {
      explained.push({ bib, field: 'groupElapsedMs', reason: 'uncertain-group' });
    } else if (reference.finish === 'bunch') {
      const shadowGroupTime = shadow.groupElapsedMs ?? null;
      const officialGroupTime = reference.groupElapsedMs ?? null;
      if (shadowGroupTime === null || officialGroupTime === null) {
        timesNotComparable.push(bib);
      } else if (shadowGroupTime !== officialGroupTime && discipline === 'road' && shadow.nearGroupBoundary) {
        explained.push({ bib, field: 'groupElapsedMs', reason: 'close-group-gap' });
      } else if (shadowGroupTime !== officialGroupTime) {
        differences.push({ bib, field: 'groupElapsedMs', shadow: shadowGroupTime, official: officialGroupTime });
      }
    } else if (shadow.elapsedMs === null || reference.finish === null || reference.elapsedMs === null) {
      timesNotComparable.push(bib);
    } else if (Math.abs(shadow.elapsedMs - reference.elapsedMs) > 1_000) {
      differences.push({ bib, field: 'elapsedMs', shadow: shadow.elapsedMs, official: reference.elapsedMs });
    }
  }

  for (const row of [...snapshot.results].sort((left, right) => left.bib - right.bib)) {
    if (!officialByBib.has(row.bib)) {
      differences.push({ bib: row.bib, field: 'officialResult', shadow: row.status, official: null });
    }
  }

  const report = { counts, differences, explained, missingBibs, lapsNotComparable, timesNotComparable };
  if (differences.length) return { verdict: 'FAIL', ...report } as const;
  if (timesNotComparable.length) return { verdict: 'INCONCLUSIVE', reason: 'comparison-times', ...report } as const;
  return { verdict: 'PASS', ...report } as const;
}

export const compareFrozenCriterium = compareFrozenResults;
