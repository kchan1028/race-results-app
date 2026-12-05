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

function ruling(bib: number, kind: 'pulled' | 'dnf' | 'dns' | 'dq', pull: { lap?: number; order?: number } = {}) {
  return { entry_id: String(bib), kind, pull_lap: pull.lap ?? null, pull_order: pull.order ?? null };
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

test('flags a road gap within 300 ms of the one-second cutoff and ignores a gap 301 ms away', () => {
  const rows = computeRoadResults({
    roster: [entry(1), entry(2), entry(3), entry(4), entry(5)],
    crossings: [timed(4, 22_699), timed(1, 20_000), timed(5, 24_000), timed(3, 21_399), timed(2, 20_700)],
    rulings: [], gunTimeMs,
  });
  expect(rows.map(({ bib, place, groupElapsedMs, nearGroupBoundary }) => [bib, place, groupElapsedMs, nearGroupBoundary]))
    .toEqual([
      [1, 1, 20_000, false],
      [2, 2, 20_000, true],
      [3, 3, 20_000, false],
      [4, 4, 22_699, true],
      [5, 5, 24_000, false],
    ]);
});

test('a rider past the cutoff on their own wheel keeps the group’s time', () => {
  const rows = computeRoadResults({
    roster: [entry(1), entry(2), entry(3)],
    crossings: [timed(3, 12_400), timed(1, 10_000), timed(2, 11_500)],
    rulings: [], gunTimeMs, timeLimitPercent: 20,
  });
  expect(rows.map(({ bib, status, place, elapsedMs, groupElapsedMs }) => [bib, status, place, elapsedMs, groupElapsedMs]))
    .toEqual([
      [1, 'OK', 1, 10_000, 10_000],
      [2, 'OK', 2, 11_500, 11_500],
      [3, 'OK', 3, 12_400, 11_500],
    ]);
});

test('an uncertain group is not over the time limit while its time is unresolved @smoke', () => {
  const rows = computeRoadResults({
    roster: [entry(1), entry(6), entry(2, 'B'), entry(3), entry(8, 'B'), entry(5)],
    crossings: [
      timed(1, 10_000), timed(6, 10_500), timed(3, 15_000), timed(8, 15_200), timed(5, 17_000),
      { ...timed(2, 0), crossed_at_ms: null, insert_before_crossing_id: '3' },
    ],
    rulings: [], gunTimeMs, timeLimitPercent: 20,
  });
  expect(rows.map(({ bib, status, place, groupElapsedMs, gapMs, timeLimitPending }) =>
    [bib, status, place, groupElapsedMs, gapMs, timeLimitPending]))
    .toEqual([
      [1, 'OK', 1, 10_000, 0, false],
      [6, 'OK', 2, 10_000, 0, false],
      [2, 'OK', 1, null, null, true],
      [3, 'OK', 3, 15_000, 5_000, true],
      [8, 'OK', 2, 15_000, null, true],
      [5, 'OTL', null, 17_000, 7_000, false],
    ]);
  expect(rows.map(({ finishOrder }) => finishOrder)).toEqual([1, 2, 3, 4, 5, 6]);
});

test('the road finish time is the rider’s last crossing', () => {
  const crossings = [
    { ...timed(1, 10_000), crossing_id: '1-finish' },
    { ...timed(2, 10_400), crossing_id: '2-finish' },
    timed(99, 10_200),
    { bib: null, crossing_id: 'blank', crossed_at_ms: gunTimeMs + 10_100, captured_at_ms: gunTimeMs + 10_100, insert_before_crossing_id: null },
    timed(1, 5_000),
    timed(2, 6_000),
  ];
  const inputs = { roster: [entry(1), entry(2)], crossings, rulings: [], gunTimeMs };
  const rows = computeRoadResults(inputs);
  expect(computeRoadResults({ ...inputs, crossings: [...crossings].reverse() })).toEqual(rows);
  expect(rows.map(({ bib, finishOrder, elapsedMs, groupElapsedMs }) => [bib, finishOrder, elapsedMs, groupElapsedMs]))
    .toEqual([[1, 1, 10_000, 10_000], [2, 2, 10_400, 10_000]]);
});

test('pulled riders take the next category places and other non-finishers follow status order', () => {
  const rows = computeRoadResults({
    roster: [entry(1), entry(2), entry(3), entry(11), entry(12), entry(13), entry(14, 'B'), entry(4), entry(5), entry(6)],
    crossings: [
      timed(6, 1_000), timed(12, 2_000), timed(4, 10_050), timed(5, 10_100),
      timed(1, 10_000), timed(2, 10_400), timed(3, 15_000),
    ],
    rulings: [
      ruling(11, 'pulled', { lap: 4, order: 2 }),
      ruling(12, 'pulled', { lap: 4, order: 1 }),
      ruling(13, 'pulled', { lap: 2, order: 1 }),
      ruling(14, 'pulled', { lap: 4, order: 1 }),
      ruling(4, 'dnf'), ruling(5, 'dns'), ruling(6, 'dq'),
    ],
    gunTimeMs, timeLimitPercent: 20,
  });
  expect(rows.map(({ bib, status, place, finishOrder }) => [bib, status, place, finishOrder]))
    .toEqual([
      [1, 'OK', 1, 1],
      [2, 'OK', 2, 2],
      [12, 'PULLED', 3, null],
      [14, 'PULLED', 1, null],
      [11, 'PULLED', 4, null],
      [13, 'PULLED', 5, null],
      [3, 'OTL', null, 3],
      [4, 'DNF', null, null],
      [5, 'DNS', null, null],
      [6, 'DQ', null, null],
    ]);
  expect(rows[0]).toMatchObject({ elapsedMs: 10_000, groupElapsedMs: 10_000 });
});

test('a road result rejects a bad gun time, time limit, or finish before the gun', () => {
  const base = { roster: [entry(1)], crossings: [timed(1, 1_000)], rulings: [], gunTimeMs };
  expect(() => computeRoadResults({ ...base, gunTimeMs: -1 })).toThrow(RangeError);
  expect(() => computeRoadResults({ ...base, gunTimeMs: 1.5 })).toThrow(/gun time/);
  expect(() => computeRoadResults({ ...base, timeLimitPercent: 0 })).toThrow(/positive percentage/);
  expect(() => computeRoadResults({ ...base, timeLimitPercent: Number.POSITIVE_INFINITY })).toThrow(/positive percentage/);
  expect(() => computeRoadResults({ ...base, crossings: [timed(1, -1)] })).toThrow(/before the gun/);
});
