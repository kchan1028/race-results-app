// @covers src/shared/engine/criterium-results.ts
import { expect, test } from '@playwright/test';
import { computeCriteriumResults, scoringCrossingsInDeviceWindows } from '../../src/shared/engine/criterium-results';

const wave = 'fixture-criterium';
const gun = 1_000;

function crossing(id: string, bib: number, at: number | null, anchor: string | null = null) {
  return {
    race_id: wave, crossing_id: id, version: 1, bib, crossed_at_ms: at,
    captured_at_ms: at ?? 9_000, device_id: 'primary', clock_offset_ms: 0,
    state: 'accepted', deleted: false, unresolved_sprint: false, insert_before_crossing_id: anchor,
  };
}

test('frozen criterium inputs produce places and preserve an unmeasured finish', () => {
  const roster = [101, 102, 103, 137, 138, 139, 140, 141].map((bib) => ({
    entry_id: String(bib), bib, category_id: 'A',
  }));
  const crossings = [
    crossing('101', 101, 4_000), crossing('102', 102, null, '103'),
    crossing('103', 103, 4_100), crossing('137', 137, 3_900),
  ];
  const rulings = [
    { entry_id: '137', kind: 'laps_down' as const, laps_down: 1, pull_lap: null, pull_order: null },
    { entry_id: '138', kind: 'pulled' as const, laps_down: null, pull_lap: 16, pull_order: 2 },
    { entry_id: '139', kind: 'pulled' as const, laps_down: null, pull_lap: 16, pull_order: 1 },
    { entry_id: '140', kind: 'dns' as const, laps_down: null, pull_lap: null, pull_order: null },
  ];
  const input = { roster, crossings, rulings, lapCount: 24, gunTimeMs: gun };
  const results = computeCriteriumResults(input);
  expect(results.map(({ bib, place }) => [bib, place]))
    .toEqual([[101, 1], [102, 2], [103, 3], [137, 4], [139, 5], [138, 6], [140, null]]);
  expect(results[1]).toMatchObject({ status: 'OK', elapsedMs: null });
  expect(results[3]).toMatchObject({ lapsDown: 1, elapsedMs: 2_900 });
  expect(results[4]).toMatchObject({ status: 'PULLED', lapsDown: 8 });
  expect(computeCriteriumResults({ ...input, crossings: [...crossings].reverse() })).toEqual(results);
});

test('device handoff uses corrected milliseconds and drops placements outside the active window', () => {
  const versions = [
    { ...crossing('101', 101, 3_100), clock_offset_ms: 100 },
    { ...crossing('103', 103, 3_100), device_id: 'replacement', clock_offset_ms: 100 },
    crossing('102', 102, null, '101'),
  ];
  const devices = [
    { device_id: 'primary', active_from_ms: gun, active_to_ms: 3_000 },
    { device_id: 'replacement', active_from_ms: 3_000, active_to_ms: null },
  ];
  expect(scoringCrossingsInDeviceWindows(wave, versions, devices))
    .toMatchObject([{ bib: 103, crossed_at_ms: 3_000 }]);
});
