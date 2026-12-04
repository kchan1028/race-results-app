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

test('frozen criterium inputs produce places and preserve an unmeasured finish @smoke', () => {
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

test('device handoff uses corrected milliseconds and drops placements outside the active window @smoke', () => {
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

function entry(bib: number, category_id: string) {
  return { entry_id: String(bib), bib, category_id };
}

function ruling(
  bib: number,
  kind: 'clear' | 'laps_down' | 'free_lap' | 'pulled' | 'dns' | 'dnf' | 'dq' | 'otl',
  extra: { laps_down?: number; pull_lap?: number; pull_order?: number } = {},
) {
  return {
    entry_id: String(bib),
    kind,
    laps_down: extra.laps_down ?? null,
    pull_lap: extra.pull_lap ?? null,
    pull_order: extra.pull_order ?? null,
  };
}

test('categories place separately, a free lap stays on the lead lap, and non-finishers follow status order', () => {
  const roster = [
    entry(1, 'A'), entry(13, 'A'), entry(14, 'A'), entry(2, 'A'), entry(12, 'A'), entry(11, 'A'),
    entry(3, 'A'), entry(4, 'A'), entry(5, 'A'), entry(6, 'A'), entry(99, 'A'),
    entry(7, 'B'), entry(8, 'B'), entry(9, 'B'),
    entry(10, 'C'),
  ];
  const crossings = [
    crossing('14', 14, 4_900),
    crossing('1', 1, 5_000),
    crossing('7', 7, 5_100),
    crossing('13', 13, 5_200),
    crossing('5', 5, 5_300),
  ];
  const rulings = [
    ruling(14, 'laps_down', { laps_down: 1 }),
    ruling(13, 'free_lap'),
    ruling(2, 'pulled', { pull_lap: 10, pull_order: 1 }),
    ruling(12, 'pulled', { pull_lap: 12, pull_order: 1 }),
    ruling(11, 'pulled', { pull_lap: 12, pull_order: 2 }),
    ruling(3, 'otl'),
    ruling(4, 'dnf'),
    ruling(5, 'dns'),
    ruling(6, 'dq'),
    ruling(8, 'pulled', { pull_lap: 20, pull_order: 1 }),
    ruling(9, 'pulled', { pull_lap: 18, pull_order: 1 }),
    ruling(10, 'pulled', { pull_lap: 5, pull_order: 1 }),
  ];

  expect(computeCriteriumResults({ roster, crossings, rulings, lapCount: 24, gunTimeMs: gun })).toEqual([
    { bib: 1, categoryId: 'A', lapsDown: 0, finishOrder: 2, elapsedMs: 4_000, status: 'OK', place: 1 },
    { bib: 7, categoryId: 'B', lapsDown: 0, finishOrder: 3, elapsedMs: 4_100, status: 'OK', place: 1 },
    { bib: 13, categoryId: 'A', lapsDown: 0, finishOrder: 4, elapsedMs: 4_200, status: 'OK', place: 2 },
    { bib: 14, categoryId: 'A', lapsDown: 1, finishOrder: 1, elapsedMs: 3_900, status: 'OK', place: 3 },
    { bib: 8, categoryId: 'B', place: 2, status: 'PULLED', lapsDown: 4, finishOrder: null, elapsedMs: null },
    { bib: 9, categoryId: 'B', place: 3, status: 'PULLED', lapsDown: 6, finishOrder: null, elapsedMs: null },
    { bib: 12, categoryId: 'A', place: 4, status: 'PULLED', lapsDown: 12, finishOrder: null, elapsedMs: null },
    { bib: 11, categoryId: 'A', place: 5, status: 'PULLED', lapsDown: 12, finishOrder: null, elapsedMs: null },
    { bib: 2, categoryId: 'A', place: 6, status: 'PULLED', lapsDown: 14, finishOrder: null, elapsedMs: null },
    { bib: 10, categoryId: 'C', place: 1, status: 'PULLED', lapsDown: 19, finishOrder: null, elapsedMs: null },
    { bib: 3, categoryId: 'A', place: null, status: 'OTL', lapsDown: null, finishOrder: null, elapsedMs: null },
    { bib: 4, categoryId: 'A', place: null, status: 'DNF', lapsDown: null, finishOrder: null, elapsedMs: null },
    { bib: 5, categoryId: 'A', place: null, status: 'DNS', lapsDown: null, finishOrder: null, elapsedMs: null },
    { bib: 6, categoryId: 'A', place: null, status: 'DQ', lapsDown: null, finishOrder: null, elapsedMs: null },
  ]);
});

test('a rider time is the last accepted crossing, including a finish on the gun', () => {
  const roster = [entry(1, 'A'), entry(2, 'A')];
  const crossings = [
    crossing('early', 1, 4_000),
    crossing('middle', 2, 5_000),
    crossing('late', 1, 8_000),
  ];

  expect(computeCriteriumResults({
    roster, crossings, rulings: [], lapCount: 24, gunTimeMs: gun,
  })).toEqual([
    { bib: 2, categoryId: 'A', lapsDown: 0, finishOrder: 2, elapsedMs: 4_000, status: 'OK', place: 1 },
    { bib: 1, categoryId: 'A', lapsDown: 0, finishOrder: 3, elapsedMs: 7_000, status: 'OK', place: 2 },
  ]);
  expect(computeCriteriumResults({
    roster: [entry(1, 'A')],
    crossings: [crossing('gun', 1, gun)],
    rulings: [],
    lapCount: 1,
    gunTimeMs: gun,
  })).toMatchObject([{ bib: 1, elapsedMs: 0, place: 1, lapsDown: 0 }]);
});

test('a pull on the final lap is placed with no lap deficit', () => {
  expect(computeCriteriumResults({
    roster: [entry(1, 'A'), entry(2, 'A')],
    crossings: [crossing('1', 1, 5_000)],
    rulings: [ruling(2, 'pulled', { pull_lap: 24, pull_order: 1 })],
    lapCount: 24,
    gunTimeMs: gun,
  })).toMatchObject([
    { bib: 1, place: 1, status: 'OK', lapsDown: 0 },
    { bib: 2, place: 2, status: 'PULLED', lapsDown: 0 },
  ]);
});

test('rejects a missing lap count or gun, a pull without a lap and order, and a finisher outside the wave', () => {
  const base = {
    roster: [entry(1, 'A')],
    crossings: [crossing('1', 1, 5_000)],
    rulings: [] as ReturnType<typeof ruling>[],
    lapCount: 24,
    gunTimeMs: gun,
  };

  expect(() => computeCriteriumResults({ ...base, lapCount: 0 })).toThrow(RangeError);
  expect(() => computeCriteriumResults({ ...base, lapCount: 1.5 })).toThrow(/lap count and gun time/);
  expect(() => computeCriteriumResults({ ...base, gunTimeMs: -1 })).toThrow(/lap count and gun time/);
  expect(() => computeCriteriumResults({
    ...base,
    rulings: [ruling(1, 'pulled', { pull_order: 1 })],
  })).toThrow(/valid lap and pull order/);
  expect(() => computeCriteriumResults({
    ...base,
    rulings: [ruling(1, 'pulled', { pull_lap: 25, pull_order: 1 })],
  })).toThrow(/valid lap and pull order/);
  expect(() => computeCriteriumResults({
    ...base,
    rulings: [ruling(1, 'pulled', { pull_lap: 10 })],
  })).toThrow(/valid lap and pull order/);
  expect(() => computeCriteriumResults({
    ...base,
    rulings: [ruling(1, 'laps_down', { laps_down: 24 })],
  })).toThrow(/wave lap count or finish before the gun/);
  expect(() => computeCriteriumResults({
    ...base,
    crossings: [crossing('1', 1, gun - 1)],
  })).toThrow(/wave lap count or finish before the gun/);
});

test('device windows keep the handoff boundary and leave a deleted placement anchor visible', () => {
  const versions = [
    crossing('start', 1, gun),
    crossing('early', 2, gun - 1),
    { ...crossing('stray', 3, 2_000), device_id: 'spare-phone' },
    { ...crossing('shifted', 4, 2_900), device_id: 'replacement', clock_offset_ms: -100 },
    { ...crossing('video', 5, null, 'start'), device_id: 'retired', captured_at_ms: 8_000 },
    { ...crossing('stale-video', 6, null, 'removed'), captured_at_ms: 8_100 },
    crossing('removed', 7, 2_500),
    { ...crossing('removed', 7, 2_500), version: 2, deleted: true },
    crossing('rejected', 8, 2_200),
    { ...crossing('rejected', 8, 2_200), version: 2, state: 'rejected' },
    { ...crossing('other', 9, 2_200), race_id: 'other-wave' },
    { ...crossing('late', 10, 4_000), device_id: 'replacement' },
    crossing('edge', 11, 3_000),
  ];
  const devices = [
    { device_id: 'primary', active_from_ms: gun, active_to_ms: 3_000 },
    { device_id: 'replacement', active_from_ms: 3_000, active_to_ms: null },
  ];
  const crossings = scoringCrossingsInDeviceWindows(wave, versions, devices);

  expect(crossings).toMatchObject([
    { crossing_id: 'late', bib: 10, crossed_at_ms: 4_000 },
    { crossing_id: 'shifted', bib: 4, crossed_at_ms: 3_000 },
    { crossing_id: 'stale-video', bib: 6, crossed_at_ms: null, insert_before_crossing_id: 'removed' },
    { crossing_id: 'start', bib: 1, crossed_at_ms: gun },
    { crossing_id: 'video', bib: 5, crossed_at_ms: null, insert_before_crossing_id: 'start' },
  ]);
  expect(() => computeCriteriumResults({
    roster: [entry(1, 'A')],
    crossings,
    rulings: [],
    lapCount: 24,
    gunTimeMs: gun,
  })).toThrow(/placement anchor/);
});

test('places use the corrected crossing inside the device window @smoke', () => {
  const versions = [
    { ...crossing('primary-tap', 1, 2_800), clock_offset_ms: -300 },
    { ...crossing('replacement-tap', 1, 3_600), device_id: 'replacement', clock_offset_ms: 100 },
    crossing('video-on-old', 2, null, 'primary-tap'),
    crossing('leader', 3, 2_000),
  ];
  const devices = [
    { device_id: 'primary', active_from_ms: gun, active_to_ms: 3_000 },
    { device_id: 'replacement', active_from_ms: 3_000, active_to_ms: null },
  ];
  const roster = [entry(1, 'A'), entry(2, 'A'), entry(3, 'A')];
  const results = [
    { bib: 3, categoryId: 'A', lapsDown: 0, finishOrder: 1, elapsedMs: 1_000, status: 'OK', place: 1 },
    { bib: 1, categoryId: 'A', lapsDown: 0, finishOrder: 2, elapsedMs: 2_500, status: 'OK', place: 2 },
  ];

  expect(scoringCrossingsInDeviceWindows(wave, versions, devices)).toMatchObject([
    { crossing_id: 'leader', crossed_at_ms: 2_000 },
    { crossing_id: 'replacement-tap', crossed_at_ms: 3_500 },
  ]);
  expect(computeCriteriumResults({
    roster, crossings: scoringCrossingsInDeviceWindows(wave, versions, devices), rulings: [], lapCount: 24, gunTimeMs: gun,
  })).toEqual(results);
  expect(computeCriteriumResults({
    roster: [...roster].reverse(),
    crossings: scoringCrossingsInDeviceWindows(wave, [...versions].reverse(), devices),
    rulings: [],
    lapCount: 24,
    gunTimeMs: gun,
  })).toEqual(results);
});

test('identical pulls and statuses place by bib, and equal times follow crossing id', () => {
  const roster = [entry(20, 'A'), entry(10, 'A'), entry(4, 'B'), entry(3, 'B'), entry(8, 'A'), entry(7, 'A')];
  const crossings = [crossing('m-late', 4, 5_000), crossing('m-early', 3, 5_000)];
  const rulings = [
    ruling(20, 'pulled', { pull_lap: 12, pull_order: 1 }),
    ruling(10, 'pulled', { pull_lap: 12, pull_order: 1 }),
    ruling(8, 'dns'),
    ruling(7, 'dns'),
  ];
  const results = [
    { bib: 3, categoryId: 'B', lapsDown: 0, finishOrder: 1, elapsedMs: 4_000, status: 'OK', place: 1 },
    { bib: 4, categoryId: 'B', lapsDown: 0, finishOrder: 2, elapsedMs: 4_000, status: 'OK', place: 2 },
    { bib: 10, categoryId: 'A', place: 1, status: 'PULLED', lapsDown: 12, finishOrder: null, elapsedMs: null },
    { bib: 20, categoryId: 'A', place: 2, status: 'PULLED', lapsDown: 12, finishOrder: null, elapsedMs: null },
    { bib: 7, categoryId: 'A', place: null, status: 'DNS', lapsDown: null, finishOrder: null, elapsedMs: null },
    { bib: 8, categoryId: 'A', place: null, status: 'DNS', lapsDown: null, finishOrder: null, elapsedMs: null },
  ];

  expect(computeCriteriumResults({ roster, crossings, rulings, lapCount: 24, gunTimeMs: gun })).toEqual(results);
  expect(computeCriteriumResults({
    roster: [...roster].reverse(),
    crossings: [...crossings].reverse(),
    rulings: [...rulings].reverse(),
    lapCount: 24,
    gunTimeMs: gun,
  })).toEqual(results);
});

test('an unmeasured placement replaces an earlier tap, and a later tap replaces an unmeasured placement', () => {
  const roster = [entry(1, 'A'), entry(2, 'A')];

  expect(computeCriteriumResults({
    roster,
    crossings: [
      crossing('tap', 1, 4_000),
      crossing('anchor', 2, 8_000),
      crossing('video', 1, null, 'anchor'),
    ],
    rulings: [],
    lapCount: 24,
    gunTimeMs: gun,
  })).toEqual([
    { bib: 1, categoryId: 'A', lapsDown: 0, finishOrder: 2, elapsedMs: null, status: 'OK', place: 1 },
    { bib: 2, categoryId: 'A', lapsDown: 0, finishOrder: 3, elapsedMs: 7_000, status: 'OK', place: 2 },
  ]);

  expect(computeCriteriumResults({
    roster,
    crossings: [
      crossing('video', 1, null, 'mid'),
      crossing('mid', 2, 5_000),
      crossing('late', 1, 8_000),
    ],
    rulings: [],
    lapCount: 24,
    gunTimeMs: gun,
  })).toEqual([
    { bib: 2, categoryId: 'A', lapsDown: 0, finishOrder: 2, elapsedMs: 4_000, status: 'OK', place: 1 },
    { bib: 1, categoryId: 'A', lapsDown: 0, finishOrder: 3, elapsedMs: 7_000, status: 'OK', place: 2 },
  ]);
});
