// @covers src/shared/diff/criterium-comparison.ts
import { expect, test } from '@playwright/test';
import { compareFrozenCriterium } from '../../src/shared/diff/criterium-comparison';

test('a ready frozen criterium that matches official results passes @smoke', () => {
  const results = Array.from({ length: 4 }, (_, index) => ({
    bib: 101 + index, status: 'OK' as const, place: index + 1, lapsDown: 0, elapsedMs: 4_000 + index * 200,
  }));
  const report = compareFrozenCriterium({
    preselected: true,
    snapshot: {
      snapshotSeq: 4, createdAfterOfficialLoad: false, lapConfirmation: 'current', crossingsToFix: 0,
      deviceEvidence: [{ status: 'matched' }], capturedFinishRows: 4,
      capturedFinisherBibs: results.map(({ bib }) => bib), unresolvedSprintRows: 0, unmeasuredRows: 0, results,
    },
    official: results.map((row) => ({ ...row, finish: 'solo' })),
  });
  expect(report).toEqual({
    verdict: 'PASS',
    counts: { officialFinishers: 4, capturedFinishers: 4, capturedFinishRows: 4, uncertainRows: 0 },
    differences: [], explained: [], missingBibs: [], lapsNotComparable: [], timesNotComparable: [],
  });
});

const noDisagreement = {
  differences: [],
  explained: [],
  missingBibs: [],
  lapsNotComparable: [],
  timesNotComparable: [],
};

function counts(
  officialFinishers: number,
  capturedFinishers: number,
  capturedFinishRows: number,
  uncertainRows = 0,
) {
  return { officialFinishers, capturedFinishers, capturedFinishRows, uncertainRows };
}

function wave(count: number) {
  const results = Array.from({ length: count }, (_, index) => ({
    bib: 101 + index,
    status: 'OK' as const,
    place: index + 1,
    lapsDown: 0,
    elapsedMs: 4_000 + index * 200,
  }));
  return {
    preselected: true,
    snapshot: {
      snapshotSeq: count,
      createdAfterOfficialLoad: false,
      lapConfirmation: 'current' as const,
      crossingsToFix: 0,
      deviceEvidence: [{ status: 'matched' }],
      capturedFinishRows: count,
      capturedFinisherBibs: results.map(({ bib }) => bib),
      unresolvedSprintRows: 0,
      unmeasuredRows: 0,
      results,
    },
    official: results.map((row) => ({ ...row, finish: 'solo' as const })),
  };
}

test('an unready frozen criterium is refused before results are compared', () => {
  const input = wave(4);
  const refused = { verdict: 'REFUSED', reason: 'wave-not-ready' } as const;
  expect(compareFrozenCriterium({ ...input, preselected: false })).toEqual(refused);
  expect(compareFrozenCriterium({ ...input, snapshot: null, official: [] })).toEqual(refused);
  expect(compareFrozenCriterium({
    ...input,
    snapshot: { ...input.snapshot, createdAfterOfficialLoad: true },
  })).toEqual(refused);
  expect(compareFrozenCriterium({
    ...input,
    snapshot: { ...input.snapshot, lapConfirmation: 'stale' },
  })).toEqual(refused);
  expect(compareFrozenCriterium({
    ...input,
    snapshot: { ...input.snapshot, lapConfirmation: 'missing' },
  })).toEqual(refused);
  expect(compareFrozenCriterium({
    ...input,
    snapshot: { ...input.snapshot, crossingsToFix: 1 },
  })).toEqual(refused);
});

test('duplicate bibs or an empty official list are refused', () => {
  const input = wave(2);
  const refused = { verdict: 'REFUSED', reason: 'invalid-result-rows' } as const;
  expect(compareFrozenCriterium({
    ...input,
    snapshot: { ...input.snapshot, deviceEvidence: [] },
    official: [],
  })).toEqual(refused);
  expect(compareFrozenCriterium({
    ...input,
    official: [input.official[0], { ...input.official[0] }],
  })).toEqual(refused);
  expect(compareFrozenCriterium({
    ...input,
    snapshot: {
      ...input.snapshot,
      results: [input.snapshot.results[0], { ...input.snapshot.results[0] }],
    },
  })).toEqual(refused);
});

test('missing or unmatched device evidence stays unverified @smoke', () => {
  const input = wave(4);
  const unverified = { verdict: 'UNVERIFIED', reason: 'device-evidence' } as const;
  expect(compareFrozenCriterium({
    ...input,
    snapshot: { ...input.snapshot, deviceEvidence: [], capturedFinishRows: 0 },
    official: input.official.map((row) => ({ ...row, status: 'DNF' as const })),
  })).toEqual(unverified);
  expect(compareFrozenCriterium({
    ...input,
    snapshot: { ...input.snapshot, deviceEvidence: [{ status: 'matched' }, { status: 'missing' }] },
  })).toEqual(unverified);
});

test('captured finishers must reach 90% and uncertain rows must stay under 10% @smoke', () => {
  const input = wave(10);
  const dropped = input.snapshot.capturedFinisherBibs.slice(0, 9);
  const atFloor = compareFrozenCriterium({
    ...input,
    snapshot: { ...input.snapshot, capturedFinisherBibs: dropped },
  });
  expect(atFloor).toEqual({
    verdict: 'PASS',
    counts: counts(10, 9, 10),
    ...noDisagreement,
  });

  const absent = input.snapshot.results.slice(0, 9);
  expect(compareFrozenCriterium({
    ...input,
    snapshot: { ...input.snapshot, capturedFinisherBibs: dropped, results: absent },
  })).toEqual({
    verdict: 'PASS',
    counts: counts(10, 9, 10),
    ...noDisagreement,
    missingBibs: [110],
  });

  expect(compareFrozenCriterium({
    ...input,
    snapshot: { ...input.snapshot, capturedFinisherBibs: dropped.slice(0, 8) },
  })).toEqual({
    verdict: 'INCONCLUSIVE',
    reason: 'finish-coverage',
    counts: counts(10, 8, 10),
  });

  expect(compareFrozenCriterium({
    ...input,
    snapshot: { ...input.snapshot, capturedFinishRows: 0 },
  })).toEqual({
    verdict: 'INCONCLUSIVE',
    reason: 'finish-coverage',
    counts: counts(10, 10, 0),
  });

  const nonFinishers = input.snapshot.results.map((row) => ({
    ...row, status: 'DNF' as const, place: null, elapsedMs: null,
  }));
  expect(compareFrozenCriterium({
    ...input,
    snapshot: { ...input.snapshot, results: nonFinishers },
    official: nonFinishers.map((row) => ({ ...row, finish: null })),
  })).toEqual({
    verdict: 'INCONCLUSIVE',
    reason: 'finish-coverage',
    counts: counts(0, 0, 10),
  });

  expect(compareFrozenCriterium({
    ...input,
    snapshot: { ...input.snapshot, unresolvedSprintRows: 1 },
  })).toEqual({
    verdict: 'INCONCLUSIVE',
    reason: 'finish-coverage',
    counts: counts(10, 10, 10, 1),
  });

  expect(compareFrozenCriterium({
    ...input,
    snapshot: { ...input.snapshot, capturedFinishRows: 11, unresolvedSprintRows: 1 },
  })).toEqual({
    verdict: 'PASS',
    counts: counts(10, 10, 11, 1),
    ...noDisagreement,
  });

  const placed = input.snapshot.results.map((row) => row.bib === 101
    ? { ...row, elapsedMs: null, unmeasuredPlacement: true }
    : row);
  expect(compareFrozenCriterium({
    ...input,
    snapshot: { ...input.snapshot, results: placed, unmeasuredRows: 0 },
  })).toEqual({
    verdict: 'INCONCLUSIVE',
    reason: 'finish-coverage',
    counts: counts(10, 10, 10, 1),
  });
  expect(compareFrozenCriterium({
    ...input,
    snapshot: { ...input.snapshot, results: placed, unmeasuredRows: 2, capturedFinishRows: 30 },
  })).toEqual({
    verdict: 'PASS',
    counts: counts(10, 10, 30, 2),
    ...noDisagreement,
    explained: [{ bib: 101, field: 'elapsedMs', reason: 'unmeasured' }],
  });
});

test('solo times within one second pass and a larger gap fails @smoke', () => {
  const input = wave(4);
  const shiftOfficial = (delta: number) => compareFrozenCriterium({
    ...input,
    official: input.official.map((row) => row.bib === 101
      ? { ...row, elapsedMs: row.elapsedMs + delta }
      : row),
  });
  const passed = {
    verdict: 'PASS',
    counts: counts(4, 4, 4),
    ...noDisagreement,
  };
  expect(shiftOfficial(1_000)).toEqual(passed);
  expect(shiftOfficial(-1_000)).toEqual(passed);
  expect(shiftOfficial(1_001)).toEqual({
    verdict: 'FAIL',
    counts: counts(4, 4, 4),
    ...noDisagreement,
    differences: [{ bib: 101, field: 'elapsedMs', shadow: 4_000, official: 5_001 }],
  });
});

test('unmeasured finishes, bunch sprints and protests are explained and the wave can still pass', () => {
  const input = wave(12);
  const results = input.snapshot.results.map((row) => {
    if (row.bib === 102) return { ...row, elapsedMs: null, unmeasuredPlacement: true };
    if (row.bib === 103) return { ...row, groupElapsedMs: 4_400 };
    if (row.bib === 104) return { ...row, groupElapsedMs: 4_600 };
    if (row.bib === 105) return { ...row, lapsDown: 1 };
    if (row.bib === 107) return { ...row, groupElapsedMs: row.elapsedMs };
    if (row.bib === 108) return { ...row, lapsDown: null };
    return row;
  });
  const official = input.official.map((row) => {
    if (row.bib === 103) return { ...row, finish: 'bunch' as const, groupElapsedMs: 4_400, place: row.place + 1 };
    if (row.bib === 104) {
      return {
        ...row,
        finish: 'bunch' as const,
        groupElapsedMs: 4_600,
        place: row.place + 1,
        placeChangedAfterProtest: true,
      };
    }
    if (row.bib === 105) return { ...row, lapsDown: null };
    if (row.bib === 106) return { ...row, placeChangedAfterProtest: true };
    if (row.bib === 107) return { ...row, finish: 'bunch' as const, groupElapsedMs: row.elapsedMs };
    return row;
  });
  expect(compareFrozenCriterium({
    ...input,
    snapshot: { ...input.snapshot, results, unmeasuredRows: 1 },
    official,
  })).toEqual({
    verdict: 'PASS',
    counts: counts(12, 12, 12, 1),
    ...noDisagreement,
    explained: [
      { bib: 102, field: 'elapsedMs', reason: 'unmeasured' },
      { bib: 103, field: 'place', reason: 'bunch-sprint' },
      { bib: 104, field: 'place', reason: 'protest' },
    ],
    lapsNotComparable: [105],
  });
});

test('a bunch compares group time exactly and a solo finish without a time stays inconclusive', () => {
  const input = wave(4);
  const fieldCounts = counts(4, 4, 4);
  const inconclusive = {
    verdict: 'INCONCLUSIVE',
    reason: 'comparison-times',
    counts: fieldCounts,
    ...noDisagreement,
    timesNotComparable: [101],
  };
  expect(compareFrozenCriterium({
    ...input,
    official: input.official.map((row) => row.bib === 101 ? { ...row, finish: 'bunch' as const } : row),
  })).toEqual(inconclusive);
  expect(compareFrozenCriterium({
    ...input,
    official: input.official.map((row) => row.bib === 101
      ? { ...row, finish: 'bunch' as const, groupElapsedMs: 4_000 }
      : row),
  })).toEqual(inconclusive);
  expect(compareFrozenCriterium({
    ...input,
    snapshot: {
      ...input.snapshot,
      results: input.snapshot.results.map((row) => row.bib === 101 ? { ...row, groupElapsedMs: 4_000 } : row),
    },
    official: input.official.map((row) => row.bib === 101
      ? { ...row, finish: 'bunch' as const, groupElapsedMs: 4_001 }
      : row),
  })).toEqual({
    verdict: 'FAIL',
    counts: fieldCounts,
    ...noDisagreement,
    differences: [{ bib: 101, field: 'groupElapsedMs', shadow: 4_000, official: 4_001 }],
  });
  expect(compareFrozenCriterium({
    ...input,
    snapshot: {
      ...input.snapshot,
      results: input.snapshot.results.map((row) => row.bib === 101 ? { ...row, groupElapsedMs: 5_000 } : row),
    },
    official: input.official.map((row) => row.bib === 101
      ? { ...row, finish: 'bunch' as const, groupElapsedMs: 5_000, elapsedMs: 99_000 }
      : row),
  })).toEqual({
    verdict: 'PASS',
    counts: fieldCounts,
    ...noDisagreement,
  });
  expect(compareFrozenCriterium({
    ...input,
    official: input.official.map((row) => row.bib === 102 ? { ...row, elapsedMs: null } : row),
  })).toEqual({
    ...inconclusive,
    timesNotComparable: [102],
  });
  expect(compareFrozenCriterium({
    ...input,
    official: input.official.map((row) => row.bib === 102 ? { ...row, finish: null } : row),
  })).toEqual({
    ...inconclusive,
    timesNotComparable: [102],
  });
  expect(compareFrozenCriterium({
    ...input,
    snapshot: {
      ...input.snapshot,
      results: input.snapshot.results.map((row) => row.bib === 103 ? { ...row, elapsedMs: null } : row),
    },
  })).toEqual({
    ...inconclusive,
    timesNotComparable: [103],
  });
});

test('a pulled rider with no official lap count can pass, and non-finisher clocks are ignored', () => {
  const input = wave(4);
  const pulled = compareFrozenCriterium({
    ...input,
    snapshot: {
      ...input.snapshot,
      results: input.snapshot.results.map((row) => row.bib === 101
        ? { ...row, status: 'PULLED' as const, place: null, lapsDown: 1, elapsedMs: 4_000 }
        : row),
    },
    official: input.official.map((row) => row.bib === 101
      ? { ...row, status: 'PULLED' as const, place: null, lapsDown: null, elapsedMs: 9_999, finish: null }
      : row),
  });
  expect(pulled).toEqual({
    verdict: 'PASS',
    counts: counts(3, 3, 4),
    ...noDisagreement,
    lapsNotComparable: [101],
  });

  const dnf = compareFrozenCriterium({
    ...input,
    snapshot: {
      ...input.snapshot,
      results: input.snapshot.results.map((row) => row.bib === 101
        ? { ...row, status: 'DNF' as const, place: null, elapsedMs: 4_000 }
        : row),
    },
    official: input.official.map((row) => row.bib === 101
      ? { ...row, status: 'DNF' as const, place: null, elapsedMs: 1, finish: null }
      : row),
  });
  expect(dnf).toEqual({
    verdict: 'PASS',
    counts: counts(3, 3, 4),
    ...noDisagreement,
  });
});

test('status, place, laps and riders missing from the official result fail the comparison', () => {
  const input = wave(4);
  const report = compareFrozenCriterium({
    preselected: true,
    snapshot: {
      ...input.snapshot,
      capturedFinishRows: 3,
      capturedFinisherBibs: [102, 103, 104],
      results: [
        { bib: 101, status: 'OK' as const, place: 1, lapsDown: 0, elapsedMs: 4_000 },
        { bib: 102, status: 'OK' as const, place: 2, lapsDown: 1, elapsedMs: 4_200 },
        { bib: 103, status: 'OK' as const, place: 3, lapsDown: 0, elapsedMs: 4_400 },
        { bib: 105, status: 'PULLED' as const, place: null, lapsDown: 2, elapsedMs: null },
        { bib: 99, status: 'OK' as const, place: 1, lapsDown: 0, elapsedMs: 3_000 },
      ],
    },
    official: [
      { bib: 104, status: 'OK' as const, place: 4, lapsDown: 0, elapsedMs: 4_600, finish: 'solo' as const },
      { bib: 101, status: 'DNF' as const, place: 9, lapsDown: 0, elapsedMs: 1, finish: 'solo' as const },
      { bib: 102, status: 'OK' as const, place: 2, lapsDown: 3, elapsedMs: 4_200, finish: 'solo' as const },
      { bib: 106, status: 'DNS' as const, place: null, lapsDown: 0, elapsedMs: null, finish: null },
      { bib: 103, status: 'OK' as const, place: 8, lapsDown: 0, elapsedMs: 4_400, finish: 'solo' as const },
    ],
  });
  expect(report).toEqual({
    verdict: 'FAIL',
    counts: counts(3, 3, 3),
    differences: [
      { bib: 101, field: 'status', shadow: 'OK', official: 'DNF' },
      { bib: 102, field: 'lapsDown', shadow: 1, official: 3 },
      { bib: 103, field: 'place', shadow: 3, official: 8 },
      { bib: 106, field: 'status', shadow: null, official: 'DNS' },
      { bib: 99, field: 'officialResult', shadow: 'OK', official: null },
      { bib: 105, field: 'officialResult', shadow: 'PULLED', official: null },
    ],
    explained: [],
    missingBibs: [104, 106],
    lapsNotComparable: [],
    timesNotComparable: [],
  });
});
