import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';
import { syntheticRaces } from '../fixtures/synthetic-races.mjs';

const source = readFileSync(new URL('../../src/shared/engine/result-inputs.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
});
const { selectScoringCrossings, selectCrossingsToFix, selectActiveRulings } = await import(
  'data:text/javascript;base64,' + Buffer.from(outputText).toString('base64')
);

test('scoring uses only the latest accepted crossing versions in the requested race', () => {
  const [road, crit] = syntheticRaces;
  const originalRows = [road, crit].flatMap(({ eventId, crossings }) =>
    crossings.map((crossing) => ({
      ...crossing,
      race_id: eventId,
      crossing_id: crossing.id,
      version: 1,
      deleted: false,
    })));
  const [deleted, rejected, corrected, proposed] = originalRows;
  const corrections = [
    { ...deleted, version: 2, deleted: true },
    { ...rejected, version: 2, state: 'rejected' },
    { ...corrected, version: 2, bib: 109 },
    { ...proposed, version: 2, state: 'proposed' },
  ];
  const versions = Object.freeze([...originalRows, ...corrections]);
  const selected = selectScoringCrossings(road.eventId, versions);

  assert.equal(selected.length, road.crossings.length - 3);
  assert.ok(selected.every(({ race_id }) => race_id === road.eventId));
  assert.deepEqual(selected.find(({ crossing_id }) => crossing_id === corrected.crossing_id), corrections[2]);
  for (const removed of [deleted, rejected, proposed]) {
    assert.ok(!selected.some(({ crossing_id }) => crossing_id === removed.crossing_id));
  }
  assert.deepEqual(selectScoringCrossings(road.eventId, versions.toReversed()), selected);
});

test('crossing review counts each current mark, invalid bib and possible duplicate once', () => {
  const crossing = (crossing_id, bib, crossed_at_ms, overrides = {}) => Object.freeze({
    race_id: 'wave',
    crossing_id,
    version: 1,
    state: 'accepted',
    deleted: false,
    bib,
    crossed_at_ms,
    ...overrides,
  });
  const versions = Object.freeze([
    crossing('duplicate-c', 101, 4_000),
    crossing('mark', null, 200),
    crossing('duplicate-a', 101, 0),
    crossing('other-wave-bib', 201, 0),
    crossing('duplicate-b', 101, 2_000),
    crossing('later-lap', 101, 6_001),
    crossing('unmeasured-insert', 101, null),
    crossing('other-rider', 102, 0),
    crossing('fixed-mark', null, 500),
    crossing('fixed-mark', 102, 10_000, { version: 2 }),
    crossing('sprint', null, 700),
    crossing('sprint', null, 700, { version: 2, unresolved_sprint: true }),
    crossing('removed', 102, 1),
    crossing('removed', 102, null, { version: 2, deleted: true }),
    crossing('rejected', 102, 2),
    crossing('rejected', 102, 2, { version: 2, state: 'rejected' }),
    crossing('proposed', 102, 3, { state: 'proposed' }),
    crossing('other-wave-mark', null, 4, { race_id: 'other-wave' }),
  ]);
  const waveBibs = new Set([101, 102]);
  const flagged = selectCrossingsToFix('wave', waveBibs, versions);

  assert.deepEqual(flagged.map(({ crossing_id }) => crossing_id), [
    'duplicate-a', 'duplicate-b', 'duplicate-c', 'mark', 'other-wave-bib',
  ]);
  assert.deepEqual(selectCrossingsToFix('wave', waveBibs, versions.toReversed()), flagged);
  assert.equal(selectScoringCrossings('wave', versions).length, 10);
});

test('a clear ruling removes the prior decision and entries outside the wave are excluded', () => {
  const versions = Object.freeze([
    { entry_id: 'rider-1', version: 2, kind: 'clear' },
    { entry_id: 'rider-1', version: 1, kind: 'dns' },
    { entry_id: 'rider-2', version: 1, kind: 'laps_down', laps_down: 1 },
    { entry_id: 'outside', version: 1, kind: 'dnf' },
    { entry_id: 'rider-2', version: 2, kind: 'pulled', pull_lap: 19, pull_order: 2 },
  ]);
  const entryIds = new Set(['rider-1', 'rider-2']);
  assert.deepEqual(selectActiveRulings(entryIds, versions), [versions[4]]);
  assert.deepEqual(selectActiveRulings(entryIds, versions.toReversed()), [versions[4]]);
});
