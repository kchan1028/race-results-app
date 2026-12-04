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
