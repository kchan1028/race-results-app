// @covers src/shared/engine/road-results.ts
import { expect, test } from '@playwright/test';
import { computeRoadResults } from '../../src/shared/engine/road-results';
import { syntheticRaces } from '../fixtures/synthetic-races.mjs';

const gunTimeMs = 10_000;

function timed(bib: number, elapsedMs: number) {
  return {
    bib, crossing_id: String(bib), crossed_at_ms: gunTimeMs + elapsedMs,
    captured_at_ms: gunTimeMs + elapsedMs, insert_before_crossing_id: null,
  };
}

function entry(bib: number, category = 'A') {
  return { bib, entry_id: String(bib), category_id: category };
}

test('a road group breaks at exactly 1,000 ms between adjacent measured finishers @smoke', () => {
  const rows = computeRoadResults({
    roster: [entry(1), entry(2, 'B'), entry(3), entry(4), entry(5)],
    crossings: [timed(4, 13_000), timed(3, 11_999), timed(1, 10_000), timed(2, 10_999), timed(5, 13_200)],
    rulings: [], gunTimeMs,
  });
  expect(rows.map(({ bib, place, groupElapsedMs, gapMs }) => [bib, place, groupElapsedMs, gapMs]))
    .toEqual([[1, 1, 10_000, 0], [2, 1, 10_000, 0], [3, 2, 11_999, 1_999], [4, 3, 13_000, 3_000], [5, 4, 13_000, 3_000]]);
  expect(rows.map(({ nearGroupBoundary }) => nearGroupBoundary)).toEqual([false, true, true, true, false]);
});

test('an unmeasured placement keeps its order and makes the following group time uncertain', () => {
  const rows = computeRoadResults({
    roster: [entry(1), entry(2), entry(3), entry(4), entry(5)],
    crossings: [
      timed(1, 10_000), timed(3, 11_500), timed(4, 11_700), timed(5, 13_200),
      { ...timed(2, 11_500), crossed_at_ms: null, insert_before_crossing_id: '3' },
    ],
    rulings: [], gunTimeMs,
  });
  expect(rows.map(({ bib, place, groupElapsedMs, uncertainGroupTime }) => [bib, place, groupElapsedMs, uncertainGroupTime]))
    .toEqual([[1, 1, 10_000, false], [2, 2, null, true], [3, 3, 11_500, true], [4, 4, 11_500, true], [5, 5, 13_200, false]]);
});

test('an optional road time limit uses the winner’s time and keeps official rulings', () => {
  const rows = computeRoadResults({
    roster: [entry(1), entry(2), entry(3), entry(4), entry(5)],
    crossings: [timed(1, 10_000), timed(2, 12_000), timed(5, 14_000), timed(3, 14_300)],
    rulings: [{ entry_id: '4', kind: 'dns', pull_lap: null, pull_order: null }],
    gunTimeMs, timeLimitPercent: 20,
  });
  expect(rows.map(({ bib, status, place }) => [bib, status, place]))
    .toEqual([[1, 'OK', 1], [2, 'OK', 2], [5, 'OTL', null], [3, 'OTL', null], [4, 'DNS', null]]);
  expect(rows.some(({ timeLimitPending }) => timeLimitPending)).toBe(false);
});

test('the road fixture scores deterministically by category and keeps a same-time bunch', () => {
  const [race] = syntheticRaces;
  if (!("finishCrossingOrderPrefix" in race.expected)) throw new Error("Expected the road fixture");
  const roster = race.entries.map(({ bib, category }) => entry(bib, category));
  const crossings = race.crossings.map(({ bib, id, timestampMs }) => ({
    ...timed(bib, 0), crossing_id: id, crossed_at_ms: timestampMs, captured_at_ms: timestampMs,
  }));
  const rulings = race.entries.flatMap(({ bib, status }) =>
    status === 'DNF' || status === 'DNS'
      ? [{ entry_id: String(bib), kind: status === 'DNF' ? 'dnf' as const : 'dns' as const, pull_lap: null, pull_order: null }]
      : [],
  );
  const inputs = { roster, crossings, rulings, gunTimeMs: race.gunTimeMs };
  const rows = computeRoadResults(inputs);
  expect(computeRoadResults({ ...inputs, crossings: [...crossings].reverse() })).toEqual(rows);
  expect(rows.slice(0, 5).map(({ bib }) => bib)).toEqual(race.expected.finishCrossingOrderPrefix);
  expect(rows.filter(({ status }) => status === 'OK').map(({ finishOrder }) => finishOrder))
    .toEqual(Array.from({ length: 34 }, (_, index) => index + 1));
  expect(rows.filter(({ place }) => place === 1).map(({ bib }) => bib)).toEqual([101, 102]);
  expect(new Set(rows.filter(({ bib }) => bib === 101 || bib === 103).map(({ groupElapsedMs }) => groupElapsedMs)).size).toBe(1);
  expect(rows.slice(-2).map(({ bib, status }) => [bib, status])).toEqual([[135, 'DNF'], [136, 'DNS']]);
});

test('an unmeasured winner leaves the automatic time limit unresolved', () => {
  const rows = computeRoadResults({
    roster: [entry(1), entry(2), entry(3)],
    crossings: [
      { ...timed(1, 10_000), crossed_at_ms: null, insert_before_crossing_id: '2' },
      timed(2, 10_000), timed(3, 15_000),
    ],
    rulings: [], gunTimeMs, timeLimitPercent: 20,
  });
  expect(rows.map(({ status, timeLimitPending }) => [status, timeLimitPending]))
    .toEqual([['OK', true], ['OK', true], ['OK', true]]);
});
