import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

const source = readFileSync(new URL('../../src/shared/engine/race-readiness.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
});
const { raceReadiness } = await import('data:text/javascript;base64,' + Buffer.from(outputText).toString('base64'));

const ready = {
  discipline: 'criterium', gunTimeMs: 0, crossingsToFix: 0, riderResultsReviewed: true,
  lapConfirmation: 'current', hasFrozenSnapshot: false, officialResultsLoaded: false,
  deviceEvidence: [{ device_id: 'phone', status: 'matched' }],
};

test('freeze blockers follow the wrap-up order and include stale criterium confirmations', () => {
  const result = raceReadiness({
    ...ready, gunTimeMs: null, crossingsToFix: 3, riderResultsReviewed: false, lapConfirmation: 'stale',
  });

  assert.equal(result.canFreeze, false);
  assert.equal(result.crossingsToFix, 3);
  assert.deepEqual(result.freezeBlockers, ['gun_time', 'crossings', 'rider_results', 'stale_lap_confirmation']);
  assert.equal(result.steps.freeze, 'blocked');
  assert.deepEqual(raceReadiness({ ...ready, lapConfirmation: 'missing' }).freezeBlockers, ['lap_confirmation']);
});

test('road waves omit lap sign-off and allow freeze once their review steps are done', () => {
  const result = raceReadiness({ ...ready, discipline: 'road', lapConfirmation: 'missing' });

  assert.equal(result.canFreeze, true);
  assert.equal(result.steps.freeze, 'next');
  assert.equal(Object.hasOwn(result.steps, 'lapExceptions'), false);
  assert.equal(result.liveDeviceEvidenceComplete, true);
});

test('missing or disagreeing devices leave live evidence incomplete without blocking freeze', () => {
  for (const status of ['missing', 'resumed', 'count_mismatch', 'report_conflict']) {
    const result = raceReadiness({
      ...ready, deviceEvidence: [...ready.deviceEvidence, { device_id: 'other-phone', status }],
    });
    assert.equal(result.canFreeze, true);
    assert.equal(result.liveDeviceEvidenceComplete, false);
    assert.equal(result.steps.devices, 'blocked');
    assert.equal(result.registeredDeviceCount, 2);
    assert.equal(result.matchedDeviceCount, 1);
  }
  assert.equal(raceReadiness({ ...ready, deviceEvidence: [] }).liveDeviceEvidenceComplete, false);
});

test('official result loading stays blocked until a snapshot is frozen', () => {
  assert.equal(raceReadiness({ ...ready, officialResultsLoaded: true }).steps.officialResults, 'blocked');
  assert.equal(raceReadiness({ ...ready, hasFrozenSnapshot: true }).steps.officialResults, 'next');
  assert.equal(raceReadiness({ ...ready, hasFrozenSnapshot: true, officialResultsLoaded: true }).steps.officialResults, 'done');
});
