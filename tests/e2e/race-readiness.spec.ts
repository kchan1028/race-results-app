// @covers src/shared/engine/race-readiness.ts
// @covers src/shared/engine/result-inputs.ts
import { readFileSync } from 'node:fs';

import { expect, test } from '@playwright/test';
import ts from 'typescript';

import type { raceReadiness as RaceReadiness } from '../../src/shared/engine/race-readiness';
import { selectCrossingsToFix } from '../../src/shared/engine/result-inputs';

type Input = Parameters<typeof RaceReadiness>[0];

let raceReadiness: typeof RaceReadiness;

test.beforeAll(async () => {
  const source = readFileSync('src/shared/engine/race-readiness.ts', 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  });
  ({ raceReadiness } = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`));
});

const ready: Input = {
  discipline: 'criterium',
  gunTimeMs: 1_901_808_000_000,
  crossingsToFix: 0,
  riderResultsReviewed: true,
  lapConfirmation: 'current',
  deviceEvidence: [
    { device_id: 'finish-phone', status: 'matched' },
    { device_id: 'backup-phone', status: 'matched' },
  ],
  hasFrozenSnapshot: false,
  officialResultsLoaded: false,
};

test('a fully reviewed criterium is ready to freeze with every earlier step done @smoke', () => {
  const result = raceReadiness(ready);

  expect(result.canFreeze).toBe(true);
  expect(result.freezeBlockers).toEqual([]);
  expect(result.steps).toEqual({
    gunTime: 'done',
    crossings: 'done',
    riderResults: 'done',
    lapExceptions: 'done',
    devices: 'done',
    freeze: 'next',
    officialResults: 'blocked',
  });
  expect(result.registeredDeviceCount).toBe(2);
  expect(result.matchedDeviceCount).toBe(2);
  expect(result.liveDeviceEvidenceComplete).toBe(true);
});

test('a race with nothing reviewed lists every freeze blocker in wrap-up order @smoke', () => {
  const result = raceReadiness({
    ...ready,
    gunTimeMs: null,
    crossingsToFix: 2,
    riderResultsReviewed: false,
    lapConfirmation: 'missing',
    deviceEvidence: [],
  });

  expect(result.canFreeze).toBe(false);
  expect(result.freezeBlockers).toEqual(['gun_time', 'crossings', 'rider_results', 'lap_confirmation']);
  expect(result.crossingsToFix).toBe(2);
  expect(result.steps).toEqual({
    gunTime: 'blocked',
    crossings: 'blocked',
    riderResults: 'next',
    lapExceptions: 'blocked',
    devices: 'blocked',
    freeze: 'blocked',
    officialResults: 'blocked',
  });
  expect(result.registeredDeviceCount).toBe(0);
  expect(result.liveDeviceEvidenceComplete).toBe(false);
});

for (const gunTimeMs of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1]) {
  test(`gun time ${gunTimeMs} is not a usable gun time and blocks freeze`, () => {
    const result = raceReadiness({ ...ready, gunTimeMs });

    expect(result.steps.gunTime).toBe('blocked');
    expect(result.freezeBlockers).toEqual(['gun_time']);
    expect(result.canFreeze).toBe(false);
    expect(result.steps.freeze).toBe('blocked');
  });
}

test('a gun time at epoch zero counts as set', () => {
  const result = raceReadiness({ ...ready, gunTimeMs: 0 });

  expect(result.steps.gunTime).toBe('done');
  expect(result.canFreeze).toBe(true);
});

test('a single unfixed crossing blocks freeze and reports its count', () => {
  const result = raceReadiness({ ...ready, crossingsToFix: 1 });

  expect(result.steps.crossings).toBe('blocked');
  expect(result.freezeBlockers).toEqual(['crossings']);
  expect(result.crossingsToFix).toBe(1);
});

test('fixing a Mark clears the crossing blocker in wrap-up @smoke', () => {
  const mark = {
    crossing_id: 'mark',
    race_id: 'wave',
    version: 1,
    bib: null,
    state: 'accepted',
    deleted: false,
    crossed_at_ms: 1_901_808_010_000,
  };
  const waveBibs = new Set([101]);
  const unfixed = selectCrossingsToFix('wave', waveBibs, [mark]);
  const fixed = selectCrossingsToFix('wave', waveBibs, [mark, { ...mark, version: 2, bib: 101 }]);

  expect(raceReadiness({ ...ready, crossingsToFix: unfixed.length }).freezeBlockers).toEqual(['crossings']);
  expect(raceReadiness({ ...ready, crossingsToFix: fixed.length }).canFreeze).toBe(true);
});

const crossingAt = (crossing_id: string, bib: number | null, crossed_at_ms: number | null) => ({
  crossing_id,
  race_id: 'wave',
  version: 1,
  bib,
  state: 'accepted',
  deleted: false,
  crossed_at_ms,
});

test('a crossing for a bib outside the wave needs review and blocks freeze', () => {
  const toFix = selectCrossingsToFix('wave', new Set([101]), [
    crossingAt('known', 101, 1_901_808_010_000),
    crossingAt('stranger', 999, 1_901_808_020_000),
  ]);

  expect(toFix.map(({ crossing_id }) => crossing_id)).toEqual(['stranger']);
  expect(raceReadiness({ ...ready, crossingsToFix: toFix.length }).freezeBlockers).toEqual(['crossings']);
});

test('two crossings for one bib within two seconds are both flagged as a likely duplicate', () => {
  const t = 1_901_808_010_000;
  const toFix = selectCrossingsToFix('wave', new Set([101, 102]), [
    crossingAt('b', 101, t + 2_000),
    crossingAt('a', 101, t),
    crossingAt('lap', 102, t),
    crossingAt('lap-next', 102, t + 2_001),
  ]);

  expect(toFix.map(({ crossing_id }) => crossing_id)).toEqual(['a', 'b']);
});

test('an unresolved sprint Mark is not counted as a crossing to fix', () => {
  const sprint = { ...crossingAt('sprint', null, 1_901_808_010_000), unresolved_sprint: true };
  const toFix = selectCrossingsToFix('wave', new Set([101]), [sprint]);

  expect(toFix).toEqual([]);
  expect(raceReadiness({ ...ready, crossingsToFix: toFix.length }).canFreeze).toBe(true);
});

test('crossings from other races, rejected or deleted crossings never count toward the fix list', () => {
  const toFix = selectCrossingsToFix('wave', new Set([101]), [
    { ...crossingAt('other-race', null, 1), race_id: 'other-wave' },
    { ...crossingAt('rejected', null, 2), state: 'rejected' },
    crossingAt('deleted', null, 3),
    { ...crossingAt('deleted', null, 3), version: 2, deleted: true },
  ]);

  expect(toFix).toEqual([]);
});

test('a stale criterium lap confirmation blocks freeze as its own blocker', () => {
  const result = raceReadiness({ ...ready, lapConfirmation: 'stale' });

  expect(result.steps.lapExceptions).toBe('blocked');
  expect(result.freezeBlockers).toEqual(['stale_lap_confirmation']);
  expect(result.canFreeze).toBe(false);
});

for (const lapConfirmation of ['missing', 'stale'] as const) {
  test(`a road race ignores a ${lapConfirmation} lap confirmation`, () => {
    const result = raceReadiness({ ...ready, discipline: 'road', lapConfirmation });

    expect(result.freezeBlockers).toEqual([]);
    expect(result.canFreeze).toBe(true);
    expect('lapExceptions' in result.steps).toBe(false);
  });
}

test('device evidence that is not matched never blocks freeze', () => {
  const result = raceReadiness({
    ...ready,
    deviceEvidence: [
      { device_id: 'finish-phone', status: 'missing' },
      { device_id: 'backup-phone', status: 'report_conflict' },
    ],
  });

  expect(result.steps.devices).toBe('blocked');
  expect(result.matchedDeviceCount).toBe(0);
  expect(result.registeredDeviceCount).toBe(2);
  expect(result.liveDeviceEvidenceComplete).toBe(false);
  expect(result.canFreeze).toBe(true);
  expect(result.freezeBlockers).toEqual([]);
  expect(result.steps.freeze).toBe('next');
});

test('a frozen snapshot marks freeze done even when blockers reappear', () => {
  const result = raceReadiness({ ...ready, crossingsToFix: 1, hasFrozenSnapshot: true });

  expect(result.canFreeze).toBe(false);
  expect(result.steps.freeze).toBe('done');
  expect(result.steps.officialResults).toBe('next');
});

test('official results move from blocked to next to done through the freeze', () => {
  expect(raceReadiness({ ...ready, officialResultsLoaded: true }).steps.officialResults).toBe('blocked');
  expect(raceReadiness({ ...ready, hasFrozenSnapshot: true }).steps.officialResults).toBe('next');
  expect(raceReadiness({ ...ready, hasFrozenSnapshot: true, officialResultsLoaded: true }).steps.officialResults)
    .toBe('done');
});

test('the readiness check does not change its input', () => {
  const input: Input = {
    ...ready,
    deviceEvidence: [{ device_id: 'finish-phone', status: 'count_mismatch' }],
  };
  const before = structuredClone(input);

  raceReadiness(input);

  expect(input).toEqual(before);
});
