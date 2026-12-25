// @covers src/shared/results/change-text.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

const source = readFileSync(new URL('../../src/shared/results/change-text.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
});
const { describeChange } = await import('data:text/javascript;base64,' + Buffer.from(outputText).toString('base64'));
const text = (action, before, after) => describeChange({ action, before, after }, (ms) => `${ms} ms`);

test('each logged change reads as a plain sentence', () => {
  const entry = { bib: 7, race_id: 'a', category_id: 'c', rider_id: 'r', team: null };
  for (const [action, before, after, expected] of [
    ['released', null, { snapshot: 1 }, 'Snapshot 1 released'],
    ['withdrawn', { snapshot: 1 }, null, 'Snapshot 1 withdrawn'],
    ['approved', { snapshot: 1 }, { snapshot: 2, approval: 'automatic' }, 'Snapshot 2 approved automatically'],
    ['signed_off', null, { snapshot: 2 }, 'Snapshot 2 signed off'],
    ['reopened', { snapshot: 2 }, null, 'Snapshot 2 reopened'],
    ['crossing', null, { bib: null }, 'Crossing added for an unknown rider'],
    ['crossing', { bib: 7, deleted: false }, { bib: 7, deleted: true }, 'Crossing removed for bib 7'],
    ['crossing', { bib: 7 }, { bib: 8 }, 'Crossing for bib 7: changed to bib 8'],
    ['crossing', { bib: 7, crossed_at_ms: 1000 }, { bib: 7, crossed_at_ms: 1500 }, 'Crossing for bib 7: time changed from 1000 ms to 1500 ms'],
    ['crossing', { bib: 7, deleted: true, crossed_at_ms: null, state: 'proposed' }, { bib: 7, deleted: false, crossed_at_ms: 0, state: 'accepted' }, 'Crossing for bib 7: restored, time changed from no measured time to 0 ms, marked accepted'],
    ['crossing', { bib: 7, placed_before: 'x', unresolved_sprint: true }, { bib: 7, placed_before: 'y', unresolved_sprint: false }, 'Crossing for bib 7: finish order changed, sprint order settled'],
    ['crossing', { bib: 7, version: 1 }, { bib: 7, version: 2 }, 'Crossing for bib 7: saved again'],
    ['ruling', { kind: 'dq', source: 'judge' }, { bib: 7, kind: 'dq', source: 'video' }, 'Bib 7: DQ, source changed from the judge to video'],
    ['ruling', { kind: 'dq', source: 'judge' }, { bib: 7, kind: 'dq', source: 'judge' }, 'Bib 7: DQ, saved again'],
    ['ruling', { kind: 'dq', source: 'judge' }, { bib: 7, kind: 'dnf', source: 'timer' }, 'Bib 7: DQ changed to DNF, source changed from the judge to the timer'],
    ['ruling', { kind: 'free_lap', free_lap_reason: 'mechanical' }, { bib: 7, kind: 'free_lap', free_lap_reason: 'crash' }, 'Bib 7: free lap (mechanical) changed to free lap (crash)'],
    ['ruling', null, { bib: 7, kind: 'dq' }, 'Bib 7: no ruling changed to DQ'],
    ['ruling', { kind: 'laps_down', laps_down: 2 }, { bib: 7, kind: 'pulled', pull_lap: 9, pull_order: 1 }, 'Bib 7: 2 laps down changed to pulled on lap 9, order 1'],
    ['gun_time', { gun_ms: 1000 }, { gun_ms: 1500 }, 'Gun time changed from 1000 ms to 1500 ms'],
    ['gun_time', { gun_ms: 1000, source: 'radio' }, { gun_ms: 1000, source: 'starter_phone' }, 'Gun time 1000 ms, source changed from radio to the starter’s phone'],
    ['gun_time', { gun_ms: 1000, source: 'radio' }, { gun_ms: 1500, source: 'starter_phone' }, 'Gun time changed from 1000 ms to 1500 ms, source changed from radio to the starter’s phone'],
    ['gun_time', { gun_ms: 1000, source: 'radio' }, { gun_ms: 1000, source: 'radio' }, 'Gun time 1000 ms, saved again'],
    ['entry', null, entry, 'Bib 7 added to the start list'],
    ['entry', entry, null, 'Bib 7 removed from the start list'],
    ['entry', entry, { ...entry, race_id: 'b', category_id: 'd', team: 'Fixture' }, 'Bib 7: moved to another wave, team changed from none to Fixture'],
    ['rider', { bib: 7, name: 'A', hidden: false }, { bib: 7, name: 'B', hidden: true }, 'Bib 7: name changed from A to B, hidden from public results'],
  ]) assert.equal(text(action, before, after), expected);
});
