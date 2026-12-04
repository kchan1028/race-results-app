import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';
import { syntheticRaces } from '../fixtures/synthetic-races.mjs';

const source = readFileSync(new URL('../../src/shared/engine/crossing-order.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
});
const { orderCrossings } = await import(
  'data:text/javascript;base64,' + Buffer.from(outputText).toString('base64')
);

const row = (crossing_id, crossed_at_ms, insert_before_crossing_id = null, captured_at_ms = 0) =>
  ({ crossing_id, crossed_at_ms, captured_at_ms, insert_before_crossing_id });

test('places the fixture video ruling between its measured neighbours in any input order', () => {
  const race = syntheticRaces.find(({ discipline }) => discipline === 'criterium');
  const finalLap = race.crossings.filter(({ id }) => id.endsWith(`-${race.lapCount}`));
  const { bib, beforeBib } = race.rulings[0];
  const anchor = finalLap.find((crossing) => crossing.bib === beforeBib);
  const rows = [
    ...finalLap.map(({ id, bib, timestampMs }) => ({ ...row(id, timestampMs), bib })),
    { ...row('video-102', null, anchor.id), bib },
  ];

  for (const input of [rows, rows.toReversed()]) {
    const order = orderCrossings(Object.freeze(input)).map(({ bib }) => bib);
    assert.deepEqual(order.slice(0, 3), race.expected.finishOrderPrefixAfterRuling);
  }
});

test('breaks equal times by crossing ID and keeps placements before one anchor in entry order', () => {
  const rows = [
    row('b', 1_000), row('a', 1_000), row('c', 2_000),
    row('later', null, 'c', 20), row('earlier', null, 'c', 10),
  ];
  assert.deepEqual(orderCrossings(rows).map(({ crossing_id }) => crossing_id),
    ['a', 'b', 'earlier', 'later', 'c']);
});

test('rejects a placement with no anchor or with an anchor outside the measured set', () => {
  assert.throws(() => orderCrossings([row('x', null)]), RangeError);
  assert.throws(() => orderCrossings([row('a', 1_000), row('x', null, 'gone')]), RangeError);
  assert.throws(() => orderCrossings([row('y', null, 'x'), row('x', null, 'a'), row('a', 1)]), RangeError);
});
