import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

const source = readFileSync(new URL('../../src/shared/diff/criterium-comparison.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
});
const { compareFrozenCriterium, compareFrozenResults } = await import(
  'data:text/javascript;base64,' + Buffer.from(outputText).toString('base64')
);

function fixture(count = 12) {
  const results = Array.from({ length: count }, (_, index) => ({
    bib: 101 + index, status: 'OK', place: index + 1, lapsDown: 0, elapsedMs: 4_000 + index * 200,
  }));
  return {
    preselected: true,
    snapshot: {
      snapshotSeq: 1, createdAfterOfficialLoad: false, lapConfirmation: 'current', crossingsToFix: 0,
      deviceEvidence: [{ status: 'matched' }], capturedFinishRows: count, unresolvedSprintRows: 0,
      unmeasuredRows: 0, capturedFinisherBibs: results.map(({ bib }) => bib), results,
    },
    official: results.map((row) => ({ ...row, finish: 'solo' })),
  };
}

test('refuses an unfrozen or post-import snapshot and respects the readiness gate', () => {
  const input = fixture();
  assert.equal(compareFrozenCriterium({ ...input, snapshot: null }).verdict, 'REFUSED');
  assert.equal(compareFrozenCriterium({ ...input, preselected: false }).verdict, 'REFUSED');
  input.snapshot.createdAfterOfficialLoad = true;
  assert.equal(compareFrozenCriterium(input).verdict, 'REFUSED');
  input.snapshot.createdAfterOfficialLoad = false;
  input.snapshot.lapConfirmation = 'stale';
  assert.equal(compareFrozenCriterium(input).verdict, 'REFUSED');
});

test('requires matched device evidence before evaluating result disagreements', () => {
  const input = fixture();
  input.official[0].status = 'DNF';
  input.snapshot.deviceEvidence = [{ status: 'matched' }, { status: 'missing' }];
  assert.deepEqual(compareFrozenCriterium(input), { verdict: 'UNVERIFIED', reason: 'device-evidence' });
});

test('accepts exactly 90% coverage and requires strictly less than 10% uncertain rows', () => {
  const input = fixture(10);
  input.snapshot.capturedFinisherBibs.pop();
  input.snapshot.results.pop();
  assert.equal(compareFrozenCriterium(input).verdict, 'PASS');
  input.snapshot.unresolvedSprintRows = 1;
  assert.equal(compareFrozenCriterium(input).verdict, 'INCONCLUSIVE');
  input.snapshot.unresolvedSprintRows = 0;
  input.snapshot.capturedFinisherBibs.pop();
  assert.equal(compareFrozenCriterium(input).verdict, 'INCONCLUSIVE');
});

test('compares solo times inclusively and reports unmeasured, bunch and protest explanations', () => {
  const input = fixture();
  input.official[0].elapsedMs += 1_000;
  input.snapshot.results[1].elapsedMs = null;
  input.snapshot.results[1].unmeasuredPlacement = true;
  input.snapshot.unmeasuredRows = 1;
  input.official[2].finish = 'bunch';
  input.official[2].groupElapsedMs = input.snapshot.results[2].groupElapsedMs = 4_200;
  input.official[2].place += 1;
  input.official[3].placeChangedAfterProtest = true;
  input.official[3].place += 1;
  input.snapshot.results[4].lapsDown = 1;
  input.official[4].lapsDown = null;

  const report = compareFrozenCriterium(input);
  assert.equal(report.verdict, 'PASS');
  assert.deepEqual(report.explained, [
    { bib: 102, field: 'elapsedMs', reason: 'unmeasured' },
    { bib: 103, field: 'place', reason: 'bunch-sprint' },
    { bib: 104, field: 'place', reason: 'protest' },
  ]);
  assert.deepEqual(report.lapsNotComparable, [105]);

  input.official[0].elapsedMs += 1;
  input.official[5].status = 'DNF';
  const changed = compareFrozenCriterium(input);
  assert.equal(changed.verdict, 'FAIL');
  assert.deepEqual(changed.differences.map(({ bib, field }) => [bib, field]), [
    [101, 'elapsedMs'], [106, 'status'],
  ]);
});

test('cannot pass an otherwise matching wave when a solo finish lacks an official time', () => {
  const input = fixture();
  input.official[0].elapsedMs = null;
  const report = compareFrozenCriterium(input);
  assert.equal(report.verdict, 'INCONCLUSIVE');
  assert.deepEqual(report.timesNotComparable, [101]);
});


test('a bunch requires matching group times and a null solo time needs placement evidence', () => {
  const input = fixture();
  input.official[0].finish = 'bunch';
  assert.equal(compareFrozenCriterium(input).verdict, 'INCONCLUSIVE');
  input.official[0].groupElapsedMs = 4_001;
  input.snapshot.results[0].groupElapsedMs = 4_000;
  assert.equal(compareFrozenCriterium(input).verdict, 'FAIL');
  input.official[0].groupElapsedMs = 4_000;
  input.snapshot.results[1].elapsedMs = null;
  assert.equal(compareFrozenCriterium(input).verdict, 'INCONCLUSIVE');
  input.snapshot.results[1].unmeasuredPlacement = true;
  const report = compareFrozenCriterium(input);
  assert.equal(report.verdict, 'PASS');
  assert.equal(report.counts.uncertainRows, 1);
});

test('road comparison explains close or uncertain group boundaries without requiring lap confirmation', () => {
  const input = { ...fixture(), discipline: 'road' };
  input.snapshot.lapConfirmation = 'missing';
  input.official[0].finish = 'bunch';
  input.official[0].groupElapsedMs = 4_000;
  input.snapshot.results[0].groupElapsedMs = 4_200;
  input.snapshot.results[0].nearGroupBoundary = true;
  input.snapshot.results[1].uncertainGroupTime = true;
  input.official[1].elapsedMs = 20_000;

  const report = compareFrozenResults(input);
  assert.equal(report.verdict, 'PASS');
  assert.deepEqual(report.explained, [
    { bib: 101, field: 'groupElapsedMs', reason: 'close-group-gap' },
    { bib: 102, field: 'groupElapsedMs', reason: 'uncertain-group' },
  ]);
  input.snapshot.results[0].nearGroupBoundary = false;
  assert.equal(compareFrozenResults(input).verdict, 'FAIL');
});
